import type { DatabaseSync } from "node:sqlite";
import { deleteWorkSources } from "./work-sources";

/** Shared deletion rules. The caller owns the transaction, including any outbox suppression. */
export function nextTombstoneRevision(database: DatabaseSync, entityType: string, entityId: string, minimum: number): number {
  const row = database.prepare(
    "SELECT revision FROM sync_tombstones WHERE entity_type = ? AND entity_id = ?",
  ).get(entityType, entityId) as { revision: number } | undefined;
  return row ? Math.max(row.revision + 1, minimum) : minimum;
}

export function writeTombstone(database: DatabaseSync, entityType: string, entityId: string, bookId: string, revision: number, now: number): void {
  database.prepare(
    `INSERT INTO sync_tombstones (entity_type, entity_id, book_id, revision, deleted_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(entity_type, entity_id) DO UPDATE SET
       book_id = excluded.book_id, revision = max(sync_tombstones.revision + 1, excluded.revision),
       deleted_at = excluded.deleted_at`,
  ).run(entityType, entityId, bookId, revision, now);
}

export function tombstoneBook(database: DatabaseSync, id: string, currentRevision: number | undefined, now: number): number {
  const revision = currentRevision !== undefined ? currentRevision + 1 : nextTombstoneRevision(database, "book", id, 1);
  if (currentRevision !== undefined) database.prepare(
    "UPDATE books SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?",
  ).run(now, now, revision, id);
  database.prepare("DELETE FROM collection_books WHERE book_id = ?").run(id);
  database.prepare("DELETE FROM book_tags WHERE book_id = ?").run(id);
  database.prepare(
    "UPDATE work_links SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE deleted_at IS NULL AND (from_work_id = ? OR to_work_id = ?)",
  ).run(now, now, id, id);
  deleteWorkSources(database, id);
  writeTombstone(database, "book", id, id, revision, now);
  return revision;
}
