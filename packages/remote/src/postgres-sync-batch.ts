import { MAX_NOTES_PER_HIGHLIGHT, syncedLinkedWorkIds, syncedParentBookId, type SyncedChange, type WorkMedium } from "@leaflogue/contracts";
import { normalizeWorkLinkBetween } from "@leaflogue/domain";
import type { PostgresClient } from "./postgres";
import type { PostgresLibraryMutations } from "./postgres-library";
import {
  requireSyncedClaim, syncedBookContainerIds, syncedBookRow, syncedHighlightContainerIds, syncedHighlightRow,
  syncedNoteContainerIds, syncedNoteRow, syncedStatusEventRows, validEpoch, type SyncedUpsert,
} from "./postgres-synced-rows";

/**
 * A first sync, or a large import, sends thousands of records the library has
 * never seen. None can conflict, so a run of one kind goes in together with a
 * handful of statements, where `applySyncedChange` needs a dozen for each.
 *
 * Only records that are plainly new take this path: no row, claim or tombstone
 * under their id, everything they refer to live, and nothing for them to
 * displace. `applySyncedChange` decides everything else, so no rule about who
 * wins is repeated here.
 */

const TABLES = { book: "books", highlight: "highlights", note: "notes", "work-link": "work_links" } as const;
type BatchedType = keyof typeof TABLES;
type BatchedChange = SyncedUpsert<BatchedType>;

/** The changes from `start` that could go in together: upserts of one kind. */
export function newChangeRun(changes: readonly SyncedChange[], start: number): readonly BatchedChange[] {
  const type = changes[start]?.entityType;
  let end = start;
  while (end < changes.length && isBatched(changes[end]!) && changes[end]!.entityType === type) end += 1;
  return changes.slice(start, end) as BatchedChange[];
}

function isBatched(change: SyncedChange): change is BatchedChange {
  return change.operation === "upsert" && Object.hasOwn(TABLES, change.entityType);
}

/**
 * Apply the new records at the front of a run, all or none. `applied` of them
 * landed; the `single` that follow are not plainly new and must be applied one
 * at a time before the rest is offered again.
 */
export async function applyNewSyncedChanges(
  client: PostgresClient,
  library: PostgresLibraryMutations,
  libraryId: string,
  run: readonly BatchedChange[],
): Promise<{ readonly applied: number; readonly single: number }> {
  return library.transaction(async () => {
    const records = await planNewRecords(client, libraryId, run);
    const refused = records.findIndex((record) => record === undefined);
    const applied = refused < 0 ? records.length : refused;
    if (applied > 0) await insertRecords(client, libraryId, run[0]!.entityType, records.slice(0, applied) as NewRecord[]);
    const next = records.findIndex((record, index) => index > applied && record !== undefined);
    return { applied, single: (next < 0 ? records.length : next) - applied };
  });
}

/** One new record, named as `jsonb_to_recordset` reads it. */
interface NewRecord {
  readonly id: string;
  readonly device_id: string;
  readonly device_revision: number;
  readonly row: Readonly<Record<string, unknown>>;
  /** The book whose revision a new quote or note moves on. */
  readonly parentId?: string;
  readonly collectionIds?: readonly string[];
  readonly tagIds?: readonly string[];
  readonly threadIds?: readonly string[];
  readonly events?: ReturnType<typeof syncedStatusEventRows>;
}

/** What the library holds that a run's records depend on. */
interface Surroundings {
  /** Live works by id. */
  readonly media: ReadonlyMap<string, WorkMedium>;
  /** Ids of live collections, tags and threads. */
  readonly containers: ReadonlySet<string>;
  /** Live quotes by id, with room left for this many more notes. */
  readonly quotes: Map<string, { readonly bookId: string; room: number }>;
  /** Works another link already points to, in the library or earlier in the run. */
  readonly linked: Set<string>;
  /** Status events stored already, or earlier in the run. */
  readonly events: Set<string>;
}

