import { isUuid, WORK_MEDIA, type WorkCredit, type Book, type NewWork, type SyncedWorkFields, type WorkMetadata, type ReadingStatus, type WorkAdapter, type WorkMedium, type Work } from "@leaflogue/contracts";
import { normalizeLibraryMetadata } from "./book-metadata";
import { WORK_ADAPTERS } from "./media";

const MAX_CREDITS = 200;
const MAX_CREDIT_TEXT = 300;

/**
 * A medium's credits: known roles only, names required, ordered by role as
 * the medium shows them (the reader's order kept within a role).
 */
function normalizeCredits(roles: readonly string[], value: unknown): readonly WorkCredit[] {
  if (!Array.isArray(value) || value.length > MAX_CREDITS) throw new Error("Credits are invalid");
  const credits = value.map((candidate): WorkCredit => {
    const credit = record(candidate, "Credit");
    if (Object.keys(credit).some((key) => key !== "role" && key !== "name" && key !== "character")) throw new Error("Credit contains unsupported fields");
    if (typeof credit.role !== "string" || !roles.includes(credit.role)) throw new Error("Credit role is not one this medium uses");
    const name = text(credit.name, "Credit name", MAX_CREDIT_TEXT);
    if (!name) throw new Error("Credit name is required");
    const character = text(credit.character, "Credit character", MAX_CREDIT_TEXT);
    return { role: credit.role, name, ...(character ? { character } : {}) };
  });
  return credits
    .map((credit, index) => ({ credit, index }))
    .sort((left, right) => roles.indexOf(left.credit.role) - roles.indexOf(right.credit.role) || left.index - right.index)
    .map(({ credit }) => credit);
}

/** An untrusted medium never indexes Object.prototype or silently becomes a book. */
export function getWorkAdapter<M extends WorkMedium>(medium: M): WorkAdapter<M>;
export function getWorkAdapter(medium: unknown): WorkAdapter;
export function getWorkAdapter(medium: unknown): WorkAdapter {
  if (typeof medium !== "string" || !Object.hasOwn(WORK_ADAPTERS, medium)) throw new Error("Choose a supported work medium");
  return WORK_ADAPTERS[medium as WorkMedium];
}

/** What a medium calls a status ("Watched", "Listening"), or undefined when it has no such status. */
export function statusLabelFor(medium: WorkMedium, status: ReadingStatus | undefined): string | undefined {
  return status === undefined ? undefined : getWorkAdapter(medium).statuses.find(({ value }) => value === status)?.label;
}

/**
 * What to call one work: its medium's label, or the label of a choice that
 * names it, such as "Anime" for a show whose format is anime.
 */
export function workLabel(work: { readonly medium: WorkMedium; readonly details?: object }): string {
  const policy = getWorkAdapter(work.medium);
  const details = (work.details ?? {}) as Record<string, unknown>;
  for (const field of policy.detailFields) {
    if (field.kind !== "choice") continue;
    const chosen = field.options?.find((option) => option.value === details[field.key]);
    if (chosen) return chosen.label;
  }
  return policy.label;
}

export function listWorkAdapters(): readonly WorkAdapter[] {
  return Object.freeze(WORK_MEDIA.map((medium) => getWorkAdapter(medium)));
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} is invalid`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, maximum: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${label} is invalid`);
  const normalized = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (normalized.length > maximum) throw new Error(`${label} is too long`);
  return normalized || undefined;
}

/** Validate editor/import metadata before any persistence adapter sees it. */
export function normalizeWorkMetadata<M extends WorkMedium>(input: NewWork<M>): WorkMetadata<M>;
export function normalizeWorkMetadata(input: unknown): WorkMetadata;
export function normalizeWorkMetadata(input: unknown): WorkMetadata {
  const value = record(input, "Work metadata");
  const policy = getWorkAdapter(value.medium);
  const common = ["medium", "title", "authors", "description", "language", "coverUrl", "releaseYear", "details"];
  const rootFields: readonly string[] = policy.rootFields;
  const allowed = new Set([...common, ...rootFields]);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error("Work metadata contains fields unsupported by its medium");
  if (typeof value.title !== "string") throw new Error("Work title is required");
  if (value.authors !== undefined && (!Array.isArray(value.authors) || !value.authors.every((author) => typeof author === "string"))) {
    throw new Error("Work creators are invalid");
  }
  for (const field of ["description", "language", "coverUrl", ...rootFields]) {
    if (value[field] !== undefined && typeof value[field] !== "string") throw new Error(`Work ${field} is invalid`);
  }
  const metadata = normalizeLibraryMetadata({
    title: value.title,
    authors: (value.authors ?? []) as readonly string[],
    ...Object.fromEntries(["description", "language", "coverUrl", ...rootFields].filter((field) => value[field] !== undefined).map((field) => [field, value[field]])),
  }, "Work");
  const releaseYear = normalizeReleaseYear(value.releaseYear);
  const details = normalizeWorkDetails(policy.medium, value.details);
  return { ...metadata, medium: policy.medium, ...(releaseYear !== undefined ? { releaseYear } : {}), details } as WorkMetadata;
}


