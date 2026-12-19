import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import initSqlJs from "sql.js";
import { afterEach, describe, expect, it } from "vitest";
import { applyWriteAheadLog } from "./wal";

const require = createRequire(import.meta.url);
let folder: string;
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A database whose last rows are only in its log, read while still open, as a reader leaves it. */
function databaseWithLog(rows: readonly string[], logged: readonly string[]) {
  folder = mkdtempSync(join(tmpdir(), "leaflogue-wal-"));
  const path = join(folder, "KoboReader.sqlite");
  const database = new DatabaseSync(path);
  database.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE Bookmark (Text TEXT)");
  const insert = database.prepare("INSERT INTO Bookmark (Text) VALUES (?)");
  for (const row of rows) insert.run(row);
  database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  for (const row of logged) insert.run(row);
  const files = { database: new Uint8Array(readFileSync(path)), log: new Uint8Array(readFileSync(`${path}-wal`)) };
  database.close();
  return files;
}

async function texts(bytes: Uint8Array): Promise<string[]> {
  const SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
  const database = new SQL.Database(bytes);
  try {
    return (database.exec("SELECT Text FROM Bookmark ORDER BY rowid")[0]?.values ?? []).map(([text]) => String(text));
  } finally {
    database.close();
  }
}

describe("a database's write-ahead log, in the browser", () => {
  it("adds the rows only the log holds", async () => {
    const { database, log } = databaseWithLog(["The lighthouse kept a ledger."], ["A harbour remembers every boat.", "Tides keep their own hours."]);
    expect(await texts(database)).toEqual(["The lighthouse kept a ledger."]);
    expect(await texts(applyWriteAheadLog(database, log))).toEqual(["The lighthouse kept a ledger.", "A harbour remembers every boat.", "Tides keep their own hours."]);
  });

  it("keeps only whole, committed transactions from a log cut short", async () => {
    const { database, log } = databaseWithLog(["The lighthouse kept a ledger."], ["A harbour remembers every boat."]);
    const pageSize = new DataView(log.buffer, log.byteOffset).getUint32(8);
    // The last frame commits the second row; without all of it, only the first row stands.
    expect(await texts(applyWriteAheadLog(database, log.subarray(0, log.byteLength - pageSize / 2)))).toEqual(["The lighthouse kept a ledger."]);
  });

  it("ignores a log that belongs to another database, is damaged, or isn't a log", async () => {
    const { database, log } = databaseWithLog(["The lighthouse kept a ledger."], ["A harbour remembers every boat."]);
    const otherSalt = log.slice();
    otherSalt[16]! ^= 0xff;
    const damaged = log.slice();
    damaged[log.byteLength - 1]! ^= 0xff;
    for (const wrong of [otherSalt, damaged, new Uint8Array(10), new TextEncoder().encode("x".repeat(64))]) {
      expect(await texts(applyWriteAheadLog(database, wrong))).toEqual(["The lighthouse kept a ledger."]);
    }
  });
});
