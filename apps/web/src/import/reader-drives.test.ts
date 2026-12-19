import { afterEach, describe, expect, it, vi } from "vitest";
import { createReaderDrives, findReaderFile, memoryDriveStore, type DirectoryHandleLike, type ReaderDrives } from "./reader-drives";
import { CLIPPINGS, fakeDrive } from "./reader-drives.test-support";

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
    await expect(setup(fakeDrive("Backups", {})).drives.connect()).rejects.toThrow("found no Kobo, Kindle, PocketBook or Tolino highlights");
    drives?.stop();
    const closed = setup(async () => { throw new DOMException("closed", "AbortError"); });
    expect(await closed.drives.connect()).toBeUndefined();
    expect(await closed.store.list()).toEqual([]);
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
