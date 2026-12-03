import type { BookId, HighlightId, ImportDocument } from "@leaflogue/contracts";

export interface DailyCandidate {
  readonly id: HighlightId;
  readonly bookId: BookId;
}

export interface DailyChoiceSeed {
  readonly localDay: string;
  readonly timezone: string;
  readonly candidateDigest: string;
  readonly revision: number;
}

export function resolveLocalDay(timezone: string, now: number): { readonly localDay: string; readonly timezone: string } {
  const requestedTimezone = timezone.trim();
  if (!requestedTimezone || new TextEncoder().encode(requestedTimezone).length > 100 ||
      !Number.isSafeInteger(now) || now < 0) throw new Error("Timezone is invalid");
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: requestedTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const canonicalTimezone = formatter.resolvedOptions().timeZone;
    const parts = formatter.formatToParts(new Date(now));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (!values.year || !values.month || !values.day) throw new Error("missing calendar fields");
    return { localDay: `${values.year}-${values.month}-${values.day}`, timezone: canonicalTimezone };
  } catch {
    throw new Error("Timezone is invalid");
  }
}

/** Validate a calendar-only date without allowing JavaScript date rollover. */
export function validateCompletionDate(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error("Completion date must be a valid calendar date");
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
    throw new Error("Completion date must be a valid calendar date");
  }
  return value;
}

export function chooseDailyHighlightId(
  candidates: readonly DailyCandidate[],
  recent: readonly HighlightId[],
  current: HighlightId | undefined,
  seed: DailyChoiceSeed,
): HighlightId | undefined {
  if (candidates.length === 0) return undefined;
  const alternatives = candidates.filter((candidate) => candidate.id !== current);
  const base = alternatives.length > 0 ? alternatives : candidates;
  const recentIds = new Set(recent);
  const bookByHighlight = new Map(candidates.map((candidate) => [candidate.id, candidate.bookId]));
  const recentBooks = new Set(recent.map((id) => bookByHighlight.get(id)).filter((id): id is BookId => id !== undefined));
  const freshBooks = base.filter((candidate) => !recentBooks.has(candidate.bookId));
  const freshPassages = base.filter((candidate) => !recentIds.has(candidate.id));
  const eligible = freshBooks.length > 0 ? freshBooks : freshPassages.length > 0 ? freshPassages : base;
  const byBook = new Map<BookId, DailyCandidate[]>();
  for (const candidate of eligible) {
    const group = byBook.get(candidate.bookId) ?? [];
    group.push(candidate);
    byBook.set(candidate.bookId, group);
  }
  const books = [...byBook.keys()].sort();
  const seedText = `${seed.localDay}\0${seed.timezone}\0${seed.candidateDigest}\0${seed.revision}`;
  const bookCandidates = byBook.get(books[stableIndex(`${seedText}\0book`, books.length)]!)!;
  return bookCandidates[stableIndex(`${seedText}\0passage`, bookCandidates.length)]!.id;
}

function stableIndex(seed: string, length: number): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % length;
}

export function normalizeBookText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function assertUniqueImportIds(document: ImportDocument): void {
  assertUnique(
    document.books.map((book) => book.providerRecordId),
    "book",
  );
  assertUnique(
    document.annotations.map((annotation) => annotation.providerRecordId),
    "annotation",
  );

  const bookIds = new Set(document.books.map((book) => book.providerRecordId));
  for (const annotation of document.annotations) {
    if (!bookIds.has(annotation.bookProviderRecordId)) {
      throw new Error(
        `Annotation ${JSON.stringify(annotation.providerRecordId)} refers to an unknown book`,
      );
    }
  }
}

/**
 * The document as it will be written: opt-in works (such as films logged on
 * Letterboxd without a review) and their writing stay out unless the reader
 * asked for them in the review. Renderer counts and the commit share this.
 */
export function importedDocument(document: ImportDocument, includeOptIn: boolean): ImportDocument {
  if (includeOptIn || !document.books.some(({ optIn }) => optIn)) return document;
  const left = new Set(document.books.filter(({ optIn }) => optIn).map(({ providerRecordId }) => providerRecordId));
  return {
    ...document,
    books: document.books.filter(({ providerRecordId }) => !left.has(providerRecordId)),
    annotations: document.annotations.filter(({ bookProviderRecordId }) => !left.has(bookProviderRecordId)),
  };
}

function assertUnique(values: readonly string[], label: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (!value.trim()) throw new Error(`Every ${label} requires a non-empty provider ID`);
    if (seen.has(value)) throw new Error(`Duplicate ${label} provider ID: ${JSON.stringify(value)}`);
    seen.add(value);
  }
}

export { BOOK_METADATA_LIMITS, normalizeBookMetadata, normalizeIsbn13, type NormalizedBookMetadata } from "./book-metadata";
export * from "./publications";

const POSITION_SUFFIX = /(?:^|\s·\s)(\d{1,3})%$/u;

/**
 * How far through its book a passage sits, from 0 to 1, when the importer
 * recorded it as a trailing "· 42%" (Kobo) or a bare "42%". Page and Kindle
 * location numbers are not positions without the book's length, so they
 * return undefined.
 */
export function passagePosition(location: string | undefined): number | undefined {
  const match = location?.match(POSITION_SUFFIX);
  if (!match?.[1]) return undefined;
  const percent = Number(match[1]);
  return percent <= 100 ? percent / 100 : undefined;
}

/** The readable part of a stored location, without any trailing percentage. */
export function passagePlace(location: string | undefined): string | undefined {
  const place = location?.replace(POSITION_SUFFIX, "").trim();
  return place || undefined;
}

const IMPORT_BOOK_KEYS = ["providerRecordId", "title", "authors", "isbn13", "description", "publisher", "series", "seriesNumber", "language", "status"] as const;
const IMPORT_ANNOTATION_KEYS = ["providerRecordId", "bookProviderRecordId", "text", "note", "location", "createdAt"] as const;

/**
 * An import record as JSON in a fixed field order, so a record fingerprints
 * the same whichever way it reached the server (field order is not preserved
 * by every transport). Web imports keep the SHA-256 of this to tell whether a
 * record changed at the source since it was last imported.
 */
export function canonicalImportJson(kind: "book" | "annotation", record: object): string {
  const keys = kind === "book" ? IMPORT_BOOK_KEYS : IMPORT_ANNOTATION_KEYS;
  const source = record as Record<string, unknown>;
  return JSON.stringify(Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]])));
}
export * from "./widgets";
export * from "./library-statistics";
export * from "./media-statistics";
export * from "./library-duplicates";
export * from "./dashboards";

/** Colour and membership changes do not edit the imported quotation. */
export function importedHighlightDiffers(
  highlight: { readonly text: string; readonly sourceLocation?: string },
  source: { readonly text?: string; readonly location?: string },
): boolean {
  return highlight.text !== source.text?.trim() ||
    (highlight.sourceLocation?.trim() || undefined) !== (source.location?.trim() || undefined);
}

export * from "./works";
export * from "./work-links";
export * from "./episodes";
export * from "./library-settings";
export * from "./medium-change";
export * from "./quote-locations";
export * from "./sources";
