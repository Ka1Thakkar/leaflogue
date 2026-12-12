import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { sheetsProvider, type SheetsConfig } from "@leaflogue/remote";
import { createDesktopSyncService } from "./desktop-sync-service";

const spreadsheetId = "s".repeat(40);
const deploymentId = "d".repeat(60);
const config: SheetsConfig = {
  provider: "sheets", source: "config", sheetsUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}#${deploymentId}`,
  accessToken: async () => "test-only",
};

type Properties = { title: string; sheetId: number; gridProperties: { rowCount: number } };
type Request = {
  addSheet?: { properties: Properties };
  deleteSheet?: { sheetId: number };
  appendDimension?: { sheetId: number; dimension: string; length: number };
  updateCells?: { start?: { sheetId: number; rowIndex: number }; range?: { sheetId: number; startRowIndex: number }; rows?: { values: { userEnteredValue: { stringValue: string } }[] }[] };
};

// Execute the deployable script itself. Only Google's services are simulated.
function spreadsheet() {
  const state = { busy: false, loseResponse: false, failWrite: false, commits: 0, scriptId: "private-script" };
  const sheets: Properties[] = [{ title: "Sheet1", sheetId: 0, gridProperties: { rowCount: 100 } }];
  const data = new Map<string, string[][]>();
  let locked = false;
  const api = {
    get: () => ({ sheets: sheets.map(properties => ({ properties })) }),
    Values: { get: (_: string, range: string) => {
      const [name, area] = range.split("!");
      const rows = data.get(name!.slice(1, -1)) ?? [];
      if (!area) return { values: rows };
      const [from, to] = area.split(":");
      const start = Number(from!.replace(/\D/g, "")) || 1;
      const end = Number(to!.replace(/\D/g, "")) || rows.length;
      const width = to!.startsWith("A") ? 1 : to!.startsWith("B") ? 2 : undefined;
      return { values: rows.slice(start - 1, end).map(row => row.slice(0, width)) };
    } },
    batchUpdate({ requests }: { requests: Request[] }) {
      expect(locked).toBe(true);
      if (state.failWrite) throw new Error("failed before commit");
      for (const { addSheet, deleteSheet, updateCells, appendDimension } of requests) {
        if (addSheet) sheets.push(addSheet.properties);
        if (deleteSheet) sheets.splice(sheets.findIndex(s => s.sheetId === deleteSheet.sheetId), 1);
        if (appendDimension?.dimension === "ROWS") sheets.find(s => s.sheetId === appendDimension.sheetId)!.gridProperties.rowCount += appendDimension.length;
        if (updateCells) {
          const sheet = sheets.find(s => s.sheetId === (updateCells.start ?? updateCells.range)!.sheetId)!;
          const rows = data.get(sheet.title) ?? [];
          if (updateCells.range) rows.splice(updateCells.range.startRowIndex);
          for (const [i, row] of (updateCells.rows ?? []).entries()) {
            const offset = updateCells.start!.rowIndex + i;
            expect(offset).toBeLessThan(sheet.gridProperties.rowCount);
            rows[offset] = row.values.map(cell => cell.userEnteredValue.stringValue);
          }
          while (rows.length && rows.at(-1)!.every(value => !value)) rows.pop();
          data.set(sheet.title, rows);
        }
      }
      state.commits++;
      if (state.loseResponse) throw new Error("lost after commit");
    },
  };
  const code = readFileSync(new URL("../../../../deploy/google-sheets/Code.gs", import.meta.url), "utf8");
  const run = runInNewContext(code + "\nleaflogue", {
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => spreadsheetId }) },
    ScriptApp: { getScriptId: () => state.scriptId },
    LockService: { getScriptLock: () => ({
      tryLock: () => !state.busy && !locked && (locked = true),
      releaseLock: () => { locked = false; },
    }) },
    Utilities: { getUuid: randomUUID, DigestAlgorithm: {}, Charset: {},
      computeDigest: (_: unknown, text: string) => createHash("sha256").update(text).digest(),
      base64EncodeWebSafe: (bytes: Buffer) => bytes.toString("base64url") },
    Sheets: { Spreadsheets: api },
  }) as (request: unknown) => unknown;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe(`https://script.googleapis.com/v1/scripts/${deploymentId}:run`);
    expect(init.redirect).toBe("error");
    expect(init.body).not.toContain("test-only");
    const { parameters } = JSON.parse(String(init.body)) as { parameters: unknown[] };
    return Response.json({ response: { result: run(parameters[0]) } });
  });
  return { state, data, sheets, run };
}
afterEach(() => vi.unstubAllGlobals());

