import type { DatabaseSync } from "node:sqlite";

/** A thread's existing 500-entry budget covers quotes and reflections together. */
export function requireThreadEntryCapacity(database: DatabaseSync, threadId: string): void {
  const row = database.prepare(`SELECT (SELECT count(*) FROM thread_highlights WHERE thread_id = ?) +
    (SELECT count(*) FROM thread_notes WHERE thread_id = ?) AS count`).get(threadId, threadId) as { count: number };
  if (row.count >= 500) throw new Error("A thread can contain at most 500 entries");
}
