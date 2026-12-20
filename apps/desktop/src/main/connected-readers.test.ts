import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceIdentity, findConnectedReaders, mountRoots, mountSource, volumeUuid, watchConnectedReaders } from "./connected-readers";

/** No volume UUIDs, so tests never ask the system about the temp folder's disk. */
const identify = deviceIdentity(() => undefined);

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "leaflogue-mounts-")); });
afterEach(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); });

function volume(name: string, parts: readonly string[]): string {
  const path = join(root, name, ...parts);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "x");
  return path;
}

describe("connected readers", () => {
  it("finds a Kobo and a Kindle by their own files and hides their paths behind IDs", () => {
    const kobo = volume("KOBOeReader", [".kobo", "KoboReader.sqlite"]);
    volume("Kindle", ["documents", "My Clippings.txt"]);
    mkdirSync(join(root, "USB stick"));
    const readers = findConnectedReaders([root], identify);
    expect(readers.map(({ kind, label }) => ({ kind, label }))).toEqual([
      { kind: "kindle", label: "Kindle" },
      { kind: "kobo", label: "KOBOeReader" },
    ]);
    expect(readers.find(({ kind }) => kind === "kobo")?.path).toBe(kobo);
    expect(readers.every(({ id }) => /^[0-9a-f]{32}$/u.test(id))).toBe(true);
  });

  it("finds PocketBook, Tolino, and KOReader, and only offers a notes.txt that reads like Tolino's", () => {
    volume("PB740", ["system", "config", "books.db"]);
    const tolino = volume("tolino", ["notes.txt"]);
    writeFileSync(tolino, "The Glass Orchard (Imogen Vale)\nHighlight on page 12: \"Every pane held a season.\"\nAdded on 13.11.2021 | 18:26\n\n-----------------------------------\n");
    volume("USB stick", ["notes.txt"]);
    mkdirSync(join(root, "KOBOeReader", ".adds", "koreader"), { recursive: true });
    const readers = findConnectedReaders([root], identify);
    expect(readers.map(({ kind, label }) => ({ kind, label }))).toEqual([
      { kind: "koreader", label: "KOBOeReader" },
      { kind: "pocketbook", label: "PB740" },
      { kind: "tolino", label: "tolino" },
    ]);
    expect(readers.find(({ kind }) => kind === "koreader")?.path).toBe(join(root, "KOBOeReader"));
  });

  it("looks inside MTP devices' storage areas for a Boox notes folder and a newer Kindle", () => {
    volume("mtp:host=Onyx_Note_Air3_C_A1B2C3D4", ["Internal shared storage", "note", "The Glass Orchard.txt"]);
    mkdirSync(join(root, "mtp:host=Onyx_Note_Air3_C_A1B2C3D4", "Internal shared storage", "Notes"), { recursive: true });
    volume("mtp:host=Amazon_Kindle_Colorsoft", ["Internal Storage", "documents", "My Clippings.txt"]);
    mkdirSync(join(root, "mtp:host=Android_Phone", "Internal shared storage", "note"), { recursive: true });
    const readers = findConnectedReaders([root], identify);
    expect(readers.map(({ kind, label }) => ({ kind, label }))).toEqual([
      { kind: "kindle", label: "Amazon Kindle Colorsoft" },
      { kind: "boox", label: "Onyx Note Air3 C" },
    ]);
    expect(readers.find(({ kind }) => kind === "boox")?.path).toBe(join(root, "mtp:host=Onyx_Note_Air3_C_A1B2C3D4", "Internal shared storage", "note"));
  });

  it("ignores links, directories named like the file, hidden volumes, and missing roots", () => {
    const real = volume("elsewhere", ["KoboReader.sqlite"]);
    mkdirSync(join(root, "Linked", ".kobo"), { recursive: true });
    symlinkSync(real, join(root, "Linked", ".kobo", "KoboReader.sqlite"));
    mkdirSync(join(root, "Odd", ".kobo", "KoboReader.sqlite"), { recursive: true });
    volume(".hidden", [".kobo", "KoboReader.sqlite"]);
    expect(findConnectedReaders([root, join(root, "does-not-exist")], identify)).toEqual([]);
  });

  it("keeps a reader's ID when its drive is renamed, and tells apart two Kobos with the same name", () => {
    volume("KOBOeReader", [".kobo", "KoboReader.sqlite"]);
    writeFileSync(join(root, "KOBOeReader", ".kobo", "version"), "N418100000001,4.1.15,4.38.21908,4.1.15,4.1.15,00000000-0000-0000-0000-000000000387\n");
    const [first] = findConnectedReaders([root], identify);
    expect(first?.device).toBe("kobo:N418100000001");

    renameSync(join(root, "KOBOeReader"), join(root, "KOBOeReader 1"));
    expect(findConnectedReaders([root], identify).map(({ id }) => id)).toEqual([first?.id]);

    volume("KOBOeReader", [".kobo", "KoboReader.sqlite"]);
    writeFileSync(join(root, "KOBOeReader", ".kobo", "version"), "N418100000002,4.1.15\n");
    const both = findConnectedReaders([root], identify);
    expect(new Set(both.map(({ id }) => id)).size).toBe(2);
    expect(both.map(({ device }) => device).sort()).toEqual(["kobo:N418100000001", "kobo:N418100000002"]);
  });

  it("identifies KOReader on a Kobo by the Kobo's serial, and a Boox by its MTP name", () => {
    mkdirSync(join(root, "KOBOeReader", ".adds", "koreader"), { recursive: true });
    volume("KOBOeReader", [".kobo", "version"]);
    writeFileSync(join(root, "KOBOeReader", ".kobo", "version"), "N418100000001,4.1.15\n");
    volume("mtp:host=Onyx_Note_Air3_C_A1B2C3D4", ["Internal shared storage", "note", "The Glass Orchard.txt"]);
    expect(findConnectedReaders([root], identify).map(({ kind, device }) => ({ kind, device }))).toEqual([
      { kind: "koreader", device: "kobo:N418100000001" },
      { kind: "boox", device: "mtp:mtp:host=Onyx_Note_Air3_C_A1B2C3D4" },
    ]);
  });

  it("uses the volume's UUID, asked for once per mount, then the drive's name", () => {
    volume("Kindle", ["documents", "My Clippings.txt"]);
    volume("PB740", ["system", "config", "books.db"]);
    const uuidOf = vi.fn((path: string) => (path.endsWith("Kindle") ? "1a2b-3c4d" : undefined));
    const withUuids = deviceIdentity(uuidOf);
    const readers = findConnectedReaders([root], withUuids);
    expect(readers.map(({ device }) => device)).toEqual(["volume:1a2b-3c4d", "label:PB740"]);
    findConnectedReaders([root], withUuids);
    expect(uuidOf).toHaveBeenCalledTimes(2);

    // Renamed, the Kindle keeps its ID: the UUID, not the name, made it.
    renameSync(join(root, "Kindle"), join(root, "My Kindle"));
    const renamed = findConnectedReaders([root], deviceIdentity(() => "1a2b-3c4d"));
    expect(renamed.find(({ kind }) => kind === "kindle")?.id).toBe(readers[0]?.id);
  });

  it("does not ask about a drive with no reader on it", () => {
    mkdirSync(join(root, "Backup disk"));
    const uuidOf = vi.fn(() => "ABCD");
    expect(findConnectedReaders([root], deviceIdentity(uuidOf))).toEqual([]);
    expect(uuidOf).not.toHaveBeenCalled();
  });

  it("reads which device is mounted where from Linux's mountinfo", () => {
    const mountinfo = [
      "22 1 8:2 / / rw,relatime - ext4 /dev/sda2 rw",
      "95 22 8:17 / /run/media/reader/KOBOe\\040Reader rw,nosuid - vfat /dev/sdb1 rw",
      "96 22 0:50 / /run/user/1000/gvfs rw - fuse.gvfsd-fuse gvfsd-fuse rw",
    ].join("\n");
    expect(mountSource(mountinfo, "/run/media/reader/KOBOe Reader")).toBe("/dev/sdb1");
    expect(mountSource(mountinfo, "/run/user/1000/gvfs")).toBe("gvfsd-fuse");
    expect(mountSource(mountinfo, "/media/elsewhere")).toBeUndefined();
  });

  it("knows where each platform mounts removable drives", () => {
    expect(mountRoots("darwin", "reader")).toEqual(["/Volumes"]);
    expect(mountRoots("linux", "reader")).toEqual(["/run/media/reader", "/media/reader", "/media", "/mnt"]);
    expect(mountRoots("linux", "reader", 1000)).toEqual(["/run/media/reader", "/media/reader", "/media", "/mnt", "/run/user/1000/gvfs"]);
    expect(mountRoots("win32", "reader")).toEqual([]);
  });

  it("finds readers on drives listed another way, naming only drives with a reader on them", () => {
    volume("E", [".kobo", "KoboReader.sqlite"]);
    volume("F", ["documents", "My Clippings.txt"]);
    mkdirSync(join(root, "G", "Photos"), { recursive: true });
    const labelOf = vi.fn((drive: string) => drive.endsWith("E") ? "KOBOeReader" : "Kindle");
    const drives = { volumes: () => ["E", "F", "G"].map((letter) => join(root, letter)), labelOf };
    const found = findConnectedReaders([], identify, drives);
    expect(found.map(({ kind, label }) => [kind, label])).toEqual([["kindle", "Kindle"], ["kobo", "KOBOeReader"]]);
    expect(labelOf).toHaveBeenCalledTimes(2);
    expect(labelOf).not.toHaveBeenCalledWith(join(root, "G"));
    // The mount folders aren't listed when drives are found another way.
    expect(findConnectedReaders([root], identify, { volumes: () => [], labelOf })).toEqual([]);
  });

  it("identifies a Windows drive by its volume serial number", () => {
    const drive = join(root, "E");
    mkdirSync(drive);
    expect(volumeUuid(drive, "win32")).toMatch(/^[0-9A-F]{8,}$/u);
    expect(volumeUuid(join(root, "missing"), "win32")).toBeUndefined();
  });

  it("reports when a reader is plugged in and unplugged", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const watch = watchConnectedReaders({ roots: [root], onChange, intervalMs: 1_000, identify });
    expect(watch.current()).toEqual([]);
    volume("KOBOeReader", [".kobo", "KoboReader.sqlite"]);
    vi.advanceTimersByTime(1_000);
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ kind: "kobo", label: "KOBOeReader" })]);
    vi.advanceTimersByTime(3_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    rmSync(join(root, "KOBOeReader"), { recursive: true });
    vi.advanceTimersByTime(1_000);
    expect(onChange).toHaveBeenLastCalledWith([]);
    watch.stop();
  });

  it("adds readers found another way, reports when what one holds changes, and checks on request", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    let extra = [{ id: "b".repeat(32), kind: "boox" as const, label: "Boox exports", path: "/exports", device: "folder:b", revision: "one" }];
    const watch = watchConnectedReaders({ roots: [root], onChange, extra: () => extra, intervalMs: 1_000, identify });
    expect(watch.current().map(({ label }) => label)).toEqual(["Boox exports"]);
    vi.advanceTimersByTime(1_000);
    expect(onChange).not.toHaveBeenCalled();

    extra = [{ ...extra[0]!, revision: "two" }];
    vi.advanceTimersByTime(1_000);
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ id: "b".repeat(32), revision: "two" })]);

    extra = [];
    watch.refresh();
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(onChange).toHaveBeenCalledTimes(2);
    watch.stop();
  });
});
