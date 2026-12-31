/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it } from "vitest";
import type { BookId, CollectionId, HighlightId, TagId } from "@leaflogue/contracts";
import { LibraryClient } from "./client";
import { FakeTransport } from "./fake-transport";
import { librarySnapshot } from "./snapshot";
import { createWebBridge } from "./web-bridge";
import { toWork, type WirePassage, type WireShelfBook } from "./wire";

const LIBRARY = "library-1";
const BOOK = "11111111-1111-4111-8111-111111111111" as BookId;
const FILM = "22222222-2222-4222-8222-222222222222" as BookId;
const EPISODE = "33333333-3333-4333-8333-333333333333" as BookId;
const TIME = { version: 1, kind: "time", at: 754, speaker: "Hirayama" } as const;

const shelfRow = (extra: Partial<WireShelfBook>): WireShelfBook => ({
  id: BOOK, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false,
  highlightCount: 1, collectionIds: [], tagIds: [], revision: 1, createdAt: 1, updatedAt: 2, ...extra,
});
const book = shelfRow({ series: "Standalone", isbn13: "9781526622426", collectionIds: ["c1" as CollectionId] });
const film = shelfRow({
  id: FILM, title: "Perfect Days", authors: ["Wim Wenders"], status: "finished", completedOn: "2024-05-01",
  medium: "film", releaseYear: 2023, details: { durationSeconds: 7_440 }, highlightCount: 2, tagIds: ["t1" as TagId],
});
// An episode is written with a status on the backend, but has none of its own.
const episode = shelfRow({ id: EPISODE, title: "Pilot", authors: [], status: "unread", medium: "episode", details: {} });

function quote(n: number, extra: Partial<WirePassage> = {}): WirePassage {
  return {
    id: `h${n}` as HighlightId, bookId: FILM, bookTitle: "Perfect Days", bookAuthors: ["Wim Wenders"], medium: "film",
    text: `Quote ${n}`, location: TIME, imported: false, importedVersion: null, notes: [], tags: [],
    revision: 1, createdAt: n, updatedAt: n, ...extra,
  };
}

let transport: FakeTransport;
const convex = () => createWebBridge({ transport, libraryId: LIBRARY, host: { kind: "web", backend: "convex" }, signOut: async () => undefined });
const server = () => createWebBridge({ transport, libraryId: LIBRARY, host: { kind: "web", backend: "server" }, signOut: async () => undefined });

beforeEach(() => {
  transport = new FakeTransport();
});

describe("toWork", () => {
  it("keeps a book's fields and gives it the book medium", () => {
    expect(toWork(book)).toEqual({
      id: BOOK, title: "Piranesi", authors: ["Susanna Clarke"], series: "Standalone", isbn13: "9781526622426", status: "reading",
      archived: false, createdAt: 1, updatedAt: 2, revision: 1, highlightCount: 1, medium: "book", details: {},
    });
  });

  it("names another medium with its year and details, without book-only fields", () => {
    expect(toWork({ ...film, series: "Never shown", publisher: "Nor this" })).toEqual({
      id: FILM, title: "Perfect Days", authors: ["Wim Wenders"], status: "finished", completedOn: "2024-05-01", archived: false,
      createdAt: 1, updatedAt: 2, revision: 1, highlightCount: 2, medium: "film", releaseYear: 2023, details: { durationSeconds: 7_440 },
    });
  });

  it("gives an episode its watched status and leaves a song without one", () => {
    expect(toWork(episode)).toMatchObject({ medium: "episode", details: {}, status: "unread" });
    const song = toWork({ ...episode, medium: "recording" });
    expect(song).toMatchObject({ medium: "recording" });
    expect(song).not.toHaveProperty("status");
  });
});

