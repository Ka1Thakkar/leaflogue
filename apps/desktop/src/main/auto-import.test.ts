import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AutomaticImport, ImportBookMatch, ImportReceipt, PendingImport } from "@leaflogue/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { automaticSelections, createAutoImporter, importFingerprint, ReaderApprovals, type StoredApproval } from "./auto-import";
import type { DetectedReader } from "./connected-readers";

let directory: string;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "leaflogue-auto-import-")); });
afterEach(() => { vi.useRealTimers(); rmSync(directory, { recursive: true, force: true }); });

const KOBO: DetectedReader = { id: "a".repeat(32), kind: "kobo", label: "KOBOeReader", path: "/Volumes/KOBOeReader/.kobo/KoboReader.sqlite", device: "kobo:N418100000001" };
const SOURCE = "918eb58a-f9c1-4e4a-8d93-a773087c2674";
const RECEIPT: ImportReceipt = { booksCreated: 1, booksReused: 0, highlightsCreated: 3, annotationsUpdated: 0, notesCreated: 1, conflictsCreated: 0 };

function pending(overrides: Partial<PendingImport> = {}, text = "Every pane held a season."): PendingImport {
  return {
    token: crypto.randomUUID(),
    fileName: "KoboReader.sqlite",
    provider: "kobo",
    preview: {
      document: {
        books: [{ providerRecordId: "book-1", title: "The Glass Orchard", authors: ["Imogen Vale"] }],
        annotations: [{ providerRecordId: "h-1", bookProviderRecordId: "book-1", text }],
      },
      warnings: [],
    },
    sourceProfiles: [{ id: SOURCE, provider: "kobo", name: "My Kobo", lastImportedAt: 1 }],
    newSourceId: crypto.randomUUID(),
    suggestedSourceName: "My Kobo",
    ...overrides,
  } as PendingImport;
}

function approval(overrides: Partial<StoredApproval> = {}): StoredApproval {
  return { readerId: KOBO.id, kind: "kobo", label: "KOBOeReader", provider: "kobo", sourceId: SOURCE, approvedAt: 1, ...overrides };
}

describe("reader approvals", () => {
  it("keeps approvals, records imports, and forgets removed readers", () => {
    const approvals = new ReaderApprovals(join(directory, "nested", "reader-approvals.json"));
    expect(approvals.list()).toEqual([]);
    approvals.approve(approval());
    approvals.approve(approval({ readerId: "b".repeat(32), kind: "kindle", label: "Kindle", provider: "kindle" }));
    approvals.recordImport(KOBO.id, "KOBOeReader 1", "c".repeat(64), 50);
    expect(approvals.get(KOBO.id)).toEqual(approval({ label: "KOBOeReader 1", fingerprint: "c".repeat(64), lastImportedAt: 50 }));
    // Approving again replaces, never duplicates.
    approvals.approve(approval({ approvedAt: 2 }));
    expect(approvals.list().map(({ readerId }) => readerId)).toEqual(["b".repeat(32), KOBO.id]);
    approvals.remove(KOBO.id);
    expect(approvals.list().map(({ kind }) => kind)).toEqual(["kindle"]);
  });

  it("treats a malformed, oversized or linked file as no approvals", () => {
    const file = join(directory, "reader-approvals.json");
    writeFileSync(file, "{not json");
    expect(new ReaderApprovals(file).list()).toEqual([]);
    writeFileSync(file, JSON.stringify({ approvals: [approval(), { ...approval(), readerId: "../../etc" }, { ...approval(), provider: "letterboxd!" }] }));
    expect(new ReaderApprovals(file).list()).toEqual([approval()]);
    writeFileSync(file, " ".repeat(70 * 1024));
    expect(new ReaderApprovals(file).list()).toEqual([]);

    const real = join(directory, "elsewhere.json");
    writeFileSync(real, JSON.stringify({ approvals: [approval()] }));
    const linked = join(directory, "linked.json");
    symlinkSync(real, linked);
    const approvals = new ReaderApprovals(linked);
    expect(approvals.list()).toEqual([]);
    expect(() => approvals.approve(approval())).toThrow("symbolic link");
  });
});

