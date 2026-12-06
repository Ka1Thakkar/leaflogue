// @vitest-environment edge-runtime

import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_SETTING_IDS } from "@leaflogue/contracts";
import schema from "./schema";
import { convexModules } from "./test.setup";

/**
 * Schema 18 / contract 25: works carry credits and pins, links, reflection
 * membership and the daily-media setting replay, and a winning medium change
 * clears what the new medium cannot hold, all with the rules PostgreSQL uses.
 */

const LIBRARY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEVICE = "11111111-1111-4111-8111-111111111111";
const OTHER_DEVICE = "22222222-2222-4222-8222-222222222222";
const FILM = "30000000-0000-4000-8000-000000000001";
const SHOW = "30000000-0000-4000-8000-000000000002";
const OTHER_SHOW = "30000000-0000-4000-8000-000000000003";
const EPISODE = "30000000-0000-4000-8000-000000000004";
const ALBUM = "30000000-0000-4000-8000-000000000005";
const SONG = "30000000-0000-4000-8000-000000000006";
const BOOK = "30000000-0000-4000-8000-000000000007";
const LINK = "40000000-0000-4000-8000-000000000001";
const LATER_LINK = "40000000-0000-4000-8000-000000000002";
const SONG_LINK = "40000000-0000-4000-8000-000000000003";
const QUOTE = "50000000-0000-4000-8000-000000000001";
const BOOK_QUOTE = "50000000-0000-4000-8000-000000000002";
const REFLECTION = "60000000-0000-4000-8000-000000000001";
const TAG = "70000000-0000-4000-8000-000000000001";
const THREAD = "70000000-0000-4000-8000-000000000002";
const KEY = "k".repeat(44);
const DAILY_MEDIA = LIBRARY_SETTING_IDS["daily.media"];

type Change = Record<string, unknown>;
const push = makeFunctionReference<"mutation", { libraryId: string; syncKey: string; deviceId: string; change: Change },
  "applied" | "superseded">("syncRuntime:pushSyncedChange");
const pull = makeFunctionReference<"query", {
  libraryId: string; syncKey: string; cursor: { generation: number; afterSequence: number }; limit: number;
}, {
  page: { changes: Array<{ sequence: number; entityType: string; entityId: string }>; nextCursor: { generation: number; afterSequence: number }; isDone: boolean };
  changes: Array<Change | null>;
}>("syncRuntime:pull");
const ensureDailySelection = makeFunctionReference<"mutation", {
  libraryId: string; id: string; timezone: string; another?: boolean;
}, { highlightId?: string }>("daily:ensureDailySelection");
const deleteTag = makeFunctionReference<"mutation", { libraryId: string; id: string; expectedRevision: number }, unknown>("organization:deleteTag");

function work(id: string, medium: string, extra: { details?: Record<string, unknown>; status?: string; archived?: boolean; pinnedHighlightId?: string; revision?: number } = {}): Change {
  const revision = extra.revision ?? 1;
  return {
    entityType: "book", operation: "upsert", deviceId: DEVICE, deviceRevision: revision,
    book: { id, title: `Work ${id.slice(-1)}`, authors: [], status: extra.status ?? "unread", archived: extra.archived ?? false,
      createdAt: 1, updatedAt: revision, revision, highlightCount: 0 },
    ...(medium === "book" && !extra.pinnedHighlightId ? {} : { work: { medium, details: extra.details ?? {},
      ...(extra.pinnedHighlightId ? { pinnedHighlightId: extra.pinnedHighlightId } : {}) } }),
    collectionIds: [], tagIds: [],
  };
}

function link(id: string, kind: string, fromWorkId: string, toWorkId: string, extra: Record<string, number> = {}, createdAt = 10): Change {
  return { entityType: "work-link", operation: "upsert", deviceId: DEVICE, deviceRevision: 1,
    link: { id, kind, fromWorkId, toWorkId, ...extra, createdAt, updatedAt: createdAt, revision: 1 } };
}

