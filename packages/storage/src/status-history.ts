import { MAX_STATUS_EVENTS_PER_BOOK } from "@leaflogue/contracts";
import type { DatabaseSync } from "node:sqlite";

export function requireStatusHistoryCapacity(database: DatabaseSync, bookIds: readonly string[], adding: number): void {
  const count = Number((database.prepare(
    `SELECT count(*) AS count FROM reading_status_events WHERE book_id IN (${bookIds.map(() => "?").join(", ")})`,
  ).get(...bookIds) as { count: number }).count);
  if (count + adding > MAX_STATUS_EVENTS_PER_BOOK) {
    throw new Error(`A book can keep at most ${MAX_STATUS_EVENTS_PER_BOOK} reading-status changes`);
  }
}