async function planNewRecords(
  client: PostgresClient, libraryId: string, run: readonly BatchedChange[],
): Promise<Array<NewRecord | undefined>> {
  const { entityType } = run[0]!;
  const seen = new Set(await ids(client, `
    SELECT ids.id::text AS id FROM unnest($2::uuid[]) AS ids(id)
    WHERE EXISTS (SELECT 1 FROM leaflogue.${TABLES[entityType]} AS entity WHERE entity.library_id = $1 AND entity.id = ids.id)
      OR EXISTS (SELECT 1 FROM leaflogue.synced_writers AS writers
        WHERE writers.library_id = $1 AND writers.entity_type = $3 AND writers.entity_id = ids.id)
      OR EXISTS (SELECT 1 FROM leaflogue.sync_tombstones AS tombstones
        WHERE tombstones.library_id = $1 AND tombstones.entity_type = $3 AND tombstones.entity_id = ids.id)
  `, [libraryId, run.map(requireSyncedClaim), entityType]));
  const around = await surroundings(client, libraryId, run);
  return run.map((change) => {
    const id = requireSyncedClaim(change);
    if (seen.has(id)) return undefined;
    seen.add(id);
    try {
      return newRecord(id, change, around);
    } catch {
      // Applied alone, it fails with the same reason, named to the reader.
      return undefined;
    }
  });
}

async function surroundings(client: PostgresClient, libraryId: string, run: readonly BatchedChange[]): Promise<Surroundings> {
  const workIds = unique(run.flatMap((change) => [syncedParentBookId(change), ...syncedLinkedWorkIds(change)]));
  const wantedContainers = {
    collections: unique(run.flatMap((change) => change.entityType === "book" ? change.collectionIds : [])),
    tags: unique(run.flatMap((change) => change.entityType === "work-link" ? [] : change.tagIds ?? [])),
    threads: unique(run.flatMap((change) => change.entityType === "highlight" || change.entityType === "note" ? change.threadIds ?? [] : [])),
  };
  const highlightIds = unique(run.map((change) => change.entityType === "note" ? change.note.highlightId : undefined));
  const eventIds = unique(run.flatMap((change) => change.entityType === "book" ? (change.statusEvents ?? []).map(({ id }) => id) : []));

  const media = workIds.length === 0 ? [] : (await client.query<{ id: string; medium: WorkMedium }>(`
    SELECT id::text AS id, medium FROM leaflogue.books
    WHERE library_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM leaflogue.sync_tombstones AS tombstones
      WHERE tombstones.library_id = $1 AND tombstones.entity_type = 'book' AND tombstones.entity_id = books.id)
  `, [libraryId, workIds])).rows;
  const containers: string[] = [];
  for (const [table, wanted] of Object.entries(wantedContainers)) {
    if (wanted.length > 0) containers.push(...await ids(client, `
      SELECT id::text AS id FROM leaflogue.${table} WHERE library_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
    `, [libraryId, wanted]));
  }
  const quotes = highlightIds.length === 0 ? [] : (await client.query<{ id: string; book_id: string; notes: number | string }>(`
    SELECT highlights.id::text AS id, highlights.book_id::text AS book_id, (
      SELECT count(*) FROM leaflogue.notes AS notes
      WHERE notes.library_id = $1 AND notes.highlight_id = highlights.id AND notes.deleted_at IS NULL) AS notes
    FROM leaflogue.highlights AS highlights
    WHERE highlights.library_id = $1 AND highlights.id = ANY($2::uuid[]) AND highlights.deleted_at IS NULL
  `, [libraryId, highlightIds])).rows;
  const linked = run[0]!.entityType !== "work-link" ? [] : await ids(client, `
    SELECT DISTINCT to_work_id::text AS id FROM leaflogue.work_links
    WHERE library_id = $1 AND to_work_id = ANY($2::uuid[]) AND deleted_at IS NULL
  `, [libraryId, workIds]);
  const events = eventIds.length === 0 ? [] : await ids(client, `
    SELECT id::text AS id FROM leaflogue.reading_status_events WHERE library_id = $1 AND id = ANY($2::uuid[])
  `, [libraryId, eventIds]);
  return {
    media: new Map(media.map(({ id, medium }) => [id, medium])),
    containers: new Set(containers),
    quotes: new Map(quotes.map((quote) => [quote.id, { bookId: quote.book_id, room: MAX_NOTES_PER_HIGHLIGHT - Number(quote.notes) }])),
    linked: new Set(linked),
    events: new Set(events),
  };
}

