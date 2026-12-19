import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomaticImport } from "@leaflogue/contracts";
import { LibraryClient } from "./client";
import { FakeTransport } from "./fake-transport";
import { createReaderImports, importFingerprint } from "./readers";
import { createReaderDrives, memoryDriveStore, type ReaderDrives } from "../import/reader-drives";
import { booxExport, CLIPPINGS, fakeDrive, koreaderSidecar, type FakeDrive } from "../import/reader-drives.test-support";

const LIBRARY = "a0000000-0000-4000-8000-000000000001";
const NEW_HIGHLIGHT = "Harbour of Small Lights (Tomas Reyes)\r\n- Your Highlight on Location 200-201 | Added on Tuesday, January 6, 2026 8:00:00 PM\r\n\r\nA harbour remembers every boat.\r\n==========\r\n";

let transport: FakeTransport;
let kindle: FakeDrive;
let drives: ReaderDrives;
let flow: ReturnType<typeof createReaderImports>;
let sources: { id: string; provider: string; name: string; updatedAt: number }[];

beforeEach(() => {
  vi.useFakeTimers();
  sources = [];
  transport = new FakeTransport()
    .on("importRuntime:listSources", () => sources)
    .on("importRuntime:createSource", (args) => { sources.push({ id: "s-server", provider: String(args.provider), name: String(args.name), updatedAt: 1 }); return { sourceId: "s-server" }; })
    .on("importRuntime:importBooks", () => ({ booksCreated: 1, booksReused: 0 }))
    .on("importRuntime:importAnnotations", (args) => ({ highlightsCreated: (args.annotations as unknown[]).length, notesCreated: 0, annotationsUpdated: 0, conflictsCreated: 0 }));
  kindle = fakeDrive("Kindle", { "documents/My Clippings.txt": CLIPPINGS });
  drives = createReaderDrives({ store: memoryDriveStore(), pick: async () => kindle, intervalMs: 1_000, visible: () => true });
  flow = createReaderImports(new LibraryClient(transport, LIBRARY), { drives, settleMs: 2_000, now: () => 77 });
});
afterEach(() => { flow.stop(); vi.useRealTimers(); });

/** Import from the connected Kindle by hand into a new source, as the review screen does. */
async function importByHand() {
  const reader = (await flow.connectReader!())!;
  const pending = (await flow.chooseReader(reader.id))!;
  expect(pending.provider).toBe("kindle");
  await flow.commit({ token: pending.token, sourceId: pending.newSourceId, newSourceName: "My Kindle" });
  return reader;
}

/** Let the clock run, then wait for any import it started, which reads files and hashes outside fake time. */
async function wait(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flow.idle();
}

const annotationCalls = () => transport.called("importRuntime:importAnnotations").length;

