import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalLibrary, applyMigrations, latestSchemaVersion, migrations } from "./index";

/**
 * Two copies of the app can open one library at once. Each test lets the other
 * copy open it fully at the worst moment for the first.
 */
describe("two copies opening the same library", () => {
  const previous = latestSchemaVersion - 1;
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "leaflogue-two-copies-"));
    path = join(directory, "library.sqlite");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  function libraryAt(version: number): void {
    const database = new DatabaseSync(path);
    applyMigrations(database, migrations.slice(0, version));
    database.prepare(`INSERT INTO books (id, title, authors_json, created_at, updated_at)
      VALUES ('10000000-0000-4000-8000-000000000000', 'Piranesi', '[]', 1, 1)`).run();
    database.close();
  }

  /** Opens the library while another copy opens it just before the first call with `sql`. */
  function openWhileAnotherCopyOpens(method: "exec" | "prepare", sql: string): { readonly titles: string[]; readonly schemaVersion: number } {
    const original = Reflect.get(DatabaseSync.prototype, method) as (this: DatabaseSync, sql: string) => unknown;
    let raced = false;
    vi.spyOn(DatabaseSync.prototype, method).mockImplementation(function (this: DatabaseSync, statement: string) {
      if (statement === sql && !raced) {
        raced = true;
        new LocalLibrary(path).close();
      }
      return original.call(this, statement) as never;
    });
    const library = new LocalLibrary(path);
    try {
      expect(raced).toBe(true);
      return { titles: library.listBooks().map((book) => book.title), schemaVersion: library.schemaVersion };
    } finally {
      library.close();
    }
  }

  it("opens a library the other copy upgraded first", () => {
    // Old enough that running its upgrades twice fails.
    libraryAt(4);
    expect(openWhileAnotherCopyOpens("exec", "BEGIN IMMEDIATE")).toEqual({ titles: ["Piranesi"], schemaVersion: latestSchemaVersion });
  });

  it("opens a new library the other copy created first", () => {
    expect(openWhileAnotherCopyOpens("exec", "BEGIN IMMEDIATE")).toEqual({ titles: [], schemaVersion: latestSchemaVersion });
  });

  it("opens a library whose sync the other copy set up first", () => {
    libraryAt(latestSchemaVersion);
    expect(openWhileAnotherCopyOpens("exec", "BEGIN IMMEDIATE")).toEqual({ titles: ["Piranesi"], schemaVersion: latestSchemaVersion });
  });

  it("keeps the copy saved before the upgrade when the other copy upgraded first", () => {
    libraryAt(previous);
    openWhileAnotherCopyOpens("prepare", "VACUUM INTO ?");
    const saved = new DatabaseSync(join(directory, `library.before-upgrade.schema-${previous}.sqlite`), { readOnly: true });
    expect(saved.prepare("PRAGMA user_version").get()).toEqual({ user_version: previous });
    saved.close();
    expect(readdirSync(directory).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("waits when the other copy holds a lock as it turns on the write-ahead log", () => {
    libraryAt(latestSchemaVersion);
    const other = new DatabaseSync(path);
    const original = Reflect.get(DatabaseSync.prototype, "exec") as (this: DatabaseSync, sql: string) => void;
    let refusals = 0;
    vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, sql: string) {
      // The other copy keeps its lock until this one waits for it.
      if (sql === "BEGIN EXCLUSIVE") original.call(other, "COMMIT");
      if (sql !== "PRAGMA journal_mode = WAL") return original.call(this, sql);
      if (refusals === 0) original.call(other, "BEGIN IMMEDIATE");
      try {
        original.call(this, sql);
      } catch (error) {
        refusals += 1;
        throw error;
      }
    });
    const library = new LocalLibrary(path);
    library.close();
    other.close();
    expect(refusals).toBe(1);
  });

  it("waits to read a library the app has locked", async () => {
    libraryAt(latestSchemaVersion);
    // The wait blocks this thread, so the lock is held and released on another.
    const locked = new Int32Array(new SharedArrayBuffer(4));
    const app = new Worker(`
      const { DatabaseSync } = require("node:sqlite");
      const { path, locked } = require("node:worker_threads").workerData;
      const database = new DatabaseSync(path);
      database.exec("BEGIN EXCLUSIVE");
      Atomics.store(locked, 0, 1);
      Atomics.notify(locked, 0);
      Atomics.wait(locked, 0, 1, 500);
      database.exec("COMMIT");
      database.close();
    `, { eval: true, workerData: { path, locked } });
    const finished = once(app, "exit");
    try {
      expect(Atomics.wait(locked, 0, 0, 4_000)).not.toBe("timed-out");
      const reader = new LocalLibrary(path, { readOnly: true });
      expect(reader.listBooks().map((book) => book.title)).toEqual(["Piranesi"]);
      reader.close();
    } finally {
      await finished;
    }
  });

  it("refuses a library a newer release upgraded while it waited", () => {
    libraryAt(previous);
    const database = new DatabaseSync(path);
    const exec = database.exec.bind(database);
    vi.spyOn(database, "exec").mockImplementation((sql) => {
      if (sql === "BEGIN IMMEDIATE") exec(`PRAGMA user_version = ${latestSchemaVersion + 1}`);
      exec(sql);
    });
    expect(() => applyMigrations(database)).toThrow(/newer than this Leaflogue build supports/u);
    expect(database.isTransaction).toBe(false);
    database.close();
  });
});
