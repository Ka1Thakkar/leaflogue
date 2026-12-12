// @vitest-environment edge-runtime

import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { convexModules } from "./test.setup";
import { WEB_DEVICE_ID } from "./webWrites";

const KEY = "web-works-test-sync-key-0123456789ab";
const OWNER = "https://host.example|owner";
const STRANGER = "https://host.example|stranger";

type Args = Record<string, unknown>;
const mutation = (name: string) => makeFunctionReference<"mutation", Args, unknown>(`webWorks:${name}`);
const query = (name: string) => makeFunctionReference<"query", Args, unknown>(`webWorks:${name}`);
const createWork = mutation("createWork");
const updateWorkMetadata = mutation("updateWorkMetadata");
const setWorkStatus = mutation("setWorkStatus");
const setContainedStatus = mutation("setContainedStatus");
const pinQuote = mutation("pinQuote");
const previewMediumChange = query("previewMediumChange");
const changeMedium = mutation("changeMedium");
const createLink = mutation("createLink");
const createContained = mutation("createContained");
const updateLink = mutation("updateLink");
const deleteLink = mutation("deleteLink");
const setDailyMedia = mutation("setDailyMedia");
const createHighlight = makeFunctionReference<"mutation", Args, unknown>("runtime:createHighlight");
const provisionHostOwner = makeFunctionReference<"mutation", { identityTokenIdentifier: string }, { libraryId: string }>("access:provisionHostOwner");
const ensureLibrary = makeFunctionReference<"mutation", { syncKey: string }, { libraryId: string }>("syncRuntime:ensureLibrary");
const pull = makeFunctionReference<"query", {
  libraryId: string; syncKey: string; cursor: { generation: number; afterSequence: number }; limit: number;
}, {
  page: { isDone: boolean; nextCursor: { generation: number; afterSequence: number } }; changes: Array<PulledChange | null>;
}>("syncRuntime:pull");
type PulledChange = {
  entityType: string; entityId?: string; book?: { id: string }; link?: { id: string }; setting?: { id: string }; deviceRevision: number;
} & Record<string, unknown>;

const FILM = "11111111-1111-4111-8111-111111111111";
const SHOW = "22222222-2222-4222-8222-222222222222";
const EPISODE_ONE = "33333333-3333-4333-8333-333333333333";
const EPISODE_TWO = "44444444-4444-4444-8444-444444444444";
const LINK_ONE = "55555555-5555-4555-8555-555555555555";
const LINK_TWO = "66666666-6666-4666-8666-666666666666";
const QUOTE = "77777777-7777-4777-8777-777777777777";
const BOOK = "88888888-8888-4888-8888-888888888888";
const ADAPTATION = "99999999-9999-4999-8999-999999999999";

async function setup() {
  const t = convexTest(schema, convexModules);
  const { libraryId } = await t.mutation(ensureLibrary, { syncKey: KEY });
  await t.mutation(provisionHostOwner, { identityTokenIdentifier: OWNER });
  const owner = t.withIdentity({ tokenIdentifier: OWNER });
  const work = (id: string) => t.run(async (ctx) => ctx.db.query("books")
    .withIndex("by_library_and_id", (q) => q.eq("libraryId", libraryId).eq("id", id)).unique());
  const link = (id: string) => t.run(async (ctx) => ctx.db.query("workLinks")
    .withIndex("by_library_and_id", (q) => q.eq("libraryId", libraryId).eq("id", id)).unique());
  /** The latest change a desktop pulls for one entity. */
  const pulled = async (entityType: string, id: string) => {
    const changes: Array<PulledChange | null> = [];
    for (let cursor = { generation: 1, afterSequence: 0 }; ;) {
      const result = await t.query(pull, { libraryId, syncKey: KEY, cursor, limit: 100 });
      changes.push(...result.changes);
      if (result.page.isDone) break;
      cursor = result.page.nextCursor;
    }
    return changes.filter((change) => change?.entityType === entityType &&
      (change.entityId ?? change.book?.id ?? change.link?.id ?? change.setting?.id) === id).at(-1);
  };
  return { t, libraryId, owner, work, link, pulled };
}

async function addShow(env: Awaited<ReturnType<typeof setup>>) {
  const { owner, libraryId } = env;
  await owner.mutation(createWork, { libraryId, id: SHOW, work: { medium: "show", title: "Harbour Lights", details: { format: "anime" } } });
  for (const [id, linkId, number] of [[EPISODE_ONE, LINK_ONE, 1], [EPISODE_TWO, LINK_TWO, 2]] as const) {
    await owner.mutation(createContained, { libraryId, parentId: SHOW, id, linkId, season: 1, number,
      work: { medium: "episode", title: `Episode ${number}` } });
  }
}