function service(library: LocalLibrary) {
  return createDesktopSyncService({ getLibrary: () => library, readConfig: () => config });
}

it("reconciles three devices and coalesces simultaneous window requests", async () => {
  const { data } = spreadsheet();
  expect(await sheetsProvider.initialize(config)).toMatchObject({ initialized: true });
  using a = new LocalLibrary(":memory:");
  using b = new LocalLibrary(":memory:");
  using c = new LocalLibrary(":memory:");
  const devices = [a, b, c].map(service);
  const book = a.createBook({ title: "=1+2" });
  const passage = a.createHighlight({ bookId: book.id, text: "hello" });
  const first = devices[0]!.run();
  expect(devices[0]!.run()).toBe(first);
  expect(devices[0]!.run()).toBe(first);
  expect(await first).toMatchObject({ status: "complete" });
  expect(data.get("Books")![1]![2]).toBe("=1+2");
  const round = async () => {
    const results = await Promise.all(devices.map(d => d.run()));
    for (const result of results) expect(result).toMatchObject({ status: "complete" });
  };
  await round();
  for (const [i, db] of [a, b, c].entries()) {
    db.updateHighlight({ id: passage.id, bookId: book.id, text: `Device ${i}`, expectedRevision: 1 });
  }
  await round();
  await round();
  const texts = [a, b, c].map(db => db.listHighlights({ bookId: book.id }).entries[0]!.text);
  for (const db of [a, b, c]) expect(db.listSyncConflicts().total).toBeGreaterThan(0);
  expect(new Set(texts).size).toBe(1);
  expect(data.get("Quotes")![1]![2]).toBe(texts[0]);
  for (const db of [a, b]) {
    const archived = db.setBookArchived({ id: book.id, archived: true, expectedRevision: db.getBook(book.id)!.revision });
    db.deleteBook({ id: book.id, expectedRevision: archived.revision });
  }
  await round();
  await round();
  using fresh = new LocalLibrary(":memory:");
  expect((await service(fresh).run()).status).toBe("complete");
  for (const db of [a, b, c, fresh]) expect(db.getBook(book.id)).toBeUndefined();
  expect(data.get("Books")).toHaveLength(1);
  expect(data.get("Quotes")).toHaveLength(1);
});

it("retains pending operations on failure and replays receipts after a lost response", async () => {
  const { state, data, sheets } = spreadsheet();
  await sheetsProvider.initialize(config);
  using a = new LocalLibrary(":memory:");
  using b = new LocalLibrary(":memory:");
  const client = service(a);
  const book = a.createBook({ title: "A" });
  const text = "=SUM(A1:A2)" + "🌱\u2028".repeat(8000) + "end";
  a.createHighlight({ bookId: book.id, text });
  state.failWrite = true;
  expect((await client.run()).status).toBe("failed");
  expect(state.commits).toBe(1);
  state.failWrite = false;
  state.loseResponse = true;
  expect((await client.run()).status).toBe("failed");
  expect(a.countPendingSyncChanges()).toBeGreaterThan(0);
  state.loseResponse = false;
  expect((await client.run()).status).toBe("complete");
  expect(state.commits).toBe(2);
  expect(a.countPendingSyncChanges()).toBe(0);
  data.get("Quotes")!.reverse();
  expect((await service(b).run()).status).toBe("complete");
  expect(b.listHighlights({ bookId: book.id }).entries[0]!.text).toBe(text);
  state.busy = true;
  expect((await sheetsProvider.check(config, {})).problem).toMatch(/busy/);
  state.busy = false;
  state.scriptId = "other-script";
  expect((await sheetsProvider.check(config, {})).problem).toMatch(/pairing/);
  state.scriptId = "private-script";
  data.get("_Leaflogue")![1]![0] += "corrupted";
  expect((await sheetsProvider.check(config, {})).problem).toMatch(/history/);
  sheets.shift();
  expect((await sheetsProvider.initialize(config)).problem).toMatch(/history/);
  expect(state.commits).toBe(2);
});

