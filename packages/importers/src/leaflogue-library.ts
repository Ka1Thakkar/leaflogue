import { isUuid, normalizeHighlightColour, WORK_MEDIA } from "@leaflogue/contracts";
import type {
  ImportAnnotation, ImportBook, ImportContainer, ImportDocument, ImportLibrary, ImportMembership, ImportPreview, ImportWarning, ImportWork,
  ReadingStatus, ReadingStatusEvent, WorkLinkKind, WorkMedium,
} from "@leaflogue/contracts";
import { assertUniqueImportIds } from "@leaflogue/domain";
import { optionalNumber, optionalString, record, requiredString, stringArray } from "./json-input";
import { parsePortableJson } from "./portable";

/** A whole library export is larger than a device export; it is still read into memory once. */
export const MAX_LIBRARY_EXPORT_BYTES = 64 * 1024 * 1024;
const MAX_WORKS = 100_000;
const MAX_ANNOTATIONS = 500_000;
/** Version 4 holds books only; version 5 added films, shows, music and games. */
const SUPPORTED_VERSIONS = new Set([4, 5]);
const STATUSES: readonly ReadingStatus[] = ["unread", "reading", "finished", "paused"];
const LINK_KINDS: readonly WorkLinkKind[] = ["contains", "adaptation", "same-story", "sequel", "series"];
const NOTE_ORIGINS = ["reader", "import", "ai"] as const;

/**
 * Any Leaflogue JSON file: a library export (any version this build reads) or
 * the older portable format. One entry point keeps the file dialog, the web
 * app and tests from guessing which parser a `.json` file needs.
 */
export function parseLeaflogueJson(source: string): ImportPreview {
  if (new TextEncoder().encode(source).byteLength > MAX_LIBRARY_EXPORT_BYTES) throw new Error("Leaflogue export exceeds the 64 MiB limit");
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error("Leaflogue import is not valid JSON");
  }
  const root = record(parsed, "Leaflogue import");
  return root.format === "leaflogue-library" ? parseLibraryExport(root) : parsePortableJson(source);
}

/**
 * A library export becomes the shared import document. Every record keeps
 * its Leaflogue id as its providerRecordId, which is what lets storage
 * recognise records it already has and makes importing the same file twice
 * change nothing.
 */
function parseLibraryExport(root: Record<string, unknown>): ImportPreview {
  if (typeof root.formatVersion !== "number" || !SUPPORTED_VERSIONS.has(root.formatVersion)) {
    throw new Error("This export was made by a newer Leaflogue. Update Leaflogue, then import it again.");
  }
  const contents = [...list(root.books, "Books", MAX_WORKS), ...list(root.works ?? [], "Works", MAX_WORKS)];
  if (contents.length > MAX_WORKS) throw new Error(`Leaflogue export must contain at most ${MAX_WORKS} works`);
  const books: ImportBook[] = [];
  const annotations: ImportAnnotation[] = [];
  const pins: { bookRecordId: string; quoteRecordId: string }[] = [];
  for (const [index, value] of contents.entries()) {
    const item = record(value, `Work ${index + 1}`);
    const book = parseWork(record(item.book ?? item.work, `Work ${index + 1}`), index);
    books.push(book);
    annotations.push(...parseWriting(item, book.providerRecordId, index));
    const pinned = record(item.book ?? item.work, `Work ${index + 1}`).pinnedHighlightId;
    if (typeof pinned === "string" && isUuid(pinned)) pins.push({ bookRecordId: book.providerRecordId, quoteRecordId: pinned });
  }
  if (annotations.length > MAX_ANNOTATIONS) throw new Error(`Leaflogue export must contain at most ${MAX_ANNOTATIONS} quotes and reflections`);
  const known = new Set([...books, ...annotations].map(({ providerRecordId }) => providerRecordId));
  const skipped = { count: 0 };
  const library: ImportLibrary = {
    collections: list(root.collections ?? [], "Collections", 10_000).map((value, index) => container(value, `Collection ${index + 1}`, "description")),
    tags: list(root.tags ?? [], "Tags", 10_000).map((value, index) => container(value, `Tag ${index + 1}`, "color")),
    threads: list(root.threads ?? [], "Threads", 10_000).map((value, index) => container(value, `Thread ${index + 1}`, "description")),
    workLinks: list(root.workLinks ?? [], "Work links", MAX_WORKS * 4).flatMap((value, index) => keepKnown(workLink(value, index), [workLinkEnds(value)].flat(), known, skipped)),
    statusEvents: list(root.readingStatusEvents ?? [], "Status history", MAX_WORKS * 10).flatMap((value, index) => {
      const event = statusEvent(value, index);
      return keepKnown(event, [event.bookId], known, skipped);
    }),
    memberships: memberships(root, known, skipped),
    pins: pins.filter(({ quoteRecordId }) => known.has(quoteRecordId)),
    ...(root.dailyMedia === undefined ? {} : { dailyMedia: dailyMedia(root.dailyMedia) }),
  };
  const document: ImportDocument = { formatVersion: 1, books, annotations, library };
  assertUniqueImportIds(document);
  const warnings: ImportWarning[] = skipped.count
    ? [{ code: "skipped-records", message: `Skipped ${skipped.count} ${skipped.count === 1 ? "link or tag that refers" : "links or tags that refer"} to something missing from the file.` }]
    : [];
  return { document, warnings };
}

