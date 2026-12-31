import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFunctionReference } from "convex/server";
import { MAX_CONVEX_PUSH_GROUP } from "@leaflogue/contracts";
import { CONVEX_SYNC_CAPABILITIES, ConvexSyncTransport, assertCompatibleConvexDeployment, ensureConvexLibrary } from "@leaflogue/remote";
import { LocalLibrary } from "@leaflogue/storage";
import schema from "../../../../convex/schema";
import { convexFetch } from "./convex-test-backend.test-support";
import { createSyncRunner } from "./sync-runner";

/**
 * Two desktop installations converging through the real Convex functions, run
 * in-process by convex-test. Requests travel through the real transport and
 * Convex HTTP client; the fake fetch below only replaces the network hop, and
 * redacts plain errors the way a production deployment does.
 */

const modules = import.meta.glob("../../../../convex/**/!(*.*.*)*.*s");
const DEPLOYMENT = "https://leaflogue-test.convex.cloud";
const SYNC_KEY = "s".repeat(44);

type Backend = ReturnType<typeof convexTest>;
let backend: Backend;
let libraryId: string;
let directory: string;
const opened: LocalLibrary[] = [];

beforeEach(async () => {
  vi.stubEnv("LEAFLOGUE_SYNC_KEY", SYNC_KEY);
  backend = convexTest(schema, modules);
  libraryId = await ensureConvexLibrary({ deploymentUrl: DEPLOYMENT, syncKey: SYNC_KEY, fetch: convexFetch(() => backend) });
  directory = mkdtempSync(join(tmpdir(), "leaflogue-convex-convergence-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const library of opened.splice(0)) library.close();
  rmSync(directory, { recursive: true, force: true });
});

async function device(name: string, syncKey = SYNC_KEY) {
  const library = new LocalLibrary(join(directory, `${name}.sqlite`));
  opened.push(library);
  const options = { deploymentUrl: DEPLOYMENT, syncKey, fetch: convexFetch(() => backend) };
  const { deviceId } = library.getSyncState();
  // Every device resolves the same one library through the key.
  await expect(ensureConvexLibrary(options)).resolves.toBe(libraryId);
  // As the desktop does once the deployment's exact versions are confirmed.
  const runner = () => createSyncRunner({
    ledger: library.syncLedgerFor(CONVEX_SYNC_CAPABILITIES),
    transport: new ConvexSyncTransport({ ...options, session: { libraryId, deviceId } }),
  });
  return {
    library,
    run: () => runner().run(),
    /** Convex pulls at most four states per call, so a pass may stop at its batch ceiling. */
    sync: async () => {
      for (let pass = 0; pass < 20; pass += 1) {
        const result = await runner().run();
        if (result.status === "complete") return result;
        expect(result).toMatchObject({ status: "incomplete" });
      }
      throw new Error("Sync did not converge");
    },
  };
}

function reading(library: LocalLibrary) {
  return library.listBooks().map((book) => {
    const contents = library.getBookContents(book.id)!;
    return {
      title: book.title,
      highlights: contents.highlights.map((highlight) => ({
        id: highlight.id,
        text: highlight.text,
        notes: highlight.notes.map((note) => ({ id: note.id, markdown: note.markdown })),
      })),
      standaloneNotes: contents.standaloneNotes.map((note) => ({ id: note.id, markdown: note.markdown })),
    };
  }).sort((first, second) => first.title.localeCompare(second.title));
}

function organization(library: LocalLibrary) {
  return {
    collections: library.listCollections().map(({ name, description, bookCount }) => ({ name, description, bookCount })),
    tags: library.listTags().map(({ name, color, bookCount, highlightCount }) => ({ name, color, bookCount, highlightCount })),
    books: library.listBooks().map((book) => ({
      title: book.title,
      organization: library.getBookOrganization(book.id),
    })).sort((first, second) => first.title.localeCompare(second.title)),
  };
}

describe("two-device sync convergence through Convex", () => {
  it("syncs colours and subsequent edits between installations", async () => {
    const first = await device("colour-first");
    const second = await device("colour-second");
    const book = first.library.createBook({ title: "Shared colours" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "A shared line" });
    await first.sync();
    let edited = highlight;
    for (const colour of ["pink", "purple", "green"] as const) {
      edited = first.library.updateHighlight({ ...edited, colour, expectedRevision: edited.revision });
    }
    await first.sync(); await second.sync();
    const onSecond = second.library.getBookContents(book.id)!.highlights[0]!;
    expect(onSecond.colour).toBe("green");
    second.library.updateHighlight({ ...onSecond, colour: "blue", expectedRevision: onSecond.revision });
    await second.sync(); await first.sync();
    expect(first.library.getBookContents(book.id)!.highlights[0]!.colour).toBe("blue");
    expect(first.library.listPendingSyncChanges()).toEqual([]);
    expect(second.library.listPendingSyncChanges()).toEqual([]);
  });

  it("brings a second installation up to date, including organization, and keeps device identities", async () => {
    await expect(assertCompatibleConvexDeployment(DEPLOYMENT, { fetch: convexFetch(() => backend) }))
      .resolves.toEqual({ mutationContractVersion: 27 });
    const first = await device("first");
    const second = await device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "Every room of the House keeps its weather.", noteMarkdown: "Tides" });
    first.library.createNote({ bookId: book.id, markdown: "A note about the whole book" });
    const collection = first.library.createCollection({ name: "Labyrinths", description: "Impossible places" });
    const tag = first.library.createTag({ name: "Favourite", color: "#eb6f92" });
    first.library.setBookCollectionMembership({ bookId: book.id, collectionId: collection.id, included: true });
    first.library.setBookTagMembership({ bookId: book.id, tagId: tag.id, included: true });
    first.library.setHighlightTagMembership({ bookId: book.id, highlightId: highlight.id, tagId: tag.id, included: true });
    await first.sync();

    second.library.createBook({ title: "Jonathan Strange & Mr Norrell" });
    await second.sync();
    await first.sync();

    expect(reading(second.library)).toEqual(reading(first.library));
    expect(organization(second.library)).toEqual(organization(first.library));
    expect(second.library.listTags()).toMatchObject([{ name: "Favourite", bookCount: 1, highlightCount: 1 }]);
    expect(first.library.getSyncState().deviceId).not.toBe(second.library.getSyncState().deviceId);
    expect(first.library.getSyncState().remoteCursor).toEqual(second.library.getSyncState().remoteCursor);
    expect(first.library.listPendingSyncChanges()).toEqual([]);
    expect(second.library.listPendingSyncChanges()).toEqual([]);

    const [secondCollection] = second.library.listCollections();
    const [secondTag] = second.library.listTags();
    second.library.deleteCollection({ id: secondCollection!.id, expectedRevision: secondCollection!.revision });
    second.library.deleteTag({ id: secondTag!.id, expectedRevision: secondTag!.revision });
    await second.sync();
    await first.sync();
    expect(first.library.listCollections()).toEqual([]);
    expect(first.library.listTags()).toEqual([]);
    expect(first.library.getBookOrganization(book.id)).toMatchObject({ collectionIds: [], tagIds: [], highlightTags: [] });

    const before = reading(first.library);
    await first.sync();
    await second.sync();
    expect(reading(first.library)).toEqual(before);
    expect(reading(second.library)).toEqual(before);
  });

  it("syncs threads and passage membership and never deletes passages with a thread", async () => {
    const first = await device("first");
    const second = await device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "The House" });
    const thread = first.library.createThread({ name: "Architecture", description: "Halls and tides" });
    first.library.setHighlightThreadMembership({
      bookId: book.id, highlightId: highlight.id, threadIds: [thread.id], expectedHighlightRevision: highlight.revision,
    });
    first.library.createThread({ name: "Tides" });
    second.library.createThread({ name: "tides" });
    await first.sync();
    await second.sync();
    await first.sync();
    expect(second.library.getHighlightThreadIds(book.id, highlight.id)).toEqual([thread.id]);
    const threads = (library: LocalLibrary) => library.listThreads()
      .map(({ id, name, passageCount }) => ({ id, name, passageCount })).sort((a, b) => a.id.localeCompare(b.id));
    expect(threads(first.library)).toHaveLength(3);
    expect(threads(second.library)).toEqual(threads(first.library));

    const shared = second.library.listThreads().find(({ id }) => id === thread.id)!;
    second.library.deleteThread({ id: thread.id, expectedRevision: shared.revision });
    await second.sync();
    await first.sync();
    expect(first.library.getHighlightThreadIds(book.id, highlight.id)).toEqual([]);
    expect(reading(first.library)[0]!.highlights.map(({ text }) => text)).toEqual(["The House"]);
    expect(first.library.listPendingSyncChanges()).toEqual([]);
  });


  it("keeps every device's reading-status history, including concurrent offline changes", async () => {
    const first = await device("first");
    const second = await device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const current = first.library.setBookReadingStatus({ id: book.id, status: "reading", expectedRevision: book.revision }).book;
    await first.sync();
    await second.sync();
    first.library.setBookReadingStatus({ id: book.id, status: "finished", expectedRevision: current.revision });
    const onSecond = second.library.getBook(book.id)!;
    second.library.setBookReadingStatus({ id: book.id, status: "paused", expectedRevision: onSecond.revision });
    await first.sync();
    await second.sync();
    await first.sync();
    const history = (library: LocalLibrary) => library.listReadingStatusHistory(book.id)
      .map(({ id, status }) => ({ id, status })).sort((a, b) => a.id.localeCompare(b.id));
    expect(history(first.library).map(({ status }) => status).sort()).toEqual(["finished", "paused", "reading"]);
    expect(history(second.library)).toEqual(history(first.library));
    const fresh = await device("fresh");
    await fresh.sync();
    expect(history(fresh.library)).toEqual(history(first.library));
  });

  it("settles two devices' offline daily picks on the earlier one", async () => {
    const first = await device("first");
    const second = await device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    for (const text of ["One", "Two", "Three"]) first.library.createHighlight({ bookId: book.id, text });
    await first.sync();
    await second.sync();
    const earlier = first.library.ensureDailyHighlight({ timezone: "UTC" })!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    second.library.ensureDailyHighlight({ timezone: "UTC" });
    await second.sync();
    await first.sync();
    await second.sync();
    const picks = (library: LocalLibrary) => library.listDailySelections().map(({ id, highlightId }) => ({ id, highlightId }));
    expect(picks(first.library)).toEqual([{ id: earlier.selection.id, highlightId: earlier.selection.highlightId }]);
    expect(picks(second.library)).toEqual(picks(first.library));
    const fresh = await device("fresh");
    await fresh.sync();
    expect(picks(fresh.library)).toEqual(picks(first.library));
  });

  it("converges after concurrent offline edits and keeps the losing note for review", async () => {
    const first = await device("first");
    const second = await device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const note = first.library.createNote({ bookId: book.id, markdown: "Shared start" });
    await first.sync();
    await second.sync();

    first.library.updateNote({ id: note.id, bookId: book.id, expectedRevision: note.revision, markdown: "Written on the first device" });
    const onSecond = second.library.getBookContents(book.id)!.standaloneNotes[0]!;
    second.library.updateNote({ id: onSecond.id, bookId: book.id, expectedRevision: onSecond.revision, markdown: "Written on the second device" });
    await first.sync();
    await second.sync();
    await first.sync();

    expect(reading(first.library)).toEqual(reading(second.library));
    const kept = reading(first.library)[0]!.standaloneNotes[0]!.markdown;
    const lost = kept === "Written on the first device" ? "Written on the second device" : "Written on the first device";
    const preserved = [first.library, second.library].flatMap((library) => library.listSyncConflicts().conflicts);
    expect(preserved.map((conflict) => conflict.preservedBody)).toContain(lost);
  });

  it("preserves concurrent same-name collections and tags as distinct records", async () => {
    const first = await device("first");
    const second = await device("second");
    await first.sync();
    await second.sync();
    first.library.createCollection({ name: "Favourites" });
    second.library.createCollection({ name: "favourites" });
    first.library.createTag({ name: "Architecture" });
    second.library.createTag({ name: "ARCHITECTURE" });
    await first.sync();
    await second.sync();
    await first.sync();

    expect(first.library.listCollections().map(({ name }) => name.toLowerCase())).toEqual(["favourites", "favourites"]);
    expect(second.library.listCollections().map(({ id, name, revision }) => ({ id, name, revision })))
      .toEqual(first.library.listCollections().map(({ id, name, revision }) => ({ id, name, revision })));
    expect(second.library.listTags().map(({ id, name, revision }) => ({ id, name, revision })))
      .toEqual(first.library.listTags().map(({ id, name, revision }) => ({ id, name, revision })));
  });

  it("lets a deletion win over a concurrent edit everywhere without losing the edit", async () => {
    const first = await device("first");
    const second = await device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "The House" });
    await first.sync();
    await second.sync();

    first.library.deleteHighlight({ id: highlight.id, bookId: book.id, expectedRevision: highlight.revision });
    const onSecond = second.library.getBookContents(book.id)!.highlights[0]!;
    second.library.updateHighlight({ id: onSecond.id, bookId: book.id, text: "The House, revised", expectedRevision: onSecond.revision });
    await second.sync();
    await first.sync();
    await second.sync();

    expect(reading(first.library)[0]!.highlights).toEqual([]);
    expect(reading(second.library)[0]!.highlights).toEqual([]);
    const preserved = [first.library, second.library].flatMap((library) => library.listSyncConflicts().conflicts);
    expect(preserved).toEqual([expect.objectContaining({ kind: "highlight", preservedBody: "The House, revised" })]);
  });

  it("refuses a device with an old key after rotation and reports it as a credential problem", async () => {
    const first = await device("first");
    const second = await device("second");
    first.library.createBook({ title: "Piranesi" });
    await first.sync();
    await second.sync();

    // Rotating the key is how a lost device is cut off.
    const rotated = "r".repeat(44);
    vi.stubEnv("LEAFLOGUE_SYNC_KEY", rotated);
    second.library.createBook({ title: "Written with the old key" });
    const refused = await second.run();
    expect(refused).toMatchObject({ status: "failed", problem: { kind: "credentials" } });
    expect(second.library.listPendingSyncChanges().length).toBeGreaterThan(0);
    const kept = await device("first-rekeyed", rotated);
    await kept.sync();
    expect(reading(kept.library).map(({ title }) => title)).toEqual(["Piranesi"]);
  });

  it("resumes cleanly after the network drops part-way through a delivery", async () => {
    const first = await device("first");
    await first.sync();
    const book = first.library.createBook({ title: "Piranesi" });
    const texts = Array.from({ length: MAX_CONVEX_PUSH_GROUP + 10 }, (_, index) => `Passage ${index}`);
    for (const text of texts) first.library.createHighlight({ bookId: book.id, text });
    const queued = first.library.listPendingSyncChanges().length;
    const { deviceId } = first.library.getSyncState();
    let remaining = 2;
    const online = convexFetch(() => backend);
    const flaky = new ConvexSyncTransport({
      deploymentUrl: DEPLOYMENT,
      syncKey: SYNC_KEY,
      fetch: async (input, init) => {
        if (remaining-- <= 0) throw new TypeError("fetch failed");
        return online(input, init);
      },
      session: { libraryId, deviceId },
    });
    const interrupted = await createSyncRunner({ ledger: first.library, transport: flaky }).run();
    expect(interrupted).toMatchObject({ status: "failed", problem: { phase: "push", kind: "unreachable" } });
    const pending = first.library.listPendingSyncChanges().length;
    expect(pending).toBeGreaterThan(0);
    expect(pending).toBeLessThan(queued);

    await first.sync();
    expect(first.library.listPendingSyncChanges()).toEqual([]);
    const second = await device("second");
    await second.sync();
    expect(reading(second.library)[0]!.highlights.map(({ text }) => text).sort()).toEqual([...texts].sort());
  });

  describe("sending several changes in one request", () => {
    const PUSH_ONE = "syncRuntime:pushSyncedChange";
    const PUSH_GROUP = "syncRuntime:pushSyncedChanges";

    /** A transport that records each push, and may answer one itself instead of the backend. */
    function watched(deviceId: string, answer: (path: string, forward: () => Promise<Response>) => Promise<Response> = (_path, forward) => forward()) {
      const pushes: string[] = [];
      const online = convexFetch(() => backend);
      const transport = new ConvexSyncTransport({ deploymentUrl: DEPLOYMENT, syncKey: SYNC_KEY, session: { libraryId, deviceId },
        fetch: async (input, init) => {
          const { path } = JSON.parse(String(init?.body)) as { path: string };
          if (path !== PUSH_ONE && path !== PUSH_GROUP) return online(input, init);
          pushes.push(path);
          return answer(path, () => online(input, init));
        } });
      return { transport, pushes };
    }

    async function quoted(count: number) {
      const { library } = await device("quoted");
      const book = library.createBook({ title: "Piranesi" });
      for (let index = 0; index < count; index += 1) library.createHighlight({ bookId: book.id, text: `Passage ${index}` });
      const ledger = library.syncLedgerFor(CONVEX_SYNC_CAPABILITIES);
      ledger.bootstrapSync({ generation: 1, afterSequence: 0 });
      const { changes } = ledger.resolvePendingSyncChanges();
      return { changes, deviceId: library.getSyncState().deviceId,
        operations: changes.flatMap(({ entries }) => entries.map((entry) => `${entry.deviceId}:${entry.sequence}`)) };
    }

    /** What the deployment holds, without the clock. */
    const stored = () => backend.run(async (ctx) => {
      const held: Record<string, unknown[]> = {};
      for (const table of ["books", "highlights", "syncedWriters", "syncChanges"] as const) {
        held[table] = (await ctx.db.query(table).collect()).map((row) => Object.fromEntries(Object.entries(row as Record<string, unknown>)
          .filter(([key]) => !["_id", "_creationTime", "createdAt", "updatedAt", "changedAt", "appliedAt", "libraryId"].includes(key))));
      }
      return held;
    });

    it("stores exactly what sending them singly does, in a fraction of the requests", async () => {
      const { changes, deviceId, operations } = await quoted(60);
      const together = watched(deviceId);
      await expect(together.transport.submit(changes)).resolves.toEqual({ operationIds: operations });
      expect(together.pushes).toEqual([PUSH_GROUP, PUSH_GROUP, PUSH_GROUP]);
      const expected = await stored();
      expect(expected.highlights).toHaveLength(60);

      backend = convexTest(schema, modules);
      libraryId = await ensureConvexLibrary({ deploymentUrl: DEPLOYMENT, syncKey: SYNC_KEY, fetch: convexFetch(() => backend) });
      const single = watched(deviceId);
      for (const change of changes) await single.transport.submit([change]);
      expect(new Set(single.pushes)).toEqual(new Set([PUSH_ONE]));
      expect(await stored()).toEqual(expected);
    });

    it("sends singly to a backend from before groups", async () => {
      const { changes, deviceId, operations } = await quoted(30);
      const { transport, pushes } = watched(deviceId, async (path, forward) => path === PUSH_GROUP
        ? Response.json({ status: "error", errorMessage: "Could not find public function", logLines: [] }, { status: 560 }) : forward());
      await expect(transport.submit(changes)).resolves.toEqual({ operationIds: operations });
      expect(pushes).toEqual([PUSH_GROUP, ...changes.map(() => PUSH_ONE)]);
    });

    it("applies a group once when its answer is lost", async () => {
      const { changes, deviceId, operations } = await quoted(20);
      const { transport } = watched(deviceId, async (path, forward) => {
        const response = await forward();
        if (path === PUSH_GROUP) throw new TypeError("connection reset");
        return response;
      });
      await expect(transport.submit(changes)).resolves.toEqual({ operationIds: operations });
      expect((await stored()).highlights).toHaveLength(20);
      expect((await stored()).syncChanges!.filter((change) => (change as { entityType: string }).entityType === "highlight")).toHaveLength(20);
    });

    it("keeps the changes before one that is refused", async () => {
      const { changes, deviceId, operations } = await quoted(10);
      const broken = changes.map((resolved, index) => index === 5 && resolved.change.entityType === "highlight" && resolved.change.operation === "upsert"
        ? { ...resolved, change: { ...resolved.change, highlight: { ...resolved.change.highlight, bookId: "44444444-4444-4444-8444-444444444444" as typeof resolved.change.highlight.bookId } } } : resolved);
      const result = await watched(deviceId).transport.submit(broken);
      expect(result.failure).toBeInstanceOf(Error);
      expect(result.operationIds).toEqual(changes.slice(0, 5).flatMap(({ entries }) => entries.map((entry) => `${entry.deviceId}:${entry.sequence}`)));
      expect(operations.length).toBeGreaterThan(result.operationIds.length);
      expect((await stored()).highlights).toHaveLength(4);
    });
  });

  it("lets a newly joined device bootstrap from the provider history", async () => {
    const first = await device("first");
    const book = first.library.createBook({ title: "Piranesi" });
    for (const text of ["One", "Two", "Three", "Four", "Five"]) first.library.createHighlight({ bookId: book.id, text });
    const collection = first.library.createCollection({ name: "Labyrinths" });
    first.library.setBookCollectionMembership({ bookId: book.id, collectionId: collection.id, included: true });
    await first.sync();

    const fresh = await device("fresh");
    await fresh.sync();
    expect(reading(fresh.library)).toEqual(reading(first.library));
    expect(organization(fresh.library)).toEqual(organization(first.library));
  });
});