describe("e-reader drives in the web app", () => {
  it("imports from a connected drive by hand, then approves the source the server created", async () => {
    const reader = await importByHand();
    await expect(flow.approveReader!("f".repeat(32))).rejects.toThrow("Import from this reader first");
    expect(await flow.approveReader!(reader.id)).toEqual({ readerId: reader.id, kind: "kindle", label: "Kindle", sourceName: "My Kindle", approvedAt: 77, lastImportedAt: 77 });
    expect((await drives.approval(reader.id))?.sourceId).toBe("s-server");
    expect(await flow.listApprovals!()).toHaveLength(1);
    await flow.removeApproval!(reader.id);
    expect(await flow.listApprovals!()).toEqual([]);
  });

  it("imports new highlights by itself when an approved drive comes back, and skips unchanged ones", async () => {
    const events: AutomaticImport[] = [];
    flow.onAutomaticImport!((event) => events.push(event));
    const reader = await importByHand();
    await flow.approveReader!(reader.id);
    // Connected all along: approving doesn't import the same highlights again.
    await wait(3_000);
    expect(annotationCalls()).toBe(1);

    // Unplugged and plugged back in unchanged: nothing is sent.
    kindle.plugged = false;
    await wait(1_000);
    kindle.plugged = true;
    await wait(4_000);
    expect(annotationCalls()).toBe(1);
    expect(events).toEqual([]);

    // With a new highlight on it, the import happens without asking.
    kindle.plugged = false;
    await wait(1_000);
    kindle.files["documents/My Clippings.txt"] = CLIPPINGS + NEW_HIGHLIGHT;
    kindle.plugged = true;
    await wait(4_000);
    expect(annotationCalls()).toBe(2);
    expect(transport.called("importRuntime:importAnnotations")[1]?.args.sourceId).toBe("s-server");
    expect(events).toEqual([expect.objectContaining({ outcome: "imported", reader: { id: reader.id, kind: "kindle", label: "Kindle" }, sourceName: "My Kindle" })]);
  });

  it("waits for the reader to allow a drive the browser asks about again", async () => {
    const reader = await importByHand();
    await flow.approveReader!(reader.id);
    kindle.plugged = false;
    await wait(1_000);
    kindle.files["documents/My Clippings.txt"] = CLIPPINGS + NEW_HIGHLIGHT;
    kindle.plugged = true;
    kindle.permission = "prompt";
    await wait(4_000);
    expect(await flow.listReaders()).toEqual([{ ...reader, access: "needs-permission" }]);
    await expect(flow.chooseReader(reader.id)).rejects.toThrow("no longer connected");
    expect(annotationCalls()).toBe(1);

    await flow.allowReader!(reader.id);
    await wait(3_000);
    expect(annotationCalls()).toBe(2);
  });

  it("asks for the browser's OK in the bell, once, for an approved drive it can't read yet", async () => {
    const events: AutomaticImport[] = [];
    flow.onAutomaticImport!((event) => events.push(event));
    const reader = await importByHand();
    await flow.approveReader!(reader.id);
    kindle.plugged = false;
    await wait(1_000);
    kindle.plugged = true;
    kindle.permission = "prompt";
    await wait(3_000);
    expect(events).toEqual([{ outcome: "needs-permission", reader: { id: reader.id, kind: "kindle", label: "Kindle" }, finishedAt: 77 }]);
    await wait(3_000);
    expect(events).toHaveLength(1);

    await flow.allowReader!(reader.id);
    await wait(3_000);
    expect(events.map(({ outcome }) => outcome)).toEqual(["needs-permission"]);
  });

  it("says nothing about a drive it can't read that doesn't import automatically, and forgets a drive with its approval", async () => {
    const events: AutomaticImport[] = [];
    flow.onAutomaticImport!((event) => events.push(event));
    const reader = await importByHand();
    kindle.permission = "prompt";
    await wait(3_000);
    expect(events).toEqual([]);

    await flow.approveReader!(reader.id);
    expect(await flow.listRememberedReaders!()).toEqual([{ id: reader.id, kind: "kindle", label: "Kindle" }]);
    await flow.forgetReader!(reader.id);
    expect(await flow.listRememberedReaders!()).toEqual([]);
    expect(await flow.listApprovals!()).toEqual([]);
    expect(await flow.listReaders()).toEqual([]);
    await expect(flow.approveReader!(reader.id)).rejects.toThrow("Import from this reader first");
  });

  it("reads KOReader on a connected drive into an import review", async () => {
    kindle.files["koreader/settings.reader.lua"] = "return {}";
    kindle.files["documents/The Glass Orchard.sdr/metadata.epub.lua"] = koreaderSidecar("Every pane held a season.");
    await flow.connectReader!();
    const koreader = (await flow.listReaders()).find(({ kind }) => kind === "koreader")!;
    const pending = (await flow.chooseReader(koreader.id))!;
    expect(pending.provider).toBe("koreader");
    expect(pending.preview.document.annotations.map(({ text }) => text)).toEqual(["Every pane held a season."]);
    expect(pending.preview.document.books.map(({ title }) => title)).toEqual(["The Glass Orchard"]);
  });

  it("imports a new export from an approved Boox folder by itself, without it being reconnected", async () => {
    const events: AutomaticImport[] = [];
    flow.onAutomaticImport!((event) => events.push(event));
    kindle = fakeDrive("Boox notes", { "The Glass Orchard.txt": booxExport("The Glass Orchard", "Every pane held a season.") });
    const reader = (await flow.connectReader!())!;
    expect(reader.kind).toBe("boox");
    const pending = (await flow.chooseReader(reader.id))!;
    expect(pending.provider).toBe("boox");
    await flow.commit({ token: pending.token, sourceId: pending.newSourceId, newSourceName: "My Boox" });
    await flow.approveReader!(reader.id);
    await wait(4_000);
    expect(annotationCalls()).toBe(1);

    kindle.files["Harbour.txt"] = booxExport("Harbour", "A harbour remembers every boat.");
    await wait(1_000);
    expect(annotationCalls()).toBe(1);
    await wait(3_000);
    expect(annotationCalls()).toBe(2);
    expect(transport.called("importRuntime:importAnnotations")[1]?.args.sourceId).toBe("s-server");
    expect(events).toEqual([expect.objectContaining({ outcome: "imported", reader: { id: reader.id, kind: "boox", label: "Boox notes" }, sourceName: "My Boox" })]);

    // Nothing new: nothing more is sent.
    await wait(5_000);
    expect(annotationCalls()).toBe(2);
  });

  it("fingerprints what would be written", async () => {
    const document = { formatVersion: 1 as const, books: [], annotations: [] };
    expect(await importFingerprint({ provider: "kindle", preview: { document, warnings: [] } })).toMatch(/^[0-9a-f]{64}$/u);
    expect(await importFingerprint({ provider: "kindle", preview: { document, warnings: [] } })).not.toBe(await importFingerprint({ provider: "kobo", preview: { document, warnings: [] } }));
  });
});