function list(value: unknown, label: string, limit: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error(`${label} are invalid`);
  return value;
}

function uuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !isUuid(value)) throw new Error(`${label} is invalid`);
  return value;
}

/** Book and work fields share one shape; a non-book carries its medium, year and details. */
function parseWork(item: Record<string, unknown>, index: number): ImportBook {
  const label = `Work ${index + 1}`;
  const medium = item.medium ?? "book";
  if (!WORK_MEDIA.includes(medium as WorkMedium)) throw new Error(`${label} medium is invalid`);
  const status = item.status;
  if (status !== undefined && !STATUSES.includes(status as ReadingStatus)) throw new Error(`${label} status is invalid`);
  const strings = Object.fromEntries((["isbn13", "description", "publisher", "series", "seriesNumber", "language", "coverUrl", "completedOn"] as const)
    .map((field) => [field, optionalString(item[field], `${label} ${field}`, field === "description" ? 50_000 : 2_000)])
    .filter(([, value]) => value !== undefined));
  const addedAt = optionalNumber(item.createdAt, `${label} createdAt`);
  const work: ImportWork | undefined = medium === "book" ? undefined : {
    medium: medium as ImportWork["medium"],
    ...(item.releaseYear === undefined ? {} : { releaseYear: optionalNumber(item.releaseYear, `${label} release year`)! }),
    details: item.details === undefined ? {} : record(item.details, `${label} details`),
  };
  return {
    providerRecordId: uuid(item.id, `${label} id`),
    title: requiredString(item.title, `${label} title`, 1_000),
    authors: item.authors === undefined ? [] : stringArray(item.authors, `${label} creators`, 30, 300),
    ...strings,
    ...(status ? { status: status as ReadingStatus } : {}),
    ...(work ? { work } : {}),
    ...(item.archived === true ? { archived: true } : {}),
    ...(addedAt !== undefined ? { addedAt } : {}),
  };
}

/**
 * Each quote, each reflection on it and each whole-work reflection becomes
 * its own record, so a quote with several reflections keeps all of them.
 */