describe("editing every medium from the web", () => {
  beforeEach(() => { vi.stubEnv("LEAFLOGUE_SYNC_KEY", KEY); });

  it("adds and edits a film, and desktops pull both as web changes", async () => {
    const env = await setup();
    const { owner, libraryId, work, pulled } = env;
    await owner.mutation(createWork, { libraryId, id: FILM, work: {
      medium: "film", title: "The Long Tide", authors: ["Mara Quill"], releaseYear: 1999, details: { durationSeconds: 5400 },
    } });
    expect(await work(FILM)).toMatchObject({ medium: "film", title: "The Long Tide", releaseYear: 1999, details: { durationSeconds: 5400 } });

    const created = (await work(FILM))!;
    await owner.mutation(updateWorkMetadata, { libraryId, id: FILM, expectedRevision: created.revision, work: {
      medium: "film", title: "The Long Tide (Director's Cut)", authors: ["Mara Quill"], releaseYear: 2001,
      details: { version: "Director's Cut", credits: [{ name: "Ivo Lane", role: "Cast" }] },
    } });
    expect(await work(FILM)).toMatchObject({ title: "The Long Tide (Director's Cut)", releaseYear: 2001, details: { version: "Director's Cut" } });
    expect(await pulled("book", FILM)).toMatchObject({
      operation: "upsert", deviceId: WEB_DEVICE_ID,
      book: { title: "The Long Tide (Director's Cut)" }, work: { medium: "film", releaseYear: 2001 },
    });

    await expect(owner.mutation(updateWorkMetadata, { libraryId, id: FILM, expectedRevision: created.revision, work: {
      medium: "film", title: "Stale",
    } })).rejects.toThrow("changed elsewhere");
    await expect(owner.mutation(updateWorkMetadata, { libraryId, id: FILM, expectedRevision: (await work(FILM))!.revision, work: {
      medium: "game", title: "Not here",
    } })).rejects.toThrow("Change the medium");
  });

  it("moves a show with its episodes, as on the desktop", async () => {
    const env = await setup();
    const { owner, libraryId, work } = env;
    await addShow(env);
    expect((await work(SHOW))!.status).toBe("unread");

    const first = await owner.mutation(setWorkStatus, { libraryId, id: EPISODE_ONE, status: "finished", expectedRevision: (await work(EPISODE_ONE))!.revision }) as {
      changed: boolean; parent?: { workId: string; event: { status: string } };
    };
    expect(first).toMatchObject({ changed: true, parent: { workId: SHOW, event: { status: "reading" } } });
    expect((await work(SHOW))!.status).toBe("reading");

    await owner.mutation(setWorkStatus, { libraryId, id: EPISODE_TWO, status: "finished", expectedRevision: (await work(EPISODE_TWO))!.revision });
    expect((await work(SHOW))).toMatchObject({ status: "finished" });

    const cleared = await owner.mutation(setContainedStatus, { libraryId, parentId: SHOW, status: "unread" }) as { changed: number };
    expect(cleared.changed).toBe(2);
    expect((await work(EPISODE_ONE))!.status).toBe("unread");
    // Marking episodes not watched never reopens the show.
    expect((await work(SHOW))!.status).toBe("finished");

    await owner.mutation(setWorkStatus, { libraryId, id: SHOW, status: "reading", expectedRevision: (await work(SHOW))!.revision });
    await owner.mutation(setWorkStatus, { libraryId, id: SHOW, status: "finished", expectedRevision: (await work(SHOW))!.revision });
    expect((await work(EPISODE_TWO))!.status).toBe("finished");
    const events = await env.t.run((ctx) => ctx.db.query("readingStatusEvents").collect());
    expect(events.filter((event) => event.bookId === EPISODE_TWO).map(({ status }) => status)).toEqual(["finished", "unread", "finished"]);

    await expect(owner.mutation(setWorkStatus, { libraryId, id: SHOW, status: "paused", expectedRevision: 1 }))
      .rejects.toThrow();
  });

  it("links works, moves and removes links, and desktops pull the tombstone", async () => {
    const env = await setup();
    const { owner, libraryId, link, pulled } = env;
    await addShow(env);
    expect(await link(LINK_TWO)).toMatchObject({ kind: "contains", fromWorkId: SHOW, toWorkId: EPISODE_TWO, season: 1, number: 2 });

    await owner.mutation(updateLink, { libraryId, id: LINK_TWO, expectedRevision: (await link(LINK_TWO))!.revision,
      link: { kind: "contains", fromWorkId: SHOW, toWorkId: EPISODE_TWO, season: 2, number: 1 } });
    expect(await link(LINK_TWO)).toMatchObject({ season: 2, number: 1 });

    await owner.mutation(createWork, { libraryId, id: FILM, work: { medium: "film", title: "Harbour Lights: The Movie" } });
    await owner.mutation(createLink, { libraryId, id: ADAPTATION, link: { kind: "same-story", fromWorkId: SHOW, toWorkId: FILM } });
    await expect(owner.mutation(createLink, { libraryId, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      link: { kind: "same-story", fromWorkId: SHOW, toWorkId: FILM } })).rejects.toThrow("already linked");
    await expect(owner.mutation(createLink, { libraryId, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      link: { kind: "contains", fromWorkId: FILM, toWorkId: EPISODE_ONE } })).rejects.toThrow();

    await owner.mutation(deleteLink, { libraryId, id: ADAPTATION, expectedRevision: (await link(ADAPTATION))!.revision });
    expect((await link(ADAPTATION))!.deletedAt).toBeDefined();
    expect(await pulled("work-link", ADAPTATION)).toMatchObject({ operation: "tombstone", deviceId: WEB_DEVICE_ID });
  });

  it("pins only the work's own quotes", async () => {
    const env = await setup();
    const { owner, libraryId, work, pulled } = env;
    await owner.mutation(createWork, { libraryId, id: FILM, work: { medium: "film", title: "The Long Tide" } });
    await owner.mutation(createWork, { libraryId, id: BOOK, work: { medium: "book", title: "Saltwater" } });
    await owner.mutation(createHighlight, { libraryId, id: QUOTE, bookId: FILM, text: "The sea keeps what it is given.",
      location: { version: 1, kind: "time", at: 754, speaker: "Ada" } });
    expect(await env.t.run(async (ctx) => (await ctx.db.query("highlights").collect())[0]!.location))
      .toEqual({ version: 1, kind: "time", at: 754, speaker: "Ada" });

    await owner.mutation(pinQuote, { libraryId, workId: FILM, highlightId: QUOTE, expectedRevision: (await work(FILM))!.revision });
    expect((await work(FILM))!.pinnedHighlightId).toBe(QUOTE);
    expect(await pulled("book", FILM)).toMatchObject({ deviceId: WEB_DEVICE_ID, work: { pinnedHighlightId: QUOTE } });
    await expect(owner.mutation(pinQuote, { libraryId, workId: BOOK, highlightId: QUOTE, expectedRevision: (await work(BOOK))!.revision }))
      .rejects.toThrow("not in this work");

    await owner.mutation(pinQuote, { libraryId, workId: FILM, highlightId: null, expectedRevision: (await work(FILM))!.revision });
    expect((await work(FILM))!.pinnedHighlightId).toBeUndefined();
  });

  it("changes a medium after review, dropping what the new one cannot keep", async () => {
    const env = await setup();
    const { owner, libraryId, work, link } = env;
    await addShow(env);
    await owner.mutation(createHighlight, { libraryId, id: QUOTE, bookId: EPISODE_ONE, text: "Lights on the water.",
      location: { version: 1, kind: "time", at: 12 } });
    const preview = await owner.query(previewMediumChange, { libraryId, id: EPISODE_ONE, medium: "book" }) as {
      removedLinkIds: string[]; clearedQuoteLocations: string[]; resetsStatus: boolean; confirmationToken: string;
    };
    expect(preview).toMatchObject({ removedLinkIds: [LINK_ONE], clearedQuoteLocations: [QUOTE], resetsStatus: false });

    const before = (await work(EPISODE_ONE))!.revision;
    await expect(owner.mutation(changeMedium, { libraryId, id: EPISODE_ONE, medium: "book", expectedRevision: before, confirmationToken: "stale" }))
      .rejects.toThrow("review the medium change again");
    await owner.mutation(changeMedium, { libraryId, id: EPISODE_ONE, medium: "book", expectedRevision: before, confirmationToken: preview.confirmationToken });
    // A book is stored without a medium, as before there were others.
    expect((await work(EPISODE_ONE))!.medium).toBeUndefined();
    expect((await link(LINK_ONE))!.deletedAt).toBeDefined();
    expect((await env.t.run(async (ctx) => (await ctx.db.query("highlights").collect())[0]!)).location).toBeUndefined();
  });

  it("marks a long show's episodes a batch per call, moving the show once at the end", async () => {
    const env = await setup();
    const { owner, libraryId, work } = env;
    await owner.mutation(createWork, { libraryId, id: SHOW, work: { medium: "show", title: "Harbour Lights" } });
    const ids = Array.from({ length: 30 }, (_, index) => `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`);
    for (const [index, id] of ids.entries()) {
      await owner.mutation(createContained, { libraryId, parentId: SHOW, id, linkId: `${String(index).padStart(8, "0")}-0000-4000-8000-000000000001`,
        season: 1, number: index + 1, work: { medium: "episode", title: `Episode ${index + 1}` } });
    }
    const first = await owner.mutation(setContainedStatus, { libraryId, parentId: SHOW, status: "finished" }) as { changed: number; more: boolean };
    expect(first).toEqual({ changed: 25, more: true });
    expect((await work(SHOW))!.status).toBe("unread");
    const rest = await owner.mutation(setContainedStatus, { libraryId, parentId: SHOW, status: "finished", markedBefore: true });
    expect(rest).toEqual({ changed: 5, more: false });
    expect((await work(SHOW))!.status).toBe("finished");

    await owner.mutation(setContainedStatus, { libraryId, parentId: SHOW, status: "unread" });
    await owner.mutation(setContainedStatus, { libraryId, parentId: SHOW, status: "unread", markedBefore: true });
    await owner.mutation(setWorkStatus, { libraryId, id: SHOW, status: "reading", expectedRevision: (await work(SHOW))!.revision });
    const watched = await owner.mutation(setWorkStatus, { libraryId, id: SHOW, status: "finished", expectedRevision: (await work(SHOW))!.revision });
    expect(watched).toMatchObject({ changed: true, episodesRemaining: true });
  });

  it("starts a song's history when it becomes a book, and links no archived work", async () => {
    const env = await setup();
    const { owner, libraryId, work } = env;
    await owner.mutation(createWork, { libraryId, id: FILM, work: { medium: "recording", title: "Tidal" } });
    const preview = await owner.query(previewMediumChange, { libraryId, id: FILM, medium: "book" }) as { confirmationToken: string };
    await owner.mutation(changeMedium, { libraryId, id: FILM, medium: "book", expectedRevision: (await work(FILM))!.revision, confirmationToken: preview.confirmationToken });
    const events = await env.t.run((ctx) => ctx.db.query("readingStatusEvents").collect());
    expect(events.map(({ bookId, status }) => ({ bookId, status }))).toEqual([{ bookId: FILM, status: "unread" }]);

    await owner.mutation(createWork, { libraryId, id: SHOW, work: { medium: "show", title: "Harbour Lights" } });
    await env.t.run(async (ctx) => {
      const show = (await ctx.db.query("books").withIndex("by_library_and_id", (q) => q.eq("libraryId", libraryId).eq("id", SHOW)).unique())!;
      await ctx.db.patch(show._id, { archived: true });
    });
    await expect(owner.mutation(createContained, { libraryId, parentId: SHOW, id: EPISODE_ONE, linkId: LINK_ONE, work: { medium: "episode", title: "Pilot" } }))
      .rejects.toThrow("Restore the archived work");
    expect(await work(EPISODE_ONE)).toBeNull();
  });

  it("chooses the daily quote's media, refusing a stale choice", async () => {
    const env = await setup();
    const { owner, libraryId, pulled } = env;
    expect(await owner.mutation(setDailyMedia, { libraryId, media: ["film", "book"], expectedRevision: 0 }))
      .toEqual({ media: ["book", "film"], revision: 1 });
    await expect(owner.mutation(setDailyMedia, { libraryId, media: ["book"], expectedRevision: 0 })).rejects.toThrow("changed elsewhere");
    expect(await pulled("setting", "785ca8aa-f932-4861-8c2f-5c600575e904")).toMatchObject({
      deviceId: WEB_DEVICE_ID, setting: { key: "daily.media", value: ["book", "film"] },
    });
  });

  it("keeps everyone but the library's editors out", async () => {
    const env = await setup();
    const stranger = env.t.withIdentity({ tokenIdentifier: STRANGER });
    await expect(stranger.mutation(createWork, { libraryId: env.libraryId, id: FILM, work: { medium: "film", title: "Nope" } }))
      .rejects.toThrow("LEAFLOGUE_ACCESS_DENIED");
    await expect(stranger.query(previewMediumChange, { libraryId: env.libraryId, id: FILM, medium: "book" }))
      .rejects.toThrow("LEAFLOGUE_ACCESS_DENIED");
  });
});
