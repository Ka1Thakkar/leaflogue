import { createHash } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";

/** Prepares a statement, or gives back the one prepared before. */
export type Prepare = (sql: string) => StatementSync;

/** Rows by key, each group in the order the rows came. */
export function groupBy<T>(rows: Iterable<T>, keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const SQLITE_BUSY = 5;

/**
 * Switches to write-ahead logging. The switch ignores the busy timeout and
 * fails at once if another copy of the app is opening the library too, so wait
 * for that copy with a lock that does honour it, then try again.
 */
export function useWriteAheadLog(database: DatabaseSync): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      database.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      const code = (error as { errcode?: number }).errcode ?? 0;
      if ((code & 0xff) !== SQLITE_BUSY || attempt === 5) throw error;
      database.exec("BEGIN EXCLUSIVE");
      database.exec("COMMIT");
    }
  }
}

/** A coherent read on the caller-owned connection, with no change to write ownership. */
export function readSnapshot<T>(database: DatabaseSync, read: () => T): T {
  database.exec("BEGIN");
  try {
    const result = read();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/** The caller owns the connection; composing a write must not open a second transaction. */
export function writeTransaction<T>(database: DatabaseSync, write: () => T): T {
  // Inside another write (two steps that must land together), nest as a
  // savepoint: a failure undoes only this step and the outer write decides.
  if (database.isTransaction) {
    database.exec("SAVEPOINT nested_write");
    try {
      const result = write();
      database.exec("RELEASE nested_write");
      return result;
    } catch (error) {
      database.exec("ROLLBACK TO nested_write");
      database.exec("RELEASE nested_write");
      throw error;
    }
  }
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