function parseWriting(item: Record<string, unknown>, bookRecordId: string, index: number): ImportAnnotation[] {
  const label = `Work ${index + 1}`;
  const records: ImportAnnotation[] = [];
  for (const [quoteIndex, value] of list(item.highlights ?? [], `${label} quotes`, MAX_ANNOTATIONS).entries()) {
    const quote = record(value, `${label} quote ${quoteIndex + 1}`);
    const quoteLabel = `${label} quote ${quoteIndex + 1}`;
    const id = uuid(quote.id, `${quoteLabel} id`);
    const location = optionalString(quote.sourceLocation, `${quoteLabel} location`, 2_000);
    const createdAt = optionalNumber(quote.sourceCreatedAt, `${quoteLabel} date`);
    const addedAt = optionalNumber(quote.createdAt, `${quoteLabel} createdAt`);
    const colour = normalizeHighlightColour(quote.colour);
    records.push({
      providerRecordId: id, bookProviderRecordId: bookRecordId,
      text: requiredString(quote.text, `${quoteLabel} text`, 200_000),
      ...(location ? { location } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(addedAt !== undefined ? { addedAt } : {}),
      ...(quote.location === undefined ? {} : { quoteLocation: record(quote.location, `${quoteLabel} position`) as unknown as NonNullable<ImportAnnotation["quoteLocation"]> }),
      ...(colour ? { colour } : {}),
    });
    for (const [noteIndex, note] of list(quote.notes ?? [], `${quoteLabel} reflections`, 100).entries()) {
      records.push({ ...reflection(note, bookRecordId, `${quoteLabel} reflection ${noteIndex + 1}`), quoteRecordId: id });
    }
  }
  for (const [noteIndex, note] of list(item.standaloneNotes ?? [], `${label} reflections`, MAX_ANNOTATIONS).entries()) {
    records.push(reflection(note, bookRecordId, `${label} reflection ${noteIndex + 1}`));
  }
  return records;
}

function reflection(value: unknown, bookRecordId: string, label: string): ImportAnnotation {
  const note = record(value, label);
  const origin = note.origin ?? "reader";
  if (!NOTE_ORIGINS.includes(origin as typeof NOTE_ORIGINS[number])) throw new Error(`${label} origin is invalid`);
  const addedAt = optionalNumber(note.createdAt, `${label} createdAt`);
  return {
    providerRecordId: uuid(note.id, `${label} id`), bookProviderRecordId: bookRecordId,
    note: requiredString(note.markdown, `${label} text`, 200_000),
    origin: origin as ImportAnnotation["origin"] & string,
    ...(addedAt !== undefined ? { addedAt } : {}),
  };
}

function container<K extends "description" | "color">(value: unknown, label: string, extra: K): ImportContainer & { [P in K]?: string } {
  const item = record(value, label);
  const detail = optionalString(item[extra], `${label} ${extra}`, 2_000);
  const createdAt = optionalNumber(item.createdAt, `${label} createdAt`);
  return {
    id: uuid(item.id, `${label} id`), name: requiredString(item.name, `${label} name`, 200),
    ...(detail ? { [extra]: detail } : {}), ...(createdAt !== undefined ? { createdAt } : {}),
  } as never;
}

function workLinkEnds(value: unknown): string[] {
  const item = record(value, "Work link");
  return [String(item.fromWorkId), String(item.toWorkId)];
}

function workLink(value: unknown, index: number): ImportLibrary["workLinks"][number] {
  const label = `Work link ${index + 1}`;
  const item = record(value, label);
  if (!LINK_KINDS.includes(item.kind as WorkLinkKind)) throw new Error(`${label} kind is invalid`);
  const createdAt = optionalNumber(item.createdAt, `${label} createdAt`);
  const positions = Object.fromEntries((["season", "number", "disc", "position"] as const)
    .map((field) => [field, optionalNumber(item[field], `${label} ${field}`)])
    .filter(([, number]) => number !== undefined));
  return {
    id: uuid(item.id, `${label} id`), kind: item.kind as WorkLinkKind,
    fromWorkId: uuid(item.fromWorkId, `${label} work`) as never, toWorkId: uuid(item.toWorkId, `${label} work`) as never,
    ...positions,
    ...(createdAt !== undefined ? { createdAt } : {}),
  };
}

function statusEvent(value: unknown, index: number): ReadingStatusEvent {
  const label = `Status change ${index + 1}`;
  const item = record(value, label);
  if (!STATUSES.includes(item.status as ReadingStatus)) throw new Error(`${label} status is invalid`);
  const completedOn = optionalString(item.completedOn, `${label} date`, 10);
  return {
    id: uuid(item.id, `${label} id`) as never, bookId: uuid(item.bookId, `${label} work`) as never,
    status: item.status as ReadingStatus, source: requiredString(item.source, `${label} source`, 40) as ReadingStatusEvent["source"],
    changedAt: optionalNumber(item.changedAt, `${label} time`) ?? 0,
    ...(completedOn ? { completedOn } : {}),
    bookRevision: Math.max(1, Math.trunc(optionalNumber(item.bookRevision, `${label} revision`) ?? 1)),
  };
}

/** Collections, tags and threads gathered per work, quote or reflection from the export's separate lists. */
function memberships(root: Record<string, unknown>, known: ReadonlySet<string>, skipped: { count: number }): ImportMembership[] {
  const byRecord = new Map<string, { collectionIds: Set<string>; tagIds: Set<string>; threadIds: Set<string>; threadAddedAt: Record<string, number> }>();
  const add = (recordId: string, kind: "collectionIds" | "tagIds" | "threadIds", ids: readonly unknown[], addedAt?: number) => {
    if (!known.has(recordId)) { skipped.count += 1; return; }
    const entry = byRecord.get(recordId) ?? { collectionIds: new Set(), tagIds: new Set(), threadIds: new Set(), threadAddedAt: {} };
    for (const id of ids) {
      entry[kind].add(uuid(id, "Membership"));
      if (addedAt !== undefined) entry.threadAddedAt[id as string] = addedAt;
    }
    byRecord.set(recordId, entry);
  };
  for (const value of list(root.organizations ?? [], "Organisation", MAX_WORKS)) {
    const item = record(value, "Organisation");
    const bookId = uuid(item.bookId, "Organisation work");
    add(bookId, "collectionIds", list(item.collectionIds ?? [], "Collections", 1_000));
    add(bookId, "tagIds", list(item.tagIds ?? [], "Tags", 1_000));
    for (const quote of list(item.highlightTags ?? [], "Quote tags", MAX_ANNOTATIONS)) {
      const entry = record(quote, "Quote tags");
      add(uuid(entry.highlightId, "Quote"), "tagIds", list(entry.tagIds, "Tags", 1_000));
    }
  }
  for (const value of list(root.threadHighlightMemberships ?? [], "Thread quotes", MAX_ANNOTATIONS)) {
    const item = record(value, "Thread quote");
    add(uuid(item.highlightId, "Thread quote"), "threadIds", [item.threadId], optionalNumber(item.addedAt, "Thread quote date"));
  }
  for (const value of list(root.noteMemberships ?? [], "Reflection organisation", MAX_ANNOTATIONS)) {
    const item = record(value, "Reflection organisation");
    const noteId = uuid(item.noteId, "Reflection");
    add(noteId, "tagIds", list(item.tagIds ?? [], "Tags", 1_000));
    add(noteId, "threadIds", list(item.threadIds ?? [], "Threads", 100));
  }
  return [...byRecord].map(([recordId, { collectionIds, tagIds, threadIds, threadAddedAt }]) => ({
    recordId,
    ...(collectionIds.size ? { collectionIds: [...collectionIds] } : {}),
    ...(tagIds.size ? { tagIds: [...tagIds] } : {}),
    ...(threadIds.size ? { threadIds: [...threadIds] } : {}),
    ...(Object.keys(threadAddedAt).length ? { threadAddedAt } : {}),
  })).filter((membership) => membership.collectionIds || membership.tagIds || membership.threadIds);
}

function dailyMedia(value: unknown): WorkMedium[] {
  const media = record(value, "Daily media").media;
  return list(media, "Daily media", WORK_MEDIA.length).filter((medium): medium is WorkMedium => WORK_MEDIA.includes(medium as WorkMedium));
}

/** A link or event naming a work that isn't in the file is left out and counted, not guessed at. */
function keepKnown<T>(value: T, recordIds: readonly string[], known: ReadonlySet<string>, skipped: { count: number }): T[] {
  if (recordIds.every((id) => known.has(id))) return [value];
  skipped.count += 1;
  return [];
}