describe("what an automatic import may decide", () => {
  const match = (overrides: Partial<ImportBookMatch> = {}): ImportBookMatch => ({
    providerRecordId: "book-1",
    candidates: [{ bookId: "book-id-1" as never, title: "The Glass Orchard", authors: ["Imogen Vale"], archived: false }],
    links: [],
    confident: true,
    ...overrides,
  });

  it("keeps a confident single match and books already linked to the source", () => {
    expect(automaticSelections(pending(), SOURCE)).toEqual([]);
    expect(automaticSelections(pending({ bookMatches: [match()] }), SOURCE)).toEqual([{ providerRecordId: "book-1", bookId: "book-id-1" }]);
    expect(automaticSelections(pending({ bookMatches: [match({ confident: false, links: [{ sourceId: SOURCE, bookId: "book-id-1" as never }] })] }), SOURCE)).toEqual([]);
  });

  it("asks a person when a match is not confident, has several candidates, or the source is gone", () => {
    expect(automaticSelections(pending({ bookMatches: [match({ confident: false })] }), SOURCE)).toBeUndefined();
    const two = match();
    expect(automaticSelections(pending({ bookMatches: [{ ...two, candidates: [...two.candidates, { bookId: "book-id-2" as never, title: "The Glass Orchard", authors: [], archived: false }] }] }), SOURCE)).toBeUndefined();
    expect(automaticSelections(pending(), "another-source")).toBeUndefined();
  });

  it("recognises the same highlights, and tells changed ones apart", () => {
    const first = pending();
    expect(importFingerprint("kobo", first.preview.document)).toBe(importFingerprint("kobo", pending().preview.document));
    expect(importFingerprint("kobo", first.preview.document)).not.toBe(importFingerprint("kobo", pending({}, "A new highlight").preview.document));
    expect(importFingerprint("kobo", first.preview.document)).not.toBe(importFingerprint("pocketbook", first.preview.document));
  });
});