describe("works on Convex", () => {
  it("lists every medium from one read, filters by medium, and pages", async () => {
    transport.on("browse:works", () => [book, film, episode]);
    const works = convex().works;
    expect((await works.list()).items.map(({ id, medium }) => [id, medium])).toEqual([[BOOK, "book"], [FILM, "film"], [EPISODE, "episode"]]);
    expect((await works.list({ medium: "film" })).items.map(({ id }) => id)).toEqual([FILM]);
    expect(await works.list({ limit: 1, offset: 1 })).toMatchObject({ items: [{ id: FILM }], hasMore: true });
    expect(transport.called("browse:works")[0]?.args).toEqual({ libraryId: LIBRARY });
  });

  it("asks for archived works only when the shelf wants them", async () => {
    transport.on("browse:works", () => [{ ...film, archived: true }]);
    await convex().works.list({ includeArchived: true });
    expect(transport.called("browse:works")[0]?.args).toEqual({ libraryId: LIBRARY, includeArchived: true });
  });

  it("opens one work, and its quotes and reflections with their places", async () => {
    transport
      .on("browse:work", (args) => args.workId === FILM ? film : null)
      .on("reading:listHighlights", () => ({ page: [{ id: "h1", bookId: FILM, text: "Next time is next time.", location: TIME, archived: false, revision: 1, createdAt: 5, updatedAt: 5 }], isDone: true, continueCursor: "" }))
      .on("reading:listNotes", () => ({ page: [{ id: "n1", bookId: FILM, markdown: "On routine", origin: "reader", revision: 1, createdAt: 6, updatedAt: 6 }], isDone: true, continueCursor: "" }));
    const works = convex().works;
    expect(await works.get(FILM)).toMatchObject({ id: FILM, medium: "film", releaseYear: 2023 });
    // One work needs no pages of quotes.
    expect(transport.called("reading:listHighlights")).toEqual([]);
    const contents = await works.getContents(FILM);
    expect(contents?.work).toMatchObject({ id: FILM, medium: "film", highlightCount: 1 });
    expect(contents?.highlights).toEqual([expect.objectContaining({ id: "h1", location: TIME })]);
    expect(contents?.standaloneNotes.map(({ id }) => id)).toEqual(["n1"]);
    expect(await works.get(BOOK)).toBeUndefined();
  });

  it("reads quotes of one medium or every medium, with each quote's medium and place", async () => {
    const reads: Record<string, unknown>[] = [];
    transport.on("browse:highlights", (args) => { reads.push(args); return { page: [quote(1)], isDone: true, continueCursor: "end" }; });
    const library = convex().library;
    const films = await library.listHighlights({ medium: "film" });
    expect(films.entries[0]).toMatchObject({ id: "h1", medium: "film", location: TIME, bookTitle: "Perfect Days" });
    await library.listHighlights({ medium: "any", search: "next" });
    await library.listHighlights({ medium: "book" });
    await library.listHighlights({ bookId: FILM, medium: "any" });
    expect(reads.map((args) => args.medium)).toEqual(["film", "any", undefined, undefined]);
    expect(reads[1]).toMatchObject({ search: "next" });
    expect(reads[3]).toMatchObject({ bookId: FILM });
  });

  it("finds a film's collections and tags on the shelf of every work", async () => {
    transport.on("browse:works", () => [book, film]).on("browse:work", () => ({ ...film, id: EPISODE, archived: true }));
    const organization = convex().organization;
    expect(await organization.getBook(FILM)).toEqual({ bookId: FILM, collectionIds: [], tagIds: ["t1"], highlightTags: [] });
    expect(await organization.getBook(EPISODE)).toMatchObject({ bookId: EPISODE, tagIds: ["t1"] });
    expect(transport.called("browse:books")).toEqual([]);
  });

  it("lists every work's organization, archived ones too, in one read", async () => {
    transport.on("browse:works", () => [book, { ...film, archived: true }]);
    expect(await convex().organization.listBooks?.()).toEqual([
      { bookId: BOOK, collectionIds: book.collectionIds, tagIds: book.tagIds, highlightTags: [] },
      { bookId: FILM, collectionIds: [], tagIds: ["t1"], highlightTags: [] },
    ]);
    expect(transport.called("browse:works").map(({ args }) => args)).toEqual([{ libraryId: LIBRARY, includeArchived: true }]);
    expect("listBooks" in server().organization).toBe(false);
  });

  it("reads the synced daily-media choice and a work's links", async () => {
    const link = (id: string, toWorkId: BookId, number: number) => ({ id, kind: "contains", fromWorkId: FILM, toWorkId, season: 1, number, createdAt: 1, updatedAt: 1, revision: 1 });
    transport
      .on("browse:dailyMedia", () => ({ media: ["film", "game"], revision: 3 }))
      .on("browse:workLinks", (args) => args.workId === FILM ? [link("l1", EPISODE, 1), link("l2", BOOK, 2)] : []);
    const works = convex().works;
    expect(await works.getDailyMedia()).toEqual({ media: ["film", "game"], revision: 3 });
    expect(await works.listLinks(FILM)).toEqual({ items: [expect.objectContaining({ id: "l1" }), expect.objectContaining({ id: "l2" })], hasMore: false });
    expect(await works.listLinks(FILM, { limit: 1 })).toEqual({ items: [expect.objectContaining({ id: "l1", toWorkId: EPISODE })], hasMore: true });
    expect(await works.listLinks(FILM, { offset: 1, limit: 1 })).toEqual({ items: [expect.objectContaining({ id: "l2" })], hasMore: false });
    expect(transport.called("browse:workLinks")[0]?.args).toEqual({ libraryId: LIBRARY, workId: FILM });
  });

  it("changes every medium on Convex and reads back what was saved", async () => {
    let saved = film;
    let made: WireShelfBook | undefined;
    const links: Array<Record<string, unknown>> = [];
    transport
      .on("browse:work", (args) => args.workId === FILM ? saved : args.workId === EPISODE ? episode : args.workId === made?.id ? made : null)
      .on("browse:workLinks", () => links)
      .on("webWorks:createWork", (args) => { made = { ...film, id: args.id as BookId, title: "Paterson" }; return null; })
      .on("webWorks:updateWorkMetadata", () => { saved = { ...saved, title: "Perfect Days (2023)", revision: 2 }; return null; })
      .on("webWorks:setWorkStatus", () => ({ changed: true, event: { id: "e1", bookId: EPISODE, status: "finished", source: "reader", changedAt: 5, bookRevision: 2 },
        parent: { workId: FILM, event: { id: "e2", bookId: FILM, status: "reading", source: "reader", changedAt: 5, bookRevision: 2 } } }))
      .on("webWorks:createLink", (args) => {
        links.push({ ...(args.link as object), id: args.id, createdAt: 1, updatedAt: 1, revision: 1 });
        return null;
      })
      .on("webWorks:previewMediumChange", () => ({ clearedFields: [], clearedQuoteLocations: ["h1"], removedLinkIds: [], resetsStatus: false, confirmationToken: "t" }))
      .on("webWorks:setDailyMedia", (args) => ({ media: args.media, revision: 4 }));
    const works = convex().works;

    const created = await works.create({ medium: "film", title: "Paterson" });
    expect(created).toMatchObject({ title: "Paterson", medium: "film" });
    expect(transport.called("webWorks:createWork")[0]?.args).toEqual({ libraryId: LIBRARY, id: created.id, work: { medium: "film", title: "Paterson" } });

    expect(await works.updateMetadata({ id: FILM, expectedRevision: 1, medium: "film", title: "Perfect Days (2023)" }))
      .toMatchObject({ title: "Perfect Days (2023)", revision: 2 });
    expect(transport.called("webWorks:updateWorkMetadata")[0]?.args).toEqual({
      libraryId: LIBRARY, id: FILM, expectedRevision: 1, work: { medium: "film", title: "Perfect Days (2023)" },
    });

    const status = await works.setStatus({ id: EPISODE, status: "finished", expectedRevision: 1 });
    expect(status).toMatchObject({ changed: true, work: { id: EPISODE }, event: { id: "e1" }, parent: { work: { id: FILM }, event: { status: "reading" } } });

    const link = await works.createLink({ kind: "sequel", fromWorkId: FILM, toWorkId: BOOK });
    expect(link).toMatchObject({ kind: "sequel", fromWorkId: FILM, toWorkId: BOOK, revision: 1 });

    expect(await works.previewMediumChange(FILM, "show")).toMatchObject({
      work: { id: FILM }, medium: "show", clearedQuoteLocations: ["h1"], requiresReaderDetach: false, detachedImportSourceIds: [], confirmationToken: "t",
    });
    expect(await works.setDailyMedia(["film"], 3)).toEqual({ media: ["film"], revision: 4 });
  });

  it("marks a long show's episodes a batch per call until none are left", async () => {
    const batches = [{ changed: 25, more: true }, { changed: 5, more: false }];
    transport.on("browse:work", () => film).on("webWorks:setContainedStatus", () => batches.shift());
    expect(await convex().works.setContainedStatus!({ parentId: FILM, status: "finished" })).toMatchObject({ changed: 30, parent: { id: FILM } });
    expect(transport.called("webWorks:setContainedStatus").map(({ args }) => args.markedBefore)).toEqual([false, true]);
  });
});