it("keeps an archived deletion deleted when an offline device edits the old item", async () => {
  const first = await device("delete-first");
  const second = await device("delete-second");
  const book = first.library.createBook({ title: "An item to remove" });
  first.library.createHighlight({ bookId: book.id, text: "Saved writing" });
  await first.sync(); await second.sync();
  const stale = second.library.getBook(book.id)!;
  const archived = first.library.setBookArchived({ id: book.id, archived: true, expectedRevision: first.library.getBook(book.id)!.revision });
  first.library.deleteBook({ id: book.id, expectedRevision: archived.revision });
  await first.sync();
  second.library.updateBookMetadata({ id: book.id, title: "An offline edit", authors: [], expectedRevision: stale.revision });
  const passage = second.library.getBookContents(book.id)!.highlights[0]!;
  second.library.updateHighlight({ ...passage, text: "Writing edited offline", expectedRevision: passage.revision });
  await second.sync(); await first.sync();
  expect(first.library.listBooks({ includeArchived: true })).toEqual([]);
  expect(second.library.listBooks({ includeArchived: true })).toEqual([]);
  const fresh = await device("delete-fresh"); await fresh.sync();
  expect(fresh.library.listBooks({ includeArchived: true })).toEqual([]);
});

it("settles deletion before an item's first sync without creating orphan writing", async () => {
  const first = await device("unsynced-delete");
  const book = first.library.createBook({ title: "Never shared" });
  first.library.createHighlight({ bookId: book.id, text: "Unsent passage", noteMarkdown: "Unsent note" });
  const archived = first.library.setBookArchived({ id: book.id, archived: true, expectedRevision: first.library.getBook(book.id)!.revision });
  first.library.deleteBook({ id: book.id, expectedRevision: archived.revision });
  await first.sync();
  expect(first.library.listPendingSyncChanges()).toEqual([]);
  const fresh = await device("unsynced-fresh"); await fresh.sync();
  expect(fresh.library.listBooks({ includeArchived: true })).toEqual([]);
});