describe("automatic import", () => {
  function setup(stored: StoredApproval | null = approval(), read: () => PendingImport = () => pending(), revision?: (reader: DetectedReader) => string | undefined) {
    vi.useFakeTimers();
    let current = stored ?? undefined;
    const events: AutomaticImport[] = [];
    const prepare = vi.fn(async () => read());
    const commit = vi.fn(() => RECEIPT);
    const discard = vi.fn();
    const importer = createAutoImporter({
      approvals: {
        get: (id) => current?.readerId === id ? current : undefined,
        recordImport: (_id, label, fingerprint, at) => { current = current && { ...current, label, fingerprint, lastImportedAt: at }; },
      },
      prepare, commit, discard,
      notify: (event) => events.push(event),
      settleMs: 1_000,
      now: () => 99,
      ...(revision ? { revision } : {}),
    });
    const settle = async () => { await vi.advanceTimersByTimeAsync(1_000); await importer.idle(); };
    return { importer, prepare, commit, discard, events, settle, approval: () => current };
  }

  it("imports an approved reader once it has settled, into its source, and says so", async () => {
    const { importer, prepare, commit, events, settle, approval: stored } = setup();
    importer.readersChanged([KOBO]);
    await vi.advanceTimersByTimeAsync(500);
    expect(prepare).not.toHaveBeenCalled();
    await settle();
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({ sourceId: SOURCE }));
    expect(events).toEqual([{ outcome: "imported", reader: { id: KOBO.id, kind: "kobo", label: "KOBOeReader" }, sourceName: "My Kobo", receipt: RECEIPT, finishedAt: 99 }]);
    expect(stored()?.lastImportedAt).toBe(99);

    // Still connected: nothing more happens.
    importer.readersChanged([KOBO]);
    await settle();
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("skips unchanged highlights when the reader is connected again, and imports changed ones", async () => {
    let text = "Every pane held a season.";
    const { importer, commit, discard, events, settle } = setup(approval(), () => pending({}, text));
    importer.readersChanged([KOBO]);
    await settle();
    importer.readersChanged([]);
    importer.readersChanged([KOBO]);
    await settle();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);

    text = "A new highlight";
    importer.readersChanged([]);
    importer.readersChanged([KOBO]);
    await settle();
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("reads a reader again when it is plugged back in while its import is still running", async () => {
    let text = "Every pane held a season.";
    let finishRead: () => void = () => undefined;
    const { importer, prepare, commit, settle } = setup(approval(), () => pending({}, text));
    const before = pending({}, text);
    prepare.mockImplementationOnce(() => new Promise<PendingImport>((resolve) => { finishRead = () => resolve(before); }));
    importer.readersChanged([KOBO]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(prepare).toHaveBeenCalledTimes(1);

    text = "A new highlight";
    importer.readersChanged([]);
    importer.readersChanged([KOBO]);
    finishRead();
    await settle();
    await settle();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("reads a reader that stays connected again when its files change, once they settle", async () => {
    let text = "Every pane held a season.";
    let revision = "one";
    const { importer, prepare, commit, settle } = setup(approval(), () => pending({}, text), () => revision);
    importer.readersChanged([KOBO]);
    await settle();
    expect(commit).toHaveBeenCalledTimes(1);

    // The same files: nothing more is read.
    importer.readersChanged([KOBO]);
    await settle();
    expect(prepare).toHaveBeenCalledTimes(1);

    // A new export is still being written: each change waits for the files to settle again.
    text = "A new highlight";
    revision = "two";
    importer.readersChanged([KOBO]);
    await vi.advanceTimersByTimeAsync(700);
    revision = "three";
    importer.readersChanged([KOBO]);
    await vi.advanceTimersByTimeAsync(700);
    expect(prepare).toHaveBeenCalledTimes(1);
    await settle();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("asks instead of importing when a person has to choose, and saves nothing", async () => {
    const { importer, commit, discard, events, settle } = setup(approval(), () => pending({
      bookMatches: [{ providerRecordId: "book-1", candidates: [{ bookId: "book-id-1" as never, title: "The Glass Orchard", authors: [], archived: false }], links: [], confident: false }],
    }));
    importer.readersChanged([KOBO]);
    await settle();
    expect(commit).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ outcome: "review", reader: { id: KOBO.id, kind: "kobo", label: "KOBOeReader" }, finishedAt: 99 }]);
  });

  it("asks when the reader now holds another format than it was approved for", async () => {
    const { importer, commit, events, settle } = setup(approval(), () => pending({ provider: "pocketbook", sourceProfiles: [{ id: SOURCE, provider: "pocketbook", name: "Mine", lastImportedAt: 1 }] }));
    importer.readersChanged([KOBO]);
    await settle();
    expect(commit).not.toHaveBeenCalled();
    expect(events.map(({ outcome }) => outcome)).toEqual(["review"]);
  });

  it("reports a failed read or commit without recording it", async () => {
    const { importer, commit, discard, events, settle, approval: stored } = setup();
    commit.mockImplementationOnce(() => { throw new Error("disk full"); });
    importer.readersChanged([KOBO]);
    await settle();
    expect(events.map(({ outcome }) => outcome)).toEqual(["failed"]);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(stored()?.fingerprint).toBeUndefined();
  });

  it("leaves readers that are not approved, or unplugged before settling, alone", async () => {
    const { importer, prepare, settle } = setup(null);
    importer.readersChanged([KOBO]);
    await settle();
    expect(prepare).not.toHaveBeenCalled();

    const approved = setup();
    approved.importer.readersChanged([KOBO]);
    await vi.advanceTimersByTimeAsync(500);
    approved.importer.readersChanged([]);
    await approved.settle();
    expect(approved.prepare).not.toHaveBeenCalled();
  });

  it("stops waiting readers when stopped", async () => {
    const { importer, prepare, settle } = setup();
    importer.readersChanged([KOBO]);
    importer.stop();
    await settle();
    importer.readersChanged([KOBO]);
    await settle();
    expect(prepare).not.toHaveBeenCalled();
  });
});
