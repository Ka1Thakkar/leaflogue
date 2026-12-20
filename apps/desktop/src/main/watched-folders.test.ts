import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BOOX_LIMITS } from "./reader-folders";
import { booxFolderRevision, MAX_WATCHED_FOLDERS, WatchedFolders, watchedReaders } from "./watched-folders";

let directory: string;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "leaflogue-watched-")); });
afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

function folder(name: string, files: Record<string, string> = {}): string {
  const path = join(directory, name);
  mkdirSync(path, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(path, file), text);
  return path;
}

describe("watched folders", () => {
  it("remembers a folder once, by its real path, and forgets it", () => {
    const folders = new WatchedFolders(join(directory, "settings", "watched-folders.json"));
    expect(folders.list()).toEqual([]);
    const exports = folder("Boox exports");
    const added = folders.add(exports, 5);
    expect(added).toMatchObject({ label: "Boox exports", addedAt: 5 });
    expect(added.id).toMatch(/^[0-9a-f]{32}$/u);
    // The same folder, also through a link to it, keeps one entry and its ID.
    const link = join(directory, "link");
    symlinkSync(exports, link);
    expect(folders.add(link).id).toBe(added.id);
    expect(folders.list()).toHaveLength(1);
    folders.remove(added.id);
    expect(folders.list()).toEqual([]);
  });

  it("watches at most a handful of folders, and refuses a file", () => {
    const folders = new WatchedFolders(join(directory, "watched-folders.json"));
    for (let index = 0; index < MAX_WATCHED_FOLDERS; index += 1) folders.add(folder(`exports ${index}`));
    expect(() => folders.add(folder("one more"))).toThrow("Forget one in Settings");
    writeFileSync(join(directory, "a file"), "x");
    expect(() => new WatchedFolders(join(directory, "other.json")).add(join(directory, "a file"))).toThrow("Choose a folder");
  });

  it("treats a malformed, oversized or linked file as no folders", () => {
    const file = join(directory, "watched-folders.json");
    const good = { id: "a".repeat(32), path: folder("exports"), label: "exports", addedAt: 1 };
    writeFileSync(file, "{not json");
    expect(new WatchedFolders(file).list()).toEqual([]);
    writeFileSync(file, JSON.stringify({ folders: [good, { ...good, id: "../x" }, { ...good, path: "relative/path" }] }));
    expect(new WatchedFolders(file).list()).toEqual([good]);
    writeFileSync(file, " ".repeat(70 * 1024));
    expect(new WatchedFolders(file).list()).toEqual([]);

    const real = join(directory, "elsewhere.json");
    writeFileSync(real, JSON.stringify({ folders: [good] }));
    const linked = join(directory, "linked.json");
    symlinkSync(real, linked);
    const folders = new WatchedFolders(linked);
    expect(folders.list()).toEqual([]);
    expect(() => folders.add(folder("more"))).toThrow("symbolic link");
  });

  it("changes a folder's revision when an export is added or changed, and nothing else", () => {
    const exports = folder("exports", { "Harbour.txt": "Reading Notes | <<Harbour>>" });
    const first = booxFolderRevision(exports);
    expect(first).toContain("Harbour.txt");
    // Subfolders, hidden files and other files aren't imported, so they don't count.
    folder("exports/older", { "Old.txt": "x" });
    writeFileSync(join(exports, ".hidden.txt"), "x");
    writeFileSync(join(exports, "cover.jpg"), "x");
    expect(booxFolderRevision(exports)).toBe(first);

    writeFileSync(join(exports, "Orchard.txt"), "Reading Notes | <<Orchard>>");
    const second = booxFolderRevision(exports);
    expect(second).not.toBe(first);
    utimesSync(join(exports, "Orchard.txt"), new Date(2_000_000_000_000), new Date(2_000_000_000_000));
    expect(booxFolderRevision(exports)).not.toBe(second);

    expect(booxFolderRevision(join(directory, "missing"))).toBeUndefined();
    expect(booxFolderRevision(exports, { ...BOOX_LIMITS, files: 1 })).toMatch(/^too-many/u);
  });

  it("shows each folder that can be read as a connected Boox", () => {
    const readable = { id: "a".repeat(32), path: folder("exports", { "Harbour.txt": "x" }), label: "exports", addedAt: 1 };
    const gone = { id: "c".repeat(32), path: join(directory, "unplugged"), label: "unplugged", addedAt: 1 };
    expect(watchedReaders([readable, gone])).toEqual([
      { id: readable.id, kind: "boox", label: "exports", path: readable.path, device: `folder:${readable.id}`, revision: expect.stringContaining("Harbour.txt") },
    ]);
  });
});