describe("reflections on Convex", () => {
  const reflection = (n: number, medium?: string) => ({
    id: `n${n}`, bookId: FILM, markdown: `Reflection ${n}`, origin: "reader", createdAt: 100 - n, updatedAt: 100 - n, revision: 1,
    bookTitle: "Perfect Days", authors: ["Wim Wenders"], ...(medium ? { medium } : {}),
  });

  it("lists reflections on every work, newest first, reading pages of the backend only as far as asked", async () => {
    const pages = [[reflection(1, "film"), reflection(2, "film")], [reflection(3)], [reflection(4)]];
    transport.on("browse:reflections", (args) => {
      const index = args.paginationOpts && (args.paginationOpts as { cursor: string | null }).cursor === null ? 0 : Number((args.paginationOpts as { cursor: string }).cursor);
      return { page: pages[index], isDone: index === pages.length - 1, continueCursor: String(index + 1) };
    });
    const library = convex().library;
    expect("listReflections" in library).toBe(true);
    const first = await library.listReflections!({ medium: "any", offset: 0, limit: 2 });
    expect(first).toMatchObject({ entries: [{ id: "n1", medium: "film", bookTitle: "Perfect Days" }, { id: "n2" }], hasMore: true });
    expect(transport.called("browse:reflections").map(({ args }) => args)).toEqual([
      { libraryId: LIBRARY, medium: "any", paginationOpts: { numItems: 50, cursor: null } },
      { libraryId: LIBRARY, medium: "any", paginationOpts: { numItems: 50, cursor: "1" } },
    ]);
    // The next page carries on from the pages already read.
    expect(await library.listReflections!({ medium: "any", offset: 2, limit: 2 })).toMatchObject({ entries: [{ id: "n3" }, { id: "n4" }], hasMore: false });
    expect(transport.called("browse:reflections")).toHaveLength(3);
    await expect(library.listReflections!({ limit: 500 })).rejects.toThrow("invalid");
  });

  it("is left out where the backend holds books only", () => {
    expect("listReflections" in server().library).toBe(false);
  });
});