function quote(id: string, bookId: string, location?: Record<string, unknown>, sourceLocation?: string): Change {
  return { entityType: "highlight", operation: "upsert", deviceId: DEVICE, deviceRevision: 1, tagIds: [], threadIds: [],
    highlight: { id, bookId, text: `Quote ${id.slice(-1)}`, ...(location ? { location } : {}), ...(sourceLocation ? { sourceLocation } : {}),
      createdAt: 1, updatedAt: 1, revision: 1 } };
}

function setting(media: string[], deviceId = DEVICE, deviceRevision = 1): Change {
  return { entityType: "setting", operation: "upsert", deviceId, deviceRevision,
    setting: { id: DAILY_MEDIA, key: "daily.media", value: media, createdAt: 1, updatedAt: deviceRevision, revision: deviceRevision } };
}

async function setup() {
  const t = convexTest(schema, convexModules);
  await t.run((ctx) => ctx.db.insert("libraries", { externalId: LIBRARY, nextChangeSequence: 0, createdAt: 1, updatedAt: 1 }));
  const send = (change: Change) => t.mutation(push, { libraryId: LIBRARY, syncKey: KEY, deviceId: String(change.deviceId), change });
  const pullAll = async () => {
    const changes: Array<Change | null> = [];
    let cursor = { generation: 1, afterSequence: 0 };
    for (;;) {
      const page = await t.query(pull, { libraryId: LIBRARY, syncKey: KEY, cursor, limit: 100 });
      changes.push(...page.changes);
      cursor = page.page.nextCursor;
      if (page.page.isDone) return changes;
    }
  };
  /** The latest pulled state of one entity. */
  const latest = async (entityType: string, id: string) => (await pullAll()).filter((change) => change && change.entityType === entityType &&
    (change.operation === "tombstone" ? change.entityId === id
      : ((change.link ?? change.note ?? change.book ?? change.setting ?? change.highlight) as { id: string }).id === id)).at(-1);
  return { t, send, pullAll, latest };
}

