import {
  isCanonicalUuid, MAX_SYNC_ORGANIZATION_MEMBERSHIPS, MAX_SYNCED_STATUS_EVENTS_PER_BOOK, MAX_THREADS_PER_HIGHLIGHT,
  normalizeHighlightColour, optionalText, requiredNote, requiredText, syncedEntityId,
} from "@leaflogue/contracts";
import type { ReadingStatusEvent, SyncedChange } from "@leaflogue/contracts";
import {
  getWorkAdapter, normalizeBookMetadata, normalizeQuoteLocation, normalizeSyncedWork, validateCompletionDate,
} from "@leaflogue/domain";

/**
 * Another device's change, checked and laid out as the row PostgreSQL stores.
 * Changes applied singly and in batches read the same rules from here.
 */

export type SyncedUpsert<Type extends SyncedChange["entityType"]> =
  Extract<SyncedChange, { entityType: Type; operation: "upsert" }>;

/** The changed entity's id, once the claim naming it is known to be well formed. */
export function requireSyncedClaim(change: SyncedChange): string {
  if (!isCanonicalUuid(change.deviceId) || !Number.isSafeInteger(change.deviceRevision) || change.deviceRevision < 1) {
    throw new Error("Synced change revision is invalid");
  }
  const entityId = syncedEntityId(change);
  if (!isCanonicalUuid(entityId)) throw new Error("Synced change entity is invalid");
  return entityId;
}

export function syncedBookRow(change: SyncedUpsert<"book">) {
  const { title, authors, ...metadata } = normalizeBookMetadata(change.book);
  const work = change.work === undefined ? undefined : normalizeSyncedWork(change.book, change.work);
  return {
    title, authors, metadata,
    status: change.book.status,
    archived: change.book.archived,
    completedOn: (change.book.status === "finished" ? validateCompletionDate(change.book.completedOn) : undefined) ?? null,
    // A plain root payload is a book.
    medium: work?.medium ?? "book",
    releaseYear: work?.releaseYear ?? null,
    details: work?.details ?? {},
    pinnedHighlightId: work?.pinnedHighlightId ?? null,
  };
}

export function syncedBookContainerIds(change: SyncedUpsert<"book">) {
  return {
    collectionIds: requireSyncIds(change.collectionIds, "Book collection membership"),
    tagIds: requireSyncIds(change.tagIds, "Book tag membership"),
  };
}

export function syncedHighlightRow(change: SyncedUpsert<"highlight">, workMedium: string | undefined) {
  const { highlight } = change;
  if (highlight.location !== undefined && workMedium === undefined) throw new Error("Synced highlight's work no longer exists");
  return {
    text: requiredText(highlight.text, "Highlight", 100_000),
    sourceLocation: optionalText(highlight.sourceLocation, 2_000) ?? null,
    location: highlight.location === undefined ? null
      : normalizeQuoteLocation(getWorkAdapter(workMedium!).medium, highlight.location) ?? null,
    sourceCreatedAt: validEpoch(highlight.sourceCreatedAt, true),
    createdAt: validEpoch(highlight.createdAt),
    colour: normalizeHighlightColour(highlight.colour) ?? null,
  };
}

export function syncedHighlightContainerIds(change: SyncedUpsert<"highlight">) {
  return {
    tagIds: requireSyncIds(change.tagIds, "Passage tag membership"),
    threadIds: requireSyncIds(change.threadIds, "Passage thread membership", MAX_THREADS_PER_HIGHLIGHT),
  };
}

export function syncedNoteRow(change: SyncedUpsert<"note">) {
  const markdown = requiredNote(change.note.markdown);
  if (!["reader", "import", "ai"].includes(change.note.origin)) throw new Error("Synced note origin is invalid");
  if (change.note.highlightId && ((change.tagIds?.length ?? 0) > 0 || (change.threadIds?.length ?? 0) > 0)) {
    throw new Error("Only a reflection can join tags and threads");
  }
  return { markdown, highlightId: change.note.highlightId ?? null, origin: change.note.origin, createdAt: validEpoch(change.note.createdAt) };
}

/** Absent membership comes only from an older client: keep what is stored. */
export function syncedNoteContainerIds(change: SyncedUpsert<"note">) {
  return {
    tagIds: change.tagIds === undefined ? undefined : requireSyncIds(change.tagIds, "Reflection tag membership"),
    threadIds: change.threadIds === undefined ? undefined
      : requireSyncIds(change.threadIds, "Reflection thread membership", MAX_THREADS_PER_HIGHLIGHT),
  };
}

/** Status events as `jsonb_to_recordset` reads them. */
export function syncedStatusEventRows(events: readonly ReadingStatusEvent[], bookId: string) {
  return requireStatusEvents(events, bookId).map((event) => ({
    id: event.id, status: event.status, source: event.source, changed_at: event.changedAt,
    completed_on: event.completedOn ?? null, book_revision: event.bookRevision,
  }));
}

export function requireStatusEvents(events: readonly ReadingStatusEvent[], bookId: string): ReadingStatusEvent[] {
  // `Array.isArray` would widen this readonly array to any[]; callers pass arrays.
  if (events.length > MAX_SYNCED_STATUS_EVENTS_PER_BOOK ||
      new Set(events.map(({ id }) => id)).size !== events.length ||
      !events.every((event) => isCanonicalUuid(event.id) && event.bookId === bookId &&
        ["unread", "reading", "finished", "paused"].includes(event.status) &&
        ["reader", "merge", "kindle", "kobo", "portable"].includes(event.source) &&
        Number.isSafeInteger(event.changedAt) && event.changedAt >= 0 &&
        Number.isSafeInteger(event.bookRevision) && event.bookRevision > 0 &&
        (event.completedOn === undefined || validateCompletionDate(event.completedOn) === event.completedOn))) {
    throw new Error("Book reading history is invalid");
  }
  return [...events];
}

export function requireSyncIds(value: unknown, label: string, maximum = MAX_SYNC_ORGANIZATION_MEMBERSHIPS): string[] {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!Array.isArray(parsed) || parsed.length > maximum ||
      new Set(parsed).size !== parsed.length ||
      !parsed.every((id) => typeof id === "string" && isCanonicalUuid(id))) {
    throw new Error(`${label} is invalid`);
  }
  return parsed as string[];
}

export function validEpoch(value: number | undefined, optional = false): number | null {
  if (value === undefined) {
    if (optional) return null;
    throw new Error("Synced timestamp is invalid");
  }
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Synced timestamp is invalid");
  return value;
}
