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

  it("offers every medium's daily quote, and leaves changes to the desktop", async () => {
    const works = convex().works;
    expect((await works.getDailyMedia()).media).toEqual(["book", "film", "show", "episode", "album", "recording", "game"]);
    expect(await works.listLinks(FILM)).toEqual({ items: [], hasMore: false });
    await expect(works.setStatus({ id: FILM, status: "finished", expectedRevision: 1 })).rejects.toThrow("desktop");
    await expect(works.pinQuote({ workId: FILM, highlightId: null, expectedRevision: 1 })).rejects.toThrow("desktop");
  });
});

describe("works on apps/server", () => {
  it("still reads books only, and keeps the daily quote to books", async () => {
    transport.on("browse:books", () => [book]).on("browse:highlights", () => ({ page: [], isDone: true, continueCursor: "" }));
    const web = server();
    expect((await web.works.list()).items.map(({ medium }) => medium)).toEqual(["book"]);
    expect(await web.library.listHighlights({ medium: "film" })).toEqual({ entries: [], hasMore: false });
    expect((await web.works.getDailyMedia()).media).toEqual(["book"]);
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
});