it("replays all nine sync entity types and resumes a fresh replica after a failed pull", async () => {
  const { data } = spreadsheet();
  await sheetsProvider.initialize(config);
  using source = new LocalLibrary(":memory:");
  using replica = new LocalLibrary(":memory:");
  const story = source.createBook({ title: "Story" });
  const film = source.createWork({ medium: "film", title: "Film" });
  source.createWorkLink({ kind: "adaptation", fromWorkId: film.id, toWorkId: story.id });
  source.createTag({ name: "Tag" });
  source.createCollection({ name: "Shelf" });
  const thread = source.createThread({ name: "Thread" });
  const quote = source.createHighlight({ bookId: story.id, text: "A line" });
  source.setHighlightThreadMembership({ bookId: story.id, highlightId: quote.id,
    threadIds: [thread.id], expectedHighlightRevision: quote.revision });
  source.createNote({ bookId: story.id, markdown: "My reflection" });
  source.setDailyMedia(["book"], 0);
  const daily = source.ensureDailyHighlight({ timezone: "UTC" });
  expect(daily).toBeDefined();
  expect(await service(source).run()).toMatchObject({ status: "complete" });
  const api = globalThis.fetch;
  let interrupt = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (interrupt && String(init.body).includes('"action":"pull"')) {
      interrupt = false;
      return new Response(null, { status: 429 });
    }
    return api(url, init);
  });
  const sync = service(replica);
  expect(await sync.run()).toMatchObject({ status: "failed", problem: { message: expect.stringMatching(/rate limited/) } });
  expect(replica.getSyncState().remoteCursor?.afterSequence).toBe(0);
  expect(await sync.run()).toMatchObject({ status: "complete" });
  expect(replica.listCollections()[0]?.name).toBe("Shelf");
  expect(replica.listThreads()[0]?.passageCount).toBe(1);
  expect(replica.listTags()[0]?.name).toBe("Tag");
  expect(replica.getDailyMedia().media).toEqual(["book"]);
  expect(replica.getDailyHighlight("UTC")?.selection.id).toBe(daily?.selection.id);
  expect(replica.listWorkLinks(film.id).items).toMatchObject([{ kind: "adaptation", fromWorkId: film.id, toWorkId: story.id }]);
  expect(data.get("Reflections")![1]![2]).toBe("My reflection");
  expect(replica.listReflections({}).entries[0]?.markdown).toBe("My reflection");
});

it("atomically upgrades v1, preserves checkpoints and receipts, and appends past the old limit", () => {
  const { data, run, state } = spreadsheet();
  const call = (action: string, fields = {}) => run({ action, version: 1, spreadsheetId, ...fields }) as Record<string, unknown>;
  const { root } = call("initialize");
  const owner = data.get("_Leaflogue")![0]![3]!;
  const deviceId = randomUUID();
  const batch = Array.from({ length: 1100 }, (_, i) => {
    const entityId = randomUUID();
    return { entityId, ids: [deviceId + ":" + (i + 1)], change: {
      entityType: "book", operation: "upsert", deviceId, deviceRevision: 1,
      book: { id: entityId, title: "Title " + i, description: "x".repeat(i < 1000 ? 300 : 4000) },
    } };
  });
  const original = batch.slice(0, 1000).map(item => ({ ...item, checkpoint: randomUUID(), changedAt: 1 }));
  const text = JSON.stringify(original);
  expect(text.length).toBeLessThan(1_000_000);
  const checksum = createHash("sha256").update(String(root) + text).digest("base64url");
  const old = [["Leaflogue/1", String(root), checksum, owner], ...text.match(/.{1,20000}/gu)!.map(part => [":" + part])];
  data.set("_Leaflogue", old);
  const cursor = { generation: 1, afterSequence: 1000, checkpoint: original[999]!.checkpoint };
  state.failWrite = true;
  expect(() => call("validate", { root, cursor })).toThrow("failed before commit");
  expect(data.get("_Leaflogue")![0]![0]).toBe("Leaflogue/1");
  state.failWrite = false;
  expect(call("validate", { root, cursor })).toEqual({ valid: true });
  const log = data.get("_Leaflogue")!;
  const first = log[1];
  expect(call("submit", { root, deviceId, batch: batch.slice(999) }).accepted).toEqual(batch.slice(999).flatMap(item => item.ids));
  expect(log).toHaveLength(1101);
  expect(log[1]).toBe(first);
  expect(JSON.stringify(log).length).toBeGreaterThan(1_000_000);
  expect(call("pull", { root, cursor, limit: 1 }).records).toMatchObject([{ entityId: batch[1000]!.entityId }]);
  const view = data.get("Books")!;
  const unchanged = view[1]!;
  [view[1], view[2]] = [view[2]!, unchanged];
  const item = batch[1001]!;
  call("submit", { root, deviceId, batch: [{ ...item, ids: [deviceId + ":1101"],
    change: { ...item.change, deviceRevision: 2, book: { ...item.change.book, title: "Edited" } } }] });
  expect(view[1]![2]).toBe("Edited");
  expect(view[2]).toBe(unchanged);
});
