import type { WorkId } from "@leaflogue/contracts";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/** Active profiles with bindings to this work, including profiles whose book mapping was previously moved. */
export function activeWorkImportSourceIds(database: DatabaseSync, workId: WorkId): string[] {
  return (database.prepare(`SELECT id FROM import_sources WHERE retired = 0 AND (
      id IN (SELECT source_id FROM source_books WHERE book_id = ?)
      OR id IN (SELECT source_id FROM source_annotations WHERE highlight_id IN (SELECT id FROM highlights WHERE book_id = ?)
        OR note_id IN (SELECT id FROM notes WHERE book_id = ?))) ORDER BY id`)
    .all(workId, workId, workId) as unknown as { id: string }[]).map(({ id }) => id);
}

/** Within the medium-change transaction: freeze provenance under a retired profile, freeing the active IDs for later book imports. */
export function freezeWorkImportSources(database: DatabaseSync, workId: WorkId, sourceIds: readonly string[], now: number): void {
  for (const sourceId of sourceIds) {
    const frozenId = randomUUID();
    database.prepare(`INSERT INTO import_sources (id, provider, external_identity, display_name, path_hint_hash, created_at, updated_at, retired)
      SELECT ?, provider, ?, display_name, NULL, created_at, ?, 1 FROM import_sources WHERE id = ? AND retired = 0`)
      .run(frozenId, `profile:${frozenId}`, now, sourceId);
    database.prepare("UPDATE source_books SET source_id = ? WHERE source_id = ? AND book_id = ?").run(frozenId, sourceId, workId);
    database.prepare(`UPDATE source_annotations SET source_id = ? WHERE source_id = ? AND (
      highlight_id IN (SELECT id FROM highlights WHERE book_id = ?) OR note_id IN (SELECT id FROM notes WHERE book_id = ?))`)
      .run(frozenId, sourceId, workId, workId);
    database.prepare("UPDATE import_conflicts SET source_id = ? WHERE source_id = ? AND book_id = ?").run(frozenId, sourceId, workId);
  }
}