describe("Convex multimedia replay (schema 18, contract 25)", () => {
  beforeEach(() => { vi.stubEnv("LEAFLOGUE_SYNC_KEY", KEY); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("keeps a film's credits and pin, pulls them back, and refuses credits in a role the medium does not use", async () => {
    const { t, send, latest } = await setup();
    const credits = [{ role: "Director", name: "Agnès Varda" }, { role: "Cast", name: "Corinne Marchand", character: "Cléo" }];
    await expect(send(work(FILM, "film", { details: { durationSeconds: 5_400, credits } }))).resolves.toBe("applied");
    await send(quote(QUOTE, FILM, { version: 1, kind: "time", at: 90 }));
    await expect(send(work(FILM, "film", { details: { credits }, pinnedHighlightId: QUOTE, revision: 2 }))).resolves.toBe("applied");
    expect(await t.run((ctx) => ctx.db.query("books").first())).toMatchObject({ medium: "film", details: { credits }, pinnedHighlightId: QUOTE });
    expect(await latest("book", FILM)).toMatchObject({ work: { medium: "film", details: { credits }, pinnedHighlightId: QUOTE } });
    await expect(send(work(FILM, "film", { details: { credits: [{ role: "Guest cast", name: "Someone" }] }, revision: 3 })))
      .rejects.toThrow();
    // Clearing the pin and credits on the desktop clears them here.
    await send(work(FILM, "film", { revision: 4 }));
    const film = await t.run((ctx) => ctx.db.query("books").first());
    expect(film).not.toHaveProperty("pinnedHighlightId");
    expect(film).not.toHaveProperty("details");
  });

  it("replays an album's song link and a show's episode link, and pulls both", async () => {
    const { t, send, latest } = await setup();
    for (const [id, medium] of [[SHOW, "show"], [EPISODE, "episode"], [ALBUM, "album"], [SONG, "recording"]] as const) await send(work(id, medium));
    await expect(send(link(LINK, "contains", SHOW, EPISODE, { season: 1, number: 2 }))).resolves.toBe("applied");
    await expect(send(link(SONG_LINK, "contains", ALBUM, SONG, { disc: 1, position: 3 }))).resolves.toBe("applied");
    expect(await latest("work-link", LINK)).toMatchObject({ operation: "upsert", link: { kind: "contains", fromWorkId: SHOW, toWorkId: EPISODE, season: 1, number: 2 } });
    expect(await latest("work-link", SONG_LINK)).toMatchObject({ link: { disc: 1, position: 3 } });
    // A containment must join a parent to its own kind of child, with that child's positions.
    await expect(send(link(LATER_LINK, "contains", ALBUM, EPISODE))).rejects.toThrow(/Containment/);
    await expect(send(link(LATER_LINK, "contains", SHOW, EPISODE, { disc: 1 }))).rejects.toThrow(/position/);
    // Deleting the link retires it everywhere and an older upsert cannot bring it back.
    await expect(send({ entityType: "work-link", operation: "tombstone", deviceId: OTHER_DEVICE, deviceRevision: 1, entityId: LINK })).resolves.toBe("applied");
    await expect(send({ ...link(LINK, "contains", SHOW, EPISODE), deviceRevision: 5 })).resolves.toBe("superseded");
    expect(await latest("work-link", LINK)).toMatchObject({ operation: "tombstone", entityId: LINK });
    expect(await t.run((ctx) => ctx.db.query("workLinks").collect())).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: LINK, deletedAt: expect.any(Number) })]));
  });

  it("keeps one show per episode: the earlier link wins whichever arrives first", async () => {
    const { t, send, latest } = await setup();
    for (const [id, medium] of [[SHOW, "show"], [OTHER_SHOW, "show"], [EPISODE, "episode"]] as const) await send(work(id, medium));
    await expect(send(link(LATER_LINK, "contains", OTHER_SHOW, EPISODE, {}, 20))).resolves.toBe("applied");
    await expect(send({ ...link(LINK, "contains", SHOW, EPISODE, {}, 10), deviceId: OTHER_DEVICE })).resolves.toBe("applied");
    const live = await t.run((ctx) => ctx.db.query("workLinks").collect());
    expect(live.filter((row) => row.deletedAt === undefined).map(({ id }) => id)).toEqual([LINK]);
    expect(await latest("work-link", LATER_LINK)).toMatchObject({ operation: "tombstone" });
    // The retired link's own device resending it does not take the slot back.
    await expect(send({ ...link(LATER_LINK, "contains", OTHER_SHOW, EPISODE, {}, 20), deviceRevision: 2 })).resolves.toBe("superseded");
  });

  it("retires a deleted work's links, and refuses a link to a deleted work", async () => {
    const { t, send, latest } = await setup();
    for (const [id, medium] of [[SHOW, "show"], [EPISODE, "episode"], [FILM, "film"]] as const) await send(work(id, medium));
    await send(link(LINK, "contains", SHOW, EPISODE));
    await send({ entityType: "book", operation: "tombstone", deviceId: DEVICE, deviceRevision: 2, entityId: SHOW });
    expect(await latest("work-link", LINK)).toMatchObject({ operation: "tombstone" });
    await expect(send(link(LATER_LINK, "adaptation", FILM, SHOW))).resolves.toBe("superseded");
    expect(await t.run((ctx) => ctx.db.query("workLinks").collect())).toHaveLength(1);
  });

  it("replays a reflection's tags and threads, pulls them, and drops them with the tag or the reflection", async () => {
    const { t, send, latest } = await setup();
    await send(work(FILM, "film"));
    await send({ entityType: "tag", operation: "upsert", deviceId: DEVICE, deviceRevision: 1,
      tag: { id: TAG, name: "Endings", bookCount: 0, highlightCount: 0, createdAt: 1, updatedAt: 1, revision: 1 } });
    await send({ entityType: "thread", operation: "upsert", deviceId: DEVICE, deviceRevision: 1,
      thread: { id: THREAD, name: "Time", passageCount: 0, createdAt: 1, updatedAt: 1, revision: 1 } });
    const reflection = (tagIds: string[], threadIds: string[], deviceRevision = 1): Change => ({
      entityType: "note", operation: "upsert", deviceId: DEVICE, deviceRevision, tagIds, threadIds,
      note: { id: REFLECTION, bookId: FILM, markdown: "On waiting", origin: "reader", createdAt: 1, updatedAt: deviceRevision, revision: deviceRevision },
    });
    await expect(send(reflection([TAG], [THREAD]))).resolves.toBe("applied");
    expect(await latest("note", REFLECTION)).toMatchObject({ tagIds: [TAG], threadIds: [THREAD] });
    // A passage's own note cannot join containers.
    await send(quote(QUOTE, FILM));
    await expect(send({ ...reflection([TAG], []), note: { id: "60000000-0000-4000-8000-000000000002", bookId: FILM, highlightId: QUOTE,
      markdown: "Attached", origin: "reader", createdAt: 1, updatedAt: 1, revision: 1 } })).rejects.toThrow(/Only a reflection/);
    // An older client's snapshot without membership keeps what is stored.
    const legacy = reflection([], [], 2);
    delete legacy.tagIds;
    delete legacy.threadIds;
    await send(legacy);
    expect(await latest("note", REFLECTION)).toMatchObject({ tagIds: [TAG], threadIds: [THREAD] });
    await send(reflection([], [THREAD], 3));
    expect(await latest("note", REFLECTION)).toMatchObject({ tagIds: [], threadIds: [THREAD] });
    // Deleting the thread and the reflection leaves no membership rows behind.
    await send({ entityType: "thread", operation: "tombstone", deviceId: DEVICE, deviceRevision: 2, entityId: THREAD });
    await send(reflection([TAG], [], 4));
    await t.mutation(deleteTag, { libraryId: LIBRARY, id: TAG, expectedRevision: 1 });
    expect(await t.run(async (ctx) => [await ctx.db.query("noteTags").collect(), await ctx.db.query("threadNotes").collect()]))
      .toEqual([[], []]);
    await send(reflection([], [], 5));
    await send({ entityType: "note", operation: "tombstone", deviceId: DEVICE, deviceRevision: 6, entityId: REFLECTION, bookId: FILM });
    expect(await latest("note", REFLECTION)).toMatchObject({ operation: "tombstone" });
  });

  it("replays the daily-media setting last writer wins and pulls it", async () => {
    const { t, send, latest } = await setup();
    await expect(send(setting(["film", "book"], DEVICE, 2))).resolves.toBe("applied");
    await expect(send(setting(["game"], OTHER_DEVICE, 1))).resolves.toBe("superseded");
    await expect(send(setting(["show"], OTHER_DEVICE, 3))).resolves.toBe("applied");
    expect(await latest("setting", DAILY_MEDIA)).toMatchObject({ operation: "upsert", setting: { key: "daily.media", value: ["show"] } });
    expect(await t.run((ctx) => ctx.db.query("librarySettings").collect())).toEqual([expect.objectContaining({ value: ["show"], revision: 2 })]);
    await expect(send({ ...setting(["book"], DEVICE, 9), setting: { id: BOOK, key: "daily.media", value: ["book"], createdAt: 1, updatedAt: 1, revision: 1 } }))
      .rejects.toThrow(/setting is invalid/);
    await expect(send(setting(["book", "book"], DEVICE, 9))).rejects.toThrow(/Daily media/);
  });

  it("picks the daily quote only from the media the synced setting names, every medium by default", async () => {
    const { t, send } = await setup();
    await send(work(FILM, "film"));
    await send(work(BOOK, "book"));
    await send(quote(QUOTE, FILM));
    await send(quote(BOOK_QUOTE, BOOK));
    const candidates = await t.run((ctx) => ctx.db.query("dailyCandidates").collect());
    expect(candidates.map(({ highlightId, bookActive, medium }) => [highlightId, bookActive, medium]).sort())
      .toEqual([[QUOTE, true, "film"], [BOOK_QUOTE, true, undefined]].sort());
    const pick = (another = false) => t.mutation(ensureDailySelection, { libraryId: LIBRARY, id: crypto.randomUUID(), timezone: "UTC", another });
    await send(setting(["film"]));
    expect((await pick()).highlightId).toBe(QUOTE);
    await send(setting(["book"], DEVICE, 2));
    expect((await pick(true)).highlightId).toBe(BOOK_QUOTE);
    await send(setting(["game"], DEVICE, 3));
    expect((await pick(true)).highlightId).toBeUndefined();
  });

  it("applies a winning medium change with PostgreSQL's clearance rules", async () => {
    const { t, send, latest } = await setup();
    await send(work(SHOW, "show"));
    await send(work(EPISODE, "episode"));
    await send(link(LINK, "contains", SHOW, EPISODE));
    await send(work(FILM, "book"));
    await send(link(LATER_LINK, "adaptation", FILM, SHOW));
    await send(quote(BOOK_QUOTE, FILM, { version: 1, kind: "page", page: 12 }, "Chapter 2"));
    await send(quote(QUOTE, FILM, { version: 1, kind: "scene", scene: "The ball" }));
    const bytesBefore = (await t.run((ctx) => ctx.db.query("books").withIndex("by_library_and_id", (q) => q.eq("libraryId", LIBRARY).eq("id", FILM)).unique()))!.readingDataBytes;

    // Book to film: a page location and the book's legacy anchor go; a scene stays.
    await expect(send(work(FILM, "film", { revision: 2 }))).resolves.toBe("applied");
    const quotes = await t.run((ctx) => ctx.db.query("highlights").collect());
    const byId = new Map(quotes.map((row) => [row.id, row]));
    expect(byId.get(BOOK_QUOTE)).not.toHaveProperty("location");
    expect(byId.get(BOOK_QUOTE)).not.toHaveProperty("sourceLocation");
    expect(byId.get(QUOTE)).toMatchObject({ location: { kind: "scene", scene: "The ball" } });
    // Quotes keep their revisions and claims: every replica clears them the same way.
    expect(byId.get(BOOK_QUOTE)?.revision).toBe(1);
    const film = await t.run((ctx) => ctx.db.query("books").withIndex("by_library_and_id", (q) => q.eq("libraryId", LIBRARY).eq("id", FILM)).unique());
    expect(film).toMatchObject({ medium: "film" });
    expect(film!.readingDataBytes).toBeLessThan(bytesBefore);
    expect(await latest("highlight", BOOK_QUOTE)).not.toBeNull();

    // Show to film: its episode can no longer be contained, so that link is retired; other links stay.
    await expect(send(work(SHOW, "film", { revision: 2 }))).resolves.toBe("applied");
    expect(await latest("work-link", LINK)).toMatchObject({ operation: "tombstone" });
    expect(await latest("work-link", LATER_LINK)).toMatchObject({ operation: "upsert" });
    // The daily projection follows the medium.
    expect(await t.run((ctx) => ctx.db.query("dailyCandidates").collect())).toEqual(expect.arrayContaining([
      expect.objectContaining({ highlightId: QUOTE, medium: "film" })]));
  });

  it("pulls every replayed multimedia change without a stop marker", async () => {
    const { send, pullAll } = await setup();
    await send(work(ALBUM, "album", { details: { credits: [{ role: "Artist", name: "Nina Simone" }] } }));
    await send(work(SONG, "recording"));
    await send(link(SONG_LINK, "contains", ALBUM, SONG, { position: 1 }));
    await send(setting(["recording", "album"]));
    await send(work(ALBUM, "show", { revision: 2 }));
    const changes = await pullAll();
    expect(changes.length).toBeGreaterThan(0);
    expect(changes).not.toContain(null);
  });
});
