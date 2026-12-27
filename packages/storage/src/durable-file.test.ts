import fs, { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recoverInterruptedFileReplacement, replaceFileWithRollback } from "./file-replacement";
import { deviceIdentityForLibrary } from "./sync-state";

const original = { fsyncSync: fs.fsyncSync, linkSync: fs.linkSync, renameSync: fs.renameSync, rmSync: fs.rmSync, writeSync: fs.writeSync };

function replaceFs<Name extends keyof typeof original>(name: Name, replacement: (typeof original)[Name]): void {
  Object.assign(fs, { [name]: replacement });
  syncBuiltinESMExports();
}

function restoreFs(): void {
  Object.assign(fs, original);
  syncBuiltinESMExports();
}

/** Small files that stop the library opening if they are left empty. */
describe("files that must survive a power cut or a full disk", () => {
  let folder: string;
  let synced: number[];

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "leaflogue-durable-"));
    synced = [];
    // `writeFileSync` calls this for `flush`, so it sees what Node really syncs.
    replaceFs("fsyncSync", (descriptor) => {
      synced.push(fs.fstatSync(descriptor).ino);
      original.fsyncSync(descriptor);
    });
  });

  afterEach(() => {
    restoreFs();
    rmSync(folder, { recursive: true, force: true });
  });

  /** The file's contents first, then its name in the folder; Windows has no folder sync. */
  const contentsThenName = (path: string) =>
    [statSync(path).ino, ...(process.platform === "win32" ? [] : [statSync(folder).ino])];

  it("syncs a new device identity and its name", () => {
    const library = join(folder, "library.sqlite");
    const deviceId = deviceIdentityForLibrary(library);
    expect(readFileSync(`${library}.device-id`, "utf8")).toBe(`${deviceId}\n`);
    expect(synced).toEqual(contentsThenName(`${library}.device-id`));
    expect(deviceIdentityForLibrary(library)).toBe(deviceId);
  });

  it("leaves nothing behind when the disk is full, so the next start works", () => {
    const library = join(folder, "library.sqlite");
    replaceFs("writeSync", () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); });
    expect(() => deviceIdentityForLibrary(library)).toThrow("no space left on device");
    restoreFs();
    expect(readdirSync(folder)).toEqual([]);
    expect(deviceIdentityForLibrary(library)).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("keeps the identity another copy of the app created first", () => {
    const library = join(folder, "library.sqlite");
    const first = "ffffffff-0000-4000-8000-000000000000";
    const link = fs.linkSync;
    replaceFs("linkSync", (from, to) => {
      writeFileSync(to, `${first}\n`);
      link(from, to);
    });
    expect(deviceIdentityForLibrary(library)).toBe(first);
    expect(readdirSync(folder)).toEqual(["library.sqlite.device-id"]);
  });

  it.skipIf(process.platform === "win32")("refuses a broken link in the identity's place", () => {
    const library = join(folder, "library.sqlite");
    symlinkSync(join(folder, "missing"), `${library}.device-id`);
    expect(() => deviceIdentityForLibrary(library)).toThrow("EEXIST");
    expect(readdirSync(folder)).toEqual(["library.sqlite.device-id"]);
  });

  it("works on a disk without hard links", () => {
    const library = join(folder, "library.sqlite");
    replaceFs("linkSync", () => { throw Object.assign(new Error("operation not supported"), { code: "ENOTSUP" }); });
    const deviceId = deviceIdentityForLibrary(library);
    expect(deviceIdentityForLibrary(library)).toBe(deviceId);
    expect(readdirSync(folder)).toEqual(["library.sqlite.device-id"]);
  });

  it("syncs the replacement, then the journal and its name, before moving the library", () => {
    const targetPath = join(folder, "library.sqlite");
    const journalPath = join(folder, "library.sqlite.journal.json");
    writeFileSync(targetPath, "old");
    writeFileSync(join(folder, "staged"), "new");
    const replacement = statSync(join(folder, "staged")).ino;
    const moved: string[] = [];
    replaceFs("renameSync", (from, to) => {
      if (moved.length === 0) {
        expect(JSON.parse(readFileSync(journalPath, "utf8"))).toEqual({ version: 1, hadOriginal: true });
        expect(synced).toEqual([replacement, ...contentsThenName(journalPath)]);
      }
      moved.push(String(from));
      original.renameSync(from, to);
    });
    replaceFileWithRollback({
      targetPath,
      stagedPath: join(folder, "staged"),
      recoveryPath: join(folder, "recovery"),
      journalPath,
      activate: () => undefined,
    });
    expect(moved).toEqual([targetPath, join(folder, "staged")]);
    expect(readFileSync(targetPath, "utf8")).toBe("new");
  });

  it("keeps the library in its recovery copy until a failed replacement can be removed", () => {
    const paths = {
      targetPath: join(folder, "library.sqlite"),
      stagedPath: join(folder, "staged"),
      recoveryPath: join(folder, "recovery"),
      journalPath: join(folder, "journal.json"),
    };
    writeFileSync(paths.targetPath, "old");
    writeFileSync(paths.stagedPath, "new");
    replaceFs("rmSync", (path, options) => {
      if (path === `${paths.targetPath}-wal`) throw new Error("log is in use");
      original.rmSync(path, options);
    });
    expect(() => replaceFileWithRollback({ ...paths, activate: () => { throw new Error("cannot open"); } })).toThrow(AggregateError);
    expect(readFileSync(paths.recoveryPath, "utf8")).toBe("old");
    restoreFs();
    recoverInterruptedFileReplacement(paths);
    expect(readFileSync(paths.targetPath, "utf8")).toBe("old");
    expect(readdirSync(folder)).toEqual(["library.sqlite"]);
  });

  it("puts the library back when the replacement cannot be moved into place", () => {
    const targetPath = join(folder, "library.sqlite");
    const stagedPath = join(folder, "staged");
    writeFileSync(targetPath, "old");
    writeFileSync(stagedPath, "new");
    replaceFs("renameSync", (from, to) => {
      if (from === stagedPath) throw new Error("cannot move");
      original.renameSync(from, to);
    });
    expect(() => replaceFileWithRollback({
      targetPath,
      stagedPath,
      recoveryPath: join(folder, "recovery"),
      journalPath: join(folder, "journal.json"),
      activate: () => undefined,
    })).toThrow("cannot move");
    expect(readFileSync(targetPath, "utf8")).toBe("old");
    expect(readdirSync(folder).sort()).toEqual(["library.sqlite", "staged"]);
  });
});
