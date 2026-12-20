import { afterEach, describe, expect, it, vi } from "vitest";
import { BOOX_WALK, collectBooxExports, collectKOReaderFiles, createReaderDrives, findReaderFile, KOREADER_WALK, memoryDriveStore, type DirectoryHandleLike, type ReaderDrives } from "./reader-drives";
import { booxExport, CLIPPINGS, fakeDrive, koreaderSidecar } from "./reader-drives.test-support";

let drives: ReaderDrives | undefined;
afterEach(() => { drives?.stop(); drives = undefined; vi.useRealTimers(); });

function setup(picked: DirectoryHandleLike | (() => Promise<DirectoryHandleLike>)) {
  const store = memoryDriveStore();
  drives = createReaderDrives({ store, pick: typeof picked === "function" ? picked : async () => picked, intervalMs: 1_000, visible: () => true });
  return { drives, store };
}

describe("reader drives in the browser", () => {
  it("finds each reader's highlights file, and nothing on other drives", async () => {
    expect((await findReaderFile(fakeDrive("Kindle", { "documents/My Clippings.txt": CLIPPINGS })))?.kind).toBe("kindle");
    expect((await findReaderFile(fakeDrive("KOBOeReader", { ".kobo/KoboReader.sqlite": "x" })))?.kind).toBe("kobo");
    expect(await findReaderFile(fakeDrive("Backups", { "photos/one.jpg": "x" }))).toBeUndefined();
    // A Kobo's newest highlights may still be in the database's log.
    const kobo = await findReaderFile(fakeDrive("KOBOeReader", { ".kobo/KoboReader.sqlite": "x", ".kobo/KoboReader.sqlite-wal": "log" }));
    expect([kobo?.file.name, await kobo?.log?.text()]).toEqual(["KoboReader.sqlite", "log"]);
    expect((await findReaderFile(fakeDrive("KOBOeReader", { ".kobo/KoboReader.sqlite": "x" })))?.log).toBeUndefined();
  });

  it("connects a drive once, lists it while it can be read, and reads its file", async () => {
    const kindle = fakeDrive("Kindle", { "documents/My Clippings.txt": CLIPPINGS });
    const { drives } = setup(kindle);
    const reader = await drives.connect();
    expect(reader).toMatchObject({ kind: "kindle", label: "Kindle" });
    expect(reader!.id).toMatch(/^[0-9a-f]{32}$/u);
    expect(drives.list()).toEqual([reader]);
    expect(await Promise.all((await drives.read(reader!.id)).map((file) => file.text()))).toEqual([CLIPPINGS]);
    // Choosing the same drive again keeps one entry with the same ID.
    expect((await drives.connect())?.id).toBe(reader!.id);
  });

  it("follows the drive being unplugged, plugged back in, and needing permission again", async () => {
    vi.useFakeTimers();
    const kindle = fakeDrive("Kindle", { "documents/My Clippings.txt": CLIPPINGS });
    const { drives } = setup(kindle);
    const reader = (await drives.connect())!;
    const changes = vi.fn();
    drives.onChange(changes);

    kindle.plugged = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes).toHaveBeenLastCalledWith([]);
    await expect(drives.read(reader.id)).rejects.toThrow("no longer connected");

    kindle.plugged = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes).toHaveBeenLastCalledWith([reader]);

    kindle.permission = "prompt";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes).toHaveBeenLastCalledWith([{ ...reader, access: "needs-permission" }]);
    await drives.allow(reader.id);
    expect(drives.list()).toEqual([reader]);
  });

  it("refuses a drive with no reader on it, and does nothing when the picker is closed", async () => {
    await expect(setup(fakeDrive("Backups", {})).drives.connect()).rejects.toThrow("found no Kobo, Kindle, PocketBook, Tolino, KOReader or Boox highlights");
    drives?.stop();
    const closed = setup(async () => { throw new DOMException("closed", "AbortError"); });
    expect(await closed.drives.connect()).toBeUndefined();
    expect(await closed.store.list()).toEqual([]);
  });

  it("lists KOReader on a drive beside the reader itself, and reads each book's sidecar with its path", async () => {
    const kobo = fakeDrive("KOBOeReader", {
      ".kobo/KoboReader.sqlite": "x",
      ".adds/koreader/settings.reader.lua": "return {}",
      "Books/The Glass Orchard.sdr/metadata.epub.lua": koreaderSidecar("Every pane held a season."),
      "Books/The Glass Orchard.epub": "book",
      ".adds/koreader/docsettings/mnt/onboard/Harbour.sdr/metadata.epub.lua": koreaderSidecar("A harbour remembers every boat."),
      "Books/Notes.sdr/readme.txt": "not a sidecar",
      ".hidden/Elsewhere.sdr/metadata.epub.lua": koreaderSidecar("Never read."),
    });
    const { drives } = setup(kobo);
    expect((await drives.connect())?.kind).toBe("kobo");
    expect(drives.list().map(({ kind, label }) => [kind, label])).toEqual([["kobo", "KOBOeReader"], ["koreader", "KOBOeReader"]]);
    const koreader = drives.list().find(({ kind }) => kind === "koreader")!;
    const files = await drives.read(koreader.id);
    expect(files.map((file) => file.webkitRelativePath)).toEqual([
      ".adds/koreader/docsettings/mnt/onboard/Harbour.sdr/metadata.epub.lua",
      "Books/The Glass Orchard.sdr/metadata.epub.lua",
    ]);

    // Connecting the same drive again adds nothing.
    await drives.connect();
    expect(drives.list()).toHaveLength(2);
  });

  it("stops walking a drive with more files than it reads at once", async () => {
    const files = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`Books/${index}.sdr/metadata.epub.lua`, koreaderSidecar("x")]));
    await expect(collectKOReaderFiles(fakeDrive("Kindle", files), { ...KOREADER_WALK, entries: 20 })).rejects.toThrow("too many files");
    await expect(collectKOReaderFiles(fakeDrive("Kindle", files), { ...KOREADER_WALK, sidecars: 10 })).rejects.toThrow("too many KOReader books");
  });

  it("connects a folder of Boox exports, or a Boox's notes folder, and reads only the exports", async () => {
    const exports = fakeDrive("Boox notes", {
      "The Glass Orchard.txt": booxExport("The Glass Orchard", "Every pane held a season."),
      "shopping list.txt": "eggs",
      ".Harbour.txt": booxExport("Harbour", "Hidden."),
      "older/Harbour.txt": booxExport("Harbour", "In a subfolder."),
    });
    const { drives } = setup(exports);
    const reader = (await drives.connect())!;
    expect(reader).toMatchObject({ kind: "boox", label: "Boox notes" });
    expect(drives.list()).toEqual([reader]);
    expect((await drives.read(reader.id)).map((file) => file.name)).toEqual(["The Glass Orchard.txt"]);
    drives.stop();

    const boox = fakeDrive("NoteAir", { "note/Harbour.txt": booxExport("Harbour", "A harbour remembers every boat."), "Books/Harbour.epub": "book" });
    const device = setup(boox).drives;
    const shelf = (await device.connect())!;
    expect(shelf.kind).toBe("boox");
    expect((await device.read(shelf.id)).map((file) => file.name)).toEqual(["Harbour.txt"]);
  });

  it("notices a new or changed Boox export while the folder stays connected", async () => {
    vi.useFakeTimers();
    const folder = fakeDrive("Boox notes", { "The Glass Orchard.txt": booxExport("The Glass Orchard", "Every pane held a season.") });
    const { drives } = setup(folder);
    const reader = (await drives.connect())!;
    const before = drives.revision(reader.id);
    expect(before).toBeDefined();
    const changes = vi.fn();
    drives.onChange(changes);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes).not.toHaveBeenCalled();

    folder.files["Harbour.txt"] = booxExport("Harbour", "A harbour remembers every boat.");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes).toHaveBeenLastCalledWith([reader]);
    expect(drives.revision(reader.id)).not.toBe(before);
    expect(await drives.read(reader.id)).toHaveLength(2);

    // Every export gone: still connected, but nothing to import.
    folder.files = { "shopping list.txt": "eggs" };
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(drives.read(reader.id)).rejects.toThrow("no Boox exports yet");

    // Unplugged, or the folder is gone: not connected, and no revision.
    folder.plugged = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(drives.list()).toEqual([]);
    expect(drives.revision(reader.id)).toBeUndefined();
  });

  it("stops reading a folder with more Boox exports than it reads at once", async () => {
    const files = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`${index}.txt`, booxExport(`Book ${index}`, "x")]));
    await expect(collectBooxExports(fakeDrive("Boox notes", files), { ...BOOX_WALK, files: 10 })).rejects.toThrow("too many text files");
    await expect(collectBooxExports(fakeDrive("Boox notes", files), { ...BOOX_WALK, totalBytes: 500 })).rejects.toThrow("larger than Leaflogue reads");
    expect(await collectBooxExports(fakeDrive("Boox notes", files), { ...BOOX_WALK, fileBytes: 10 })).toEqual([]);
  });

  it("keeps an approval with the drive, records imports, and removes it", async () => {
    const { drives } = setup(fakeDrive("Kindle", { "documents/My Clippings.txt": CLIPPINGS }));
    const { id } = (await drives.connect())!;
    expect(await drives.approval(id)).toBeUndefined();
    await drives.approve(id, { provider: "kindle", sourceId: "s-kindle", approvedAt: 5 });
    await drives.recordImport(id, "Kindle", "f".repeat(64), 9);
    expect(await drives.approval(id)).toEqual({ provider: "kindle", sourceId: "s-kindle", approvedAt: 5, fingerprint: "f".repeat(64), lastImportedAt: 9, kind: "kindle", label: "Kindle" });
    expect((await drives.approvals()).map((drive) => drive.id)).toEqual([id]);
    await drives.removeApproval(id);
    expect(await drives.approvals()).toEqual([]);
    expect(drives.list().map((reader) => reader.id)).toEqual([id]);
  });

  it("forgets a drive that doesn't import automatically to make room, and never an approved one", async () => {
    let next = fakeDrive("Kindle 0", { "documents/My Clippings.txt": CLIPPINGS });
    const { drives, store } = setup(async () => next);
    const ids: string[] = [];
    for (let index = 0; index < 16; index += 1) {
      next = fakeDrive(`Kindle ${index}`, { "documents/My Clippings.txt": CLIPPINGS });
      ids.push((await drives.connect())!.id);
    }
    for (const id of ids.slice(1)) await drives.approve(id, { provider: "kindle", sourceId: "s-kindle", approvedAt: 1 });

    next = fakeDrive("Kindle 16", { "documents/My Clippings.txt": CLIPPINGS });
    await drives.connect();
    const kept = (await store.list()).map(({ label }) => label);
    expect(kept).toHaveLength(16);
    expect(kept).not.toContain("Kindle 0");

    next = fakeDrive("Kindle 17", { "documents/My Clippings.txt": CLIPPINGS });
    await drives.approve((await store.list()).find(({ label }) => label === "Kindle 16")!.id, { provider: "kindle", sourceId: "s-kindle", approvedAt: 1 });
    await expect(drives.connect()).rejects.toThrow("Stop one in Settings → Automatic import first");
  });
});
