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
  updateCells?: { range: { sheetId: number }; rows: { values: { userEnteredValue: { stringValue: string } }[] }[] };
};

// Execute the deployable script itself. Only Google's services are simulated.
function spreadsheet() {
  const state = { busy: false, loseResponse: false, failWrite: false, commits: 0, scriptId: "private-script" };
  const sheets: Properties[] = [{ title: "Sheet1", sheetId: 0, gridProperties: { rowCount: 100 } }];
  const data = new Map<string, string[][]>();
  let locked = false;
  const api = {
    get: () => ({ sheets: sheets.map(properties => ({ properties })) }),
    Values: { get: (_: string, range: string) => ({ values: data.get(range.slice(1, -1)) }) },
    batchUpdate({ requests }: { requests: Request[] }) {
      expect(locked).toBe(true);
      if (state.failWrite) throw new Error("failed before commit");
      for (const { addSheet, deleteSheet, updateCells } of requests) {
        if (addSheet) sheets.push(addSheet.properties);
        if (deleteSheet) sheets.splice(sheets.findIndex(s => s.sheetId === deleteSheet.sheetId), 1);
        if (updateCells) {
          const sheet = sheets.find(s => s.sheetId === updateCells.range.sheetId)!;
          data.set(sheet.title, updateCells.rows.map(row => row.values.map(cell => cell.userEnteredValue.stringValue)));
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
  return { state, data, sheets };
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