/** The change as a new record, or undefined when something it refers to is missing or already taken. */
function newRecord(id: string, change: BatchedChange, around: Surroundings): NewRecord | undefined {
  const claim = { id, device_id: change.deviceId, device_revision: change.deviceRevision };
  const parentId = syncedParentBookId(change);
  const parentMedium = parentId && around.media.get(parentId);
  if (parentId && !parentMedium) return undefined;
  const live = (wanted: readonly string[] | undefined) => (wanted ?? []).every((container) => around.containers.has(container));

  if (change.entityType === "book") {
    const { collectionIds, tagIds } = syncedBookContainerIds(change);
    const events = syncedStatusEventRows(change.statusEvents ?? [], id);
    if (!live(collectionIds) || !live(tagIds) || events.some((event) => around.events.has(event.id))) return undefined;
    const row = syncedBookRow(change);
    for (const event of events) around.events.add(event.id);
    return { ...claim, collectionIds, tagIds, events, row: {
      title: row.title, authors: row.authors, metadata: row.metadata, status: row.status, archived: row.archived,
      completed_on: row.completedOn, medium: row.medium, release_year: row.releaseYear, details_json: row.details,
      pinned_highlight_id: row.pinnedHighlightId,
    } };
  }
  if (change.entityType === "highlight") {
    const { tagIds, threadIds } = syncedHighlightContainerIds(change);
    if (!live(tagIds) || !live(threadIds)) return undefined;
    const row = syncedHighlightRow(change, parentMedium);
    return { ...claim, parentId: parentId!, tagIds, threadIds, row: {
      book_id: parentId, text: row.text, source_location: row.sourceLocation, location_json: row.location,
      source_created_at: row.sourceCreatedAt, created_at: row.createdAt, colour: row.colour,
    } };
  }
  if (change.entityType === "note") {
    const { tagIds = [], threadIds = [] } = syncedNoteContainerIds(change);
    if (!live(tagIds) || !live(threadIds)) return undefined;
    const row = syncedNoteRow(change);
    if (row.highlightId) {
      const quote = around.quotes.get(row.highlightId);
      if (!quote || quote.bookId !== parentId || quote.room < 1) return undefined;
      quote.room -= 1;
    }
    return { ...claim, parentId: parentId!, tagIds, threadIds, row: {
      book_id: parentId, highlight_id: row.highlightId, markdown: row.markdown, origin: row.origin, created_at: row.createdAt,
    } };
  }
  const from = around.media.get(change.link.fromWorkId);
  const to = around.media.get(change.link.toWorkId);
  if (!from || !to) return undefined;
  const link = normalizeWorkLinkBetween(change.link, from, to);
  // Another link to the same work may hold the slot this one wants.
  if (around.linked.has(link.toWorkId)) return undefined;
  const createdAt = validEpoch(change.link.createdAt);
  around.linked.add(link.toWorkId);
  return { ...claim, row: {
    kind: link.kind, from_work_id: link.fromWorkId, to_work_id: link.toWorkId, season: link.season ?? null,
    number: link.number ?? null, disc: link.disc ?? null, position: link.position ?? null, created_at: createdAt,
  } };
}

const INSERTS: Readonly<Record<BatchedType, string>> = {
  book: `
    INSERT INTO leaflogue.books
      (library_id, id, title, authors, metadata, status, archived, completed_on, medium, release_year, details_json, pinned_highlight_id, revision, created_at, updated_at)
    SELECT $1, id, title, authors, metadata, status, archived, completed_on, medium, release_year, details_json, pinned_highlight_id, 1, now(), now()
    FROM jsonb_to_recordset($2::jsonb) AS record(id uuid, title text, authors jsonb, metadata jsonb, status text, archived boolean,
      completed_on date, medium text, release_year integer, details_json jsonb, pinned_highlight_id uuid)`,
  highlight: `
    INSERT INTO leaflogue.highlights
      (library_id, id, book_id, text, source_location, location_json, source_created_at, colour, archived, revision, created_at, updated_at)
    SELECT $1, id, book_id, text, source_location, location_json, to_timestamp(source_created_at / 1000.0), colour, false, 1,
      to_timestamp(created_at / 1000.0), now()
    FROM jsonb_to_recordset($2::jsonb) AS record(id uuid, book_id uuid, text text, source_location text, location_json jsonb,
      source_created_at double precision, created_at double precision, colour text)`,
  note: `
    INSERT INTO leaflogue.notes (library_id, id, book_id, highlight_id, markdown, origin, revision, created_at, updated_at)
    SELECT $1, id, book_id, highlight_id, markdown, origin, 1, to_timestamp(created_at / 1000.0), now()
    FROM jsonb_to_recordset($2::jsonb) AS record(id uuid, book_id uuid, highlight_id uuid, markdown text, origin text,
      created_at double precision)`,
  "work-link": `
    INSERT INTO leaflogue.work_links
      (library_id, id, kind, from_work_id, to_work_id, season, number, disc, position, revision, created_at, updated_at)
    SELECT $1, id, kind, from_work_id, to_work_id, season, number, disc, position, 1, to_timestamp(created_at / 1000.0), now()
    FROM jsonb_to_recordset($2::jsonb) AS record(id uuid, kind text, from_work_id uuid, to_work_id uuid, season integer,
      number integer, disc integer, position integer, created_at double precision)`,
};