describe("works on apps/server", () => {
  it("still reads books only, and keeps the daily quote to books", async () => {
    transport.on("browse:books", () => [book]).on("browse:highlights", () => ({ page: [], isDone: true, continueCursor: "" }));
    const web = server();
    expect((await web.works.list()).items.map(({ medium }) => medium)).toEqual(["book"]);
    expect(await web.library.listHighlights({ medium: "film" })).toEqual({ entries: [], hasMore: false });
    expect((await web.works.getDailyMedia()).media).toEqual(["book"]);
    await expect(web.works.createLink({ kind: "sequel", fromWorkId: FILM, toWorkId: BOOK })).rejects.toThrow("desktop");
    await expect(web.works.pinQuote({ workId: FILM, highlightId: null, expectedRevision: 1 })).rejects.toThrow("desktop");
    expect("setContainedStatus" in web.works).toBe(false);
    expect(transport.called("browse:works")).toEqual([]);
  });
});

describe("the library snapshot", () => {
  it("keeps books under books and other media under works, as the desktop's export does", async () => {
    transport.on("browse:exportPage", (args) => {
      switch (args.table) {
        case "books": return { records: [book, film, { ...episode, deletedAt: 9 }], isDone: true, continueCursor: "" };
        case "highlights": return { records: [{ id: "h1", bookId: FILM, text: "Quote", location: TIME, archived: false, revision: 1, createdAt: 1, updatedAt: 1 }], isDone: true, continueCursor: "" };
        default: return { records: [], isDone: true, continueCursor: "" };
      }
    });
    const snapshot = await librarySnapshot(new LibraryClient(transport, LIBRARY));
    expect(snapshot.books.map(({ book: entry }) => entry.id)).toEqual([BOOK]);
    expect(snapshot.works.map(({ work }) => [work.id, work.medium, work.highlightCount])).toEqual([[FILM, "film", 1]]);
    expect(snapshot.works[0]?.highlights[0]?.location).toEqual(TIME);
  });

  it("reads Convex's links, reflection memberships and daily-media choice", async () => {
    const reflectionNote = { id: "n1", bookId: FILM, markdown: "On routine", origin: "reader", revision: 2, createdAt: 1, updatedAt: 1 };
    const live = { id: "l1", kind: "contains", fromWorkId: FILM, toWorkId: BOOK, createdAt: 1, updatedAt: 1, revision: 1 };
    transport.on("browse:exportPage", (args) => {
      const records: Record<string, unknown[]> = {
        books: [book, film, { ...episode, deletedAt: 9 }],
        notes: [reflectionNote, { ...reflectionNote, id: "n2" }],
        workLinks: [live, { ...live, id: "l2", toWorkId: EPISODE }, { ...live, id: "l3", deletedAt: 5 }],
        noteTags: [{ noteId: "n1", tagId: "t1" }],
        threadNotes: [{ noteId: "n1", threadId: "th1" }],
        librarySettings: [{ id: "s", key: "daily.media", value: ["film"], revision: 1 }],
      };
      return { records: records[String(args.table)] ?? [], isDone: true, continueCursor: "" };
    });
    const snapshot = await librarySnapshot(new LibraryClient(transport, LIBRARY));
    // A link to a deleted work, or a deleted link, is left out.
    expect(snapshot.workLinks.map(({ id }) => id)).toEqual(["l1"]);
    expect(snapshot.noteMemberships).toEqual([{ workId: FILM, noteId: "n1", revision: 2, tagIds: ["t1"], threadIds: ["th1"] }]);
    expect(snapshot.dailyMedia).toEqual({ media: ["film"] });
  });

  it("computes Convex's statistics from every export page", async () => {
    transport.on("browse:exportPage", (args) => {
      const cursor = (args.paginationOpts as { cursor: string | null }).cursor;
      const row = { bookId: BOOK, archived: false, revision: 1, createdAt: 1, updatedAt: 1 };
      switch (args.table) {
        case "books": return { records: [{ ...book, status: "finished", completedOn: "2025-03-01" }], isDone: true, continueCursor: "1" };
        case "highlights": return cursor === null
          ? { records: [{ ...row, id: "h1", text: "One" }], isDone: false, continueCursor: "1" }
          : { records: [{ ...row, id: "h2", text: "Two", deletedAt: 3 }], isDone: true, continueCursor: "2" };
        default: return { records: [], isDone: true, continueCursor: "0" };
      }
    });
    const statistics = await convex().statistics.get();
    expect(statistics.totals).toMatchObject({ books: 1, finished: 1, highlights: 1 });
    expect(transport.called("browse:exportPage").filter(({ args }) => args.table === "highlights")).toHaveLength(2);
    expect(statistics.media.scopes.book?.all.recent.map(({ text }) => text)).toEqual(["One"]);
    expect(statistics.media.media).toEqual(["book"]);
    expect(statistics.media.gaps).toEqual([]);
    expect(statistics.media.scopes.all?.all.quotes).toBe(1);
  });
});