/** The same multimedia cases the PostgreSQL convergence suite proves, through Convex schema 18 / contract 25. */
describe("multimedia sync convergence through Convex", () => {
  it("carries a film's medium, year and credits, in role order, to another device and edits back", async () => {
    const laptop = await device("credits-laptop");
    const phone = await device("credits-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival", releaseYear: 2016, details: { durationSeconds: 6_960, credits: [
      { role: "Cast", name: "Amy Adams", character: "Louise Banks" }, { role: "Director", name: "Denis Villeneuve" },
    ] } });
    await laptop.sync();
    await phone.sync();
    const received = phone.library.getWork(film.id)!;
    expect(received).toMatchObject({ medium: "film", releaseYear: 2016, details: { durationSeconds: 6_960,
      credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Cast", name: "Amy Adams", character: "Louise Banks" }] } });
    expect(phone.library.listBooks()).toEqual([]);

    phone.library.updateWorkMetadata({ id: film.id, expectedRevision: received.revision, medium: "film", title: "Arrival",
      details: { credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Music", name: "Jóhann Jóhannsson" }] } });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getWork(film.id)?.details).toEqual({ credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Music", name: "Jóhann Jóhannsson" }] });
  });

  it("carries a pinned quote to another device and clears it from there", async () => {
    const laptop = await device("pin-laptop");
    const phone = await device("pin-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const quote = laptop.library.createHighlight({ bookId: film.id, text: "Despite knowing the journey, I embrace it." });
    laptop.library.pinQuote({ workId: film.id, highlightId: quote.id, expectedRevision: laptop.library.getWork(film.id)!.revision });
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getWork(film.id)?.pinnedHighlightId).toBe(quote.id);

    phone.library.pinQuote({ workId: film.id, highlightId: null, expectedRevision: phone.library.getWork(film.id)!.revision });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getWork(film.id)?.pinnedHighlightId).toBeUndefined();
  });

  it("links an album's songs and a show's episodes across devices, edits and removes a link, and drops it with a deleted work", async () => {
    const laptop = await device("links-laptop");
    const phone = await device("links-phone");
    const album = laptop.library.createWork({ medium: "album", title: "Blue" });
    const { work: song, link: track } = laptop.library.createContainedWork({ parentId: album.id, work: { medium: "recording", title: "River" }, disc: 1, position: 7 });
    const show = laptop.library.createWork({ medium: "show", title: "Severance" });
    const episode = laptop.library.createWork({ medium: "episode", title: "Good News About Hell" });
    const link = laptop.library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 });
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getWork(song.id)).toMatchObject({ medium: "recording", title: "River" });
    expect(phone.library.listWorkLinks(album.id).items).toEqual([expect.objectContaining({ id: track.id, toWorkId: song.id, disc: 1, position: 7 })]);
    const received = phone.library.listWorkLinks(show.id).items;
    expect(received).toEqual([expect.objectContaining({ id: link.id, kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 })]);

    phone.library.updateWorkLink({ ...link, expectedRevision: received[0]!.revision, number: 2 });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.listWorkLinks(show.id).items).toEqual([expect.objectContaining({ id: link.id, number: 2 })]);

    laptop.library.deleteWorkLink({ id: link.id, expectedRevision: laptop.library.listWorkLinks(show.id).items[0]!.revision });
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const sequel = laptop.library.createWorkLink({ kind: "sequel", fromWorkId: show.id, toWorkId: film.id });
    await laptop.sync();
    await phone.sync();
    expect(phone.library.listWorkLinks(show.id).items.map(({ id }) => id)).toEqual([sequel.id]);

    const archived = phone.library.setBookArchived({ id: film.id, archived: true, expectedRevision: phone.library.getWork(film.id)!.revision });
    phone.library.deleteBook({ id: film.id, expectedRevision: archived.revision });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.listWorkLinks(show.id).items).toEqual([]);
    for (const installation of [laptop, phone]) expect(installation.library.listPendingSyncChanges()).toEqual([]);
  });

  it("carries a medium change, with the quote locations and links it clears, to another device", async () => {
    const laptop = await device("medium-laptop");
    const phone = await device("medium-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const quote = laptop.library.createHighlight({ bookId: film.id, text: "A line", location: { version: 1, kind: "time", at: 754 } });
    const show = laptop.library.createWork({ medium: "show", title: "Severance" });
    const episode = laptop.library.createWork({ medium: "episode", title: "Pilot" });
    laptop.library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id });
    await laptop.sync();
    await phone.sync();

    for (const [work, medium] of [[film, "book"], [show, "film"]] as const) {
      const preview = laptop.library.previewWorkMediumChange(work.id, medium);
      laptop.library.changeWorkMedium({ id: work.id, medium, expectedRevision: preview.work.revision, confirmationToken: preview.confirmationToken });
    }
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getWork(film.id)).toMatchObject({ medium: "book" });
    expect(phone.library.getWorkContents(film.id)!.highlights).toEqual([expect.not.objectContaining({ location: expect.anything() })]);
    expect(phone.library.getWorkContents(film.id)!.highlights[0]).toMatchObject({ id: quote.id, text: "A line" });
    expect(phone.library.getWork(show.id)).toMatchObject({ medium: "film" });
    expect(phone.library.listWorkLinks(episode.id).items).toEqual([]);
    const fresh = await device("medium-fresh");
    await fresh.sync();
    expect(fresh.library.getWork(show.id)).toMatchObject({ medium: "film" });
    expect(fresh.library.listWorkLinks(episode.id).items).toEqual([]);
  });

  it("retires a work's links when the web deletes it, so they never keep holding a slot", async () => {
    const laptop = await device("deleted-links-laptop");
    const first = laptop.library.createWork({ medium: "show", title: "First" });
    const second = laptop.library.createWork({ medium: "show", title: "Second" });
    const episode = laptop.library.createWork({ medium: "episode", title: "Pilot" });
    laptop.library.createWorkLink({ kind: "contains", fromWorkId: first.id, toWorkId: episode.id });
    await laptop.sync();

    const setArchived = makeFunctionReference<"mutation", { libraryId: string; id: string; archived: boolean; expectedRevision: number }, { revision: number }>("library:setBookArchived");
    const deleteBook = makeFunctionReference<"mutation", { libraryId: string; id: string; expectedRevision: number }, null>("library:deleteBook");
    type Row = { readonly id: string; readonly revision: number; readonly deletedAt?: number };
    const stored = (await backend.run((ctx) => ctx.db.query("books").collect()) as Row[]).find((row) => row.id === first.id);
    const archived = await backend.mutation(setArchived, { libraryId, id: first.id, archived: true, expectedRevision: Number(stored?.revision) });
    await backend.mutation(deleteBook, { libraryId, id: first.id, expectedRevision: archived.revision });
    await laptop.sync();

    const refiled = laptop.library.createWorkLink({ kind: "contains", fromWorkId: second.id, toWorkId: episode.id });
    await laptop.sync();
    await laptop.sync();
    expect(laptop.library.listWorkLinks(episode.id).items.map(({ id }) => id)).toEqual([refiled.id]);
    expect((await backend.run((ctx) => ctx.db.query("workLinks").collect()) as Row[]).filter((row) => row.deletedAt === undefined).map(({ id }) => id))
      .toEqual([refiled.id]);
  });

  it("carries a reflection's tags and threads between devices", async () => {
    const laptop = await device("reflection-laptop");
    const phone = await device("reflection-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const note = laptop.library.createNote({ bookId: film.id, markdown: "Language shapes time." });
    const tag = laptop.library.createTag({ name: "Language" });
    const thread = laptop.library.createThread({ name: "Time" });
    laptop.library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [tag.id], threadIds: [thread.id] });
    await laptop.sync();
    await phone.sync();
    const received = phone.library.getNoteMembership(film.id, note.id)!;
    expect(received).toMatchObject({ tagIds: [tag.id], threadIds: [thread.id] });

    phone.library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: received.revision, tagIds: [tag.id], threadIds: [] });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getNoteMembership(film.id, note.id)).toMatchObject({ tagIds: [tag.id], threadIds: [] });
  });

  it("shares the daily-media choice, and two offline edits settle on one value everywhere", async () => {
    const laptop = await device("settings-laptop");
    const phone = await device("settings-phone");
    laptop.library.setDailyMedia(["book", "film"], 0);
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getDailyMedia().media).toEqual(["book", "film"]);

    laptop.library.setDailyMedia(["album"], laptop.library.getDailyMedia().revision);
    phone.library.setDailyMedia(["game"], phone.library.getDailyMedia().revision);
    await laptop.sync();
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getDailyMedia().media).toEqual(phone.library.getDailyMedia().media);
    expect([["album"], ["game"]]).toContainEqual(laptop.library.getDailyMedia().media);
    expect((await backend.run((ctx) => ctx.db.query("librarySettings").collect())).map(({ value }) => value))
      .toEqual([laptop.library.getDailyMedia().media]);
  });

  it("settles two links made offline for the same works on the earlier one everywhere", async () => {
    const laptop = await device("pair-laptop");
    const phone = await device("pair-phone");
    const story = laptop.library.createWork({ medium: "book", title: "Story of Your Life" });
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    await laptop.sync();
    await phone.sync();
    const first = laptop.library.createWorkLink({ kind: "adaptation", fromWorkId: story.id, toWorkId: film.id });
    const second = phone.library.createWorkLink({ kind: "adaptation", fromWorkId: story.id, toWorkId: film.id });
    const winner = first.createdAt < second.createdAt || (first.createdAt === second.createdAt && first.id < second.id) ? first : second;
    await phone.sync();
    await laptop.sync();
    await phone.sync();
    for (const library of [laptop.library, phone.library]) {
      expect(library.listWorkLinks(story.id).items.map(({ id }) => id)).toEqual([winner.id]);
    }
  });
});