/** Where each kind keeps its memberships: table, container column, own column. */
const MEMBERSHIPS: Readonly<Record<BatchedType, ReadonlyArray<readonly ["collectionIds" | "tagIds" | "threadIds", string, string, string]>>> = {
  book: [["collectionIds", "collection_books", "collection_id", "book_id"], ["tagIds", "book_tags", "tag_id", "book_id"]],
  highlight: [["tagIds", "highlight_tags", "tag_id", "highlight_id"], ["threadIds", "thread_highlights", "thread_id", "highlight_id"]],
  note: [["tagIds", "note_tags", "tag_id", "note_id"], ["threadIds", "thread_notes", "thread_id", "note_id"]],
  "work-link": [],
};

async function insertRecords(client: PostgresClient, libraryId: string, type: BatchedType, records: readonly NewRecord[]): Promise<void> {
  await client.query(`
    INSERT INTO leaflogue.synced_writers (library_id, entity_type, entity_id, device_id, device_revision, operation)
    SELECT $1, $2, id, device_id, device_revision, 'upsert'
    FROM jsonb_to_recordset($3::jsonb) AS record(id uuid, device_id uuid, device_revision bigint)
  `, [libraryId, type, JSON.stringify(records.map(({ id, device_id, device_revision }) => ({ id, device_id, device_revision })))]);
  await client.query(INSERTS[type], [libraryId, JSON.stringify(records.map(({ id, row }) => ({ id, ...row })))]);
  for (const [key, table, container, own] of MEMBERSHIPS[type]) {
    const pairs = records.flatMap((record) => (record[key] ?? []).map((containerId) => [containerId, record.id] as const));
    if (pairs.length > 0) await client.query(`
      INSERT INTO leaflogue.${table} (library_id, ${container}, ${own}) SELECT $1, * FROM unnest($2::uuid[], $3::uuid[])
    `, [libraryId, pairs.map(([containerId]) => containerId), pairs.map(([, id]) => id)]);
  }
  const events = records.flatMap((record) => (record.events ?? []).map((event) => ({ ...event, book_id: record.id })));
  if (events.length > 0) await client.query(`
    INSERT INTO leaflogue.reading_status_events
      (library_id, id, book_id, status, source, changed_at, completed_on, book_revision)
    SELECT $1, id, book_id, status, source, to_timestamp(changed_at / 1000.0), completed_on, book_revision
    FROM jsonb_to_recordset($2::jsonb) AS record(id uuid, book_id uuid, status text, source text, changed_at double precision,
      completed_on date, book_revision bigint)
    ORDER BY changed_at
  `, [libraryId, JSON.stringify(events)]);
  await client.query(`
    INSERT INTO leaflogue.sync_changes (library_id, entity_type, entity_id, revision)
    SELECT $1, $2, id, 1 FROM unnest($3::uuid[]) WITH ORDINALITY AS record(id, place) ORDER BY place
  `, [libraryId, type, records.map(({ id }) => id)]);
  const parents = records.flatMap(({ parentId }) => parentId ?? []);
  // Each book is announced once for the whole run, but still moves on once for
  // each quote or note in it: a later web edit claims the book at this revision,
  // and must not fall behind the device that sent them.
  if (parents.length > 0) await client.query(`
    WITH touched AS (
      UPDATE leaflogue.books AS book SET revision = book.revision + added.records, updated_at = now()
      FROM (SELECT id, count(*) AS records FROM unnest($2::uuid[]) AS parent(id) GROUP BY id) AS added
      WHERE book.library_id = $1 AND book.id = added.id AND book.deleted_at IS NULL
      RETURNING book.id, book.revision
    )
    INSERT INTO leaflogue.sync_changes (library_id, entity_type, entity_id, revision)
    SELECT $1, 'book', id, revision FROM touched
  `, [libraryId, parents]);
}

async function ids(client: PostgresClient, text: string, values: readonly unknown[]): Promise<string[]> {
  return (await client.query<{ id: string }>(text, values)).rows.map(({ id }) => id);
}

function unique(values: ReadonlyArray<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => value !== undefined))];
}