function normalizeReleaseYear(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 9999) {
    throw new Error("Release year must be between 1 and 9999");
  }
  return value;
}

/**
 * A stored book row as a work of its medium, for every reader of rows (the
 * desktop's library and the web bridge). Books keep their book-only fields;
 * other media leave them out, and keep a status only when the medium has one.
 * `details` arrive already checked by the caller.
 */
export function bookAsWork(book: Book, fields: {
  readonly medium: WorkMedium;
  readonly details: object;
  readonly releaseYear?: number;
  readonly pinnedHighlightId?: string;
}): Work {
  const policy = getWorkAdapter(fields.medium);
  const { publisher, series, seriesNumber, isbn13, status, completedOn, ...base } = book;
  const root = { publisher, series, seriesNumber, isbn13 };
  return {
    ...base,
    medium: policy.medium,
    ...(fields.pinnedHighlightId !== undefined ? { pinnedHighlightId: fields.pinnedHighlightId } : {}),
    ...(fields.releaseYear !== undefined ? { releaseYear: fields.releaseYear } : {}),
    details: fields.details,
    ...Object.fromEntries(policy.rootFields.filter((field) => root[field]).map((field) => [field, root[field]])),
    ...(policy.statuses.length > 0 ? { status, ...(completedOn ? { completedOn } : {}) } : {}),
  } as Work;
}

/** Validate stored/editor details without re-normalizing the rest of a retained work. */
export function normalizeWorkDetails(medium: WorkMedium, input: unknown): import("@leaflogue/contracts").WorkDetailsByMedium[WorkMedium] {
  const policy = getWorkAdapter(medium);
  const incomingDetails = input === undefined ? {} : record(input, "Work details");
  const fields = policy.detailFields;
  if (Object.keys(incomingDetails).some((key) => !fields.some((field) => field.key === key))) throw new Error("Work details contain fields unsupported by its medium");
  const details: Record<string, string | number | readonly string[] | readonly WorkCredit[]> = {};
  for (const field of fields) {
    const candidate = incomingDetails[field.key];
    if (candidate === undefined) continue;
    if (field.kind === "credits") {
      const credits = normalizeCredits(policy.creditRoles, candidate);
      if (credits.length > 0) details[field.key] = credits;
    } else if (field.kind === "text") {
      const normalized = text(candidate, field.label, 500);
      if (normalized !== undefined) details[field.key] = normalized;
    } else if (field.kind === "choice") {
      if (!field.options?.some((option) => option.value === candidate)) throw new Error(`${field.label} is not one this medium uses`);
      details[field.key] = candidate as string;
    } else if (field.kind === "duration") {
      if (typeof candidate !== "number" || !Number.isSafeInteger(candidate) || candidate < 1) throw new Error("Duration must be a positive number of seconds");
      details[field.key] = candidate;
    } else {
      if (!Array.isArray(candidate) || candidate.length > 50) throw new Error("Platforms are invalid");
      const platforms = [...new Set(candidate.map((platform) => {
        if (typeof platform !== "string") throw new Error("Platform is invalid");
        return text(platform, "Platform", 200);
      }).filter((platform): platform is string => platform !== undefined))];
      if (platforms.length > 0) details[field.key] = platforms;
    }
  }
  return details;
}

/** Normalize the extra root fields shared by provider replay and snapshot reads. */
export function normalizeSyncedWork(book: Book, value: unknown): SyncedWorkFields {
  const input = record(value, "Synced work");
  const { medium, statuses } = getWorkAdapter(input.medium);
  if (Object.keys(input).some((key) => key !== "medium" && key !== "releaseYear" && key !== "details" && key !== "pinnedHighlightId")) {
    throw new Error("Synced work contains unsupported fields");
  }
  if (input.pinnedHighlightId !== undefined && (typeof input.pinnedHighlightId !== "string" || !isUuid(input.pinnedHighlightId))) {
    throw new Error("Synced work pin is invalid");
  }
  if (medium !== "book" && (book.publisher !== undefined || book.series !== undefined ||
      book.seriesNumber !== undefined || book.isbn13 !== undefined)) {
    throw new Error("Synced work contains book-only metadata");
  }
  const statusAllowed = statuses.length === 0 ? book.status === "unread" : statuses.some(({ value }) => value === book.status);
  if (!statusAllowed || (book.status !== "finished" && book.completedOn !== undefined)) throw new Error("Synced work status is invalid");
  const releaseYear = normalizeReleaseYear(input.releaseYear);
  const details = normalizeWorkDetails(medium, input.details);
  return {
    medium, ...(releaseYear !== undefined ? { releaseYear } : {}), details,
    ...(typeof input.pinnedHighlightId === "string" ? { pinnedHighlightId: input.pinnedHighlightId } : {}),
  } as SyncedWorkFields;
}

/** Plain books still fit the existing root payload while transport rollout is staged. */
export function includesSyncedWorkFields(medium: unknown, releaseYear: unknown, details: object, pinnedHighlightId?: unknown): boolean {
  return (medium !== undefined && medium !== "book") || releaseYear !== undefined || Object.keys(details).length > 0 ||
    (pinnedHighlightId !== undefined && pinnedHighlightId !== null);
}
