import { describe, expect, it } from "vitest";
import type { BookId, HighlightId, MediaStatistics, Thread, ThreadId, Work, WorkId, WorkLink } from "@leaflogue/contracts";
import { describeToolCall, LIBRARY_TOOLS, proposalCollector, type ToolReader } from "./index";

/*
 * The tools over a reader that answers later, as a server does: nothing here
 * is the desktop's database, only the repository contract's reads.
 */

const ids = {
  show: "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b",
  episode: "7e6d5c4b-3a29-4180-8f7e-6d5c4b3a2918",
  book: "3c2b1a09-8f7e-4d6c-a5b4-c3d2e1f0a9b8",
  quote: "1e2d3c4b-5a69-4788-9a6b-5c4d3e2f1a0b",
  thread: "2f3e4d5c-6b7a-4899-8a7b-6c5d4e3f2a1b",
} as const;

const work = (id: string, medium: Work["medium"], title: string, status?: Work["status"]) =>
  ({ id, medium, title, authors: ["Someone"], details: {}, archived: false, highlightCount: 0, createdAt: 0, updatedAt: 0, revision: 1, ...(status ? { status } : {}) }) as unknown as Work;

const works = [work(ids.show, "show", "Mushishi", "reading"), work(ids.episode, "episode", "The Green Seat", "finished"), work(ids.book, "book", "Piranesi", "paused")];
const contains = { id: "x", kind: "contains", fromWorkId: ids.show, toWorkId: ids.episode, season: 1, number: 1 } as unknown as WorkLink;
const threads = [{ id: ids.thread, name: "Light", passageCount: 1, createdAt: 0, updatedAt: 0, revision: 1 }] as unknown as Thread[];
const statistics = { media: ["show"], gaps: [], scopes: { all: { year: { quotes: 3, reflections: 1, works: 1, finished: [{ medium: "show", count: 1 }], topWorks: [], voices: [], coverage: [] } } } } as unknown as MediaStatistics;

/** Every read resolves on a later turn, as a network read would. */
const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 0));
const reader: ToolReader = {
  listBooks: () => later([]),
  getBook: () => later(undefined),
  listHighlights: () => later({ entries: [], hasMore: false } as never),
  listThreads: () => later(threads),
  getThread: (id) => later(id === ids.thread ? { thread: threads[0]!, passages: [] } as never : undefined),
  listTags: () => later([]),
  listAllWorks: (query) => later(works.filter((item) => !query?.medium || item.medium === query.medium)),
  getWork: (id) => later(works.find((item) => item.id === id)),
  listWorkLinks: (id) => later({ items: [contains].filter((link) => link.fromWorkId === id || link.toWorkId === id), hasMore: false } as never),
  listStandaloneNotes: () => later([]),
  getQuote: (id) => later(id === ids.quote ? { id: id as HighlightId, bookId: ids.book as BookId, bookTitle: "Piranesi", medium: "book" as const, text: "The Beauty of the House", revision: 2 } : undefined),
  mediaStatistics: () => later(statistics),
};

const run = async (name: string, args: object, session = proposalCollector()) =>
  await LIBRARY_TOOLS.find((tool) => tool.name === name)!.run(reader, args, session) as Record<string, unknown>;

describe("the library tools over any repository", () => {
  it("reads works, their contents and statistics from a reader that answers later", async () => {
    const session = proposalCollector();
    const paused = await run("list_works", { status: "paused" }, session);
    expect((paused.works as { title: string }[]).map(({ title }) => title)).toEqual(["Piranesi"]);
    // The card link stays with the app: the reply names the work as [[Piranesi]].
    expect(paused.works).not.toEqual(expect.arrayContaining([expect.objectContaining({ card: expect.anything() })]));
    expect(await run("get_work", { workId: ids.show })).toMatchObject({ contains: [{ workId: ids.episode, title: "The Green Seat", season: 1, number: 1 }] });
    expect(await run("get_work", { workId: ids.episode })).toMatchObject({ partOf: [{ workId: ids.show, title: "Mushishi" }] });
    expect(await run("get_statistics", {}, session)).toMatchObject({ quotes: 3, finished: { total: 1 } });
    expect(session.named()[0]).toEqual({ title: "Piranesi", link: `leaflogue://work/${ids.book}`, medium: "book", kind: "Book" });
    expect(session.named().at(-1)).toEqual({ title: "Statistics", link: "leaflogue://stats/year" });
  });

  it("suggests from what it read, and names each step by title", async () => {
    const session = proposalCollector();
    expect(await run("propose_add_to_thread", { highlightIds: [ids.quote], threadId: ids.thread, threadName: "Light" }, session)).toMatchObject({ proposed: true });
    expect(session.cards()[0]!.proposal).toEqual({ kind: "add_to_thread", bookId: ids.book, highlightId: ids.quote, highlightRevision: 2, excerpt: "The Beauty of the House", threadId: ids.thread, threadName: "Light" });
    expect(await describeToolCall(reader, "get_work", { workId: ids.book as WorkId })).toBe("Read about Piranesi");
    expect(await describeToolCall(reader, "get_thread", { threadId: ids.thread as ThreadId })).toBe("Read the thread “Light”");
  });

  it("leaves a step unnamed when the read behind its name fails", async () => {
    const failing: ToolReader = { ...reader, getWork: () => Promise.reject(new Error("offline")) };
    expect(await describeToolCall(failing, "get_work", { workId: ids.book })).toBe("Read a work's details");
  });
});
