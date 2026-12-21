import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { mediaStatistics } from "@leaflogue/domain";
import { allowedTools, describeToolCall, LIBRARY_TOOLS, proposalCollector, readableSourceLocation, type NamedCard, type ToolSession } from "@leaflogue/library-tools";
import { createLibraryExport } from "./library-export";
import { localToolReader } from "./local-tool-reader";
import { createLocalMcpServer } from "./mcp-server";
import { createAssistantSession, readAssistantSession } from "./assistant-session";

/*
 * The shared library tools over the desktop's own library, as its MCP server
 * and Assistant run them.
 */

const run = async (library: LocalLibrary, name: string, args: object, session: ToolSession = proposalCollector()) =>
  await LIBRARY_TOOLS.find((tool) => tool.name === name)!.run(library, args, session) as Record<string, unknown>;

describe("library tools", () => {
  it("tells the Assistant what the reader is looking at, and suggests changes without making them", async () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const quote = library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation." });
    const session = proposalCollector({ page: "work", work: { id: film.id, title: "Arrival", medium: "film" }, quoteId: quote.id });
    expect(await run(library, "get_app_state", {}, session)).toEqual({ page: "work", work: { id: film.id, title: "Arrival", medium: "film" }, quoteId: quote.id });

    expect(await run(library, "propose_set_status", { workId: film.id, status: "finished" }, session)).toMatchObject({ proposed: true, id: "proposal-1" });
    expect(await run(library, "propose_add_to_thread", { highlightIds: [quote.id], threadName: "Language" }, session)).toMatchObject({ proposed: true });
    expect(await run(library, "propose_keep_quote", { workId: film.id, text: "Now is now.", reflection: "Hirayama's rule." }, session)).toMatchObject({ proposed: true });
    expect(session.cards().map(({ proposal }) => proposal)).toEqual([
      { kind: "set_status", workId: film.id, workTitle: "Arrival", medium: "film", status: "finished" },
      { kind: "add_to_thread", bookId: film.id, highlightId: quote.id, highlightRevision: quote.revision, excerpt: "Language is the foundation of civilisation.", threadName: "Language" },
      { kind: "keep_quote", workId: film.id, workTitle: "Arrival", text: "Now is now.", reflection: "Hirayama's rule." },
    ]);
    // Nothing was written: the film keeps its status, no thread exists, the quote stands alone.
    expect(library.getWork(film.id)?.status).toBe("unread");
    expect(library.listThreads()).toEqual([]);
    expect(library.listHighlights({ bookId: film.id }).entries).toHaveLength(1);
  });

  it("suggests a new thread with every quote for it on one card", async () => {
    using library = new LocalLibrary(":memory:");
    const book = library.createWork({ medium: "book", title: "White Nights" });
    const first = library.createHighlight({ bookId: book.id, text: "A few brotherly words." });
    const second = library.createHighlight({ bookId: book.id, text: "Somewhere he can go." });
    const session = proposalCollector();
    await run(library, "propose_add_to_thread", { highlightIds: [first.id, second.id, first.id, "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41"], threadName: "The need to be seen" }, session);
    expect(session.cards().map(({ proposal }) => proposal)).toEqual([{
      kind: "add_to_thread", bookId: book.id, highlightId: first.id, highlightRevision: first.revision, excerpt: "A few brotherly words.", threadName: "The need to be seen",
      also: [{ bookId: book.id, highlightId: second.id, highlightRevision: second.revision, excerpt: "Somewhere he can go." }],
    }]);
    expect(await describeToolCall(library, "propose_add_to_thread", { highlightIds: [first.id, second.id], threadName: "The need to be seen" })).toBe("Suggested adding 2 quotes to “The need to be seen”");
  });

  it("refuses suggestions about things that are not there, and outside the app", async () => {
    using library = new LocalLibrary(":memory:");
    const song = library.createWork({ medium: "recording", title: "Pyramid Song" });
    expect(await run(library, "propose_set_status", { workId: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41", status: "finished" })).toEqual({ notFound: true });
    // A song keeps no status of its own.
    expect(await run(library, "propose_set_status", { workId: song.id, status: "finished" })).toHaveProperty("error");
    expect(await LIBRARY_TOOLS.find((tool) => tool.name === "propose_open")!.run(library, { workId: song.id }, undefined)).toHaveProperty("error");
  });
});

describe("what the reader allows", () => {
  it("offers only the tools the reader's switches allow", () => {
    const names = (permissions: Parameters<typeof allowedTools>[0]) => allowedTools(permissions).map((tool) => tool.name);
    expect(names({ library: true, appState: false, suggestions: false })).not.toContain("get_app_state");
    expect(names({ library: true, appState: false, suggestions: false }).some((name) => name.startsWith("propose_"))).toBe(false);
    expect(names({ library: false, appState: true, suggestions: false })).toEqual(["get_app_state"]);
    expect(names({ library: false, appState: false, suggestions: true }).every((name) => name.startsWith("propose_"))).toBe(true);
  });

  it("gives a session only what the app recorded the reader allowing", () => {
    const root = mkdtempSync(join(tmpdir(), "leaflogue-sessions-"));
    try {
      const made = createAssistantSession({ root, appState: { page: "library" }, permissions: { library: true, appState: false, suggestions: false }, mcp: { command: "x", args: [] } });
      const id = made.mcp.args.at(-1)!.split("=")[1]!;
      const assistant = readAssistantSession(root, id)!;
      expect(assistant.permissions).toEqual({ library: true, appState: false, suggestions: false });
      expect(assistant.session.appState).toBeUndefined();
      expect(() => assistant.session.propose({ kind: "open", workId: "x" as never, workTitle: "x", medium: "film" })).toThrow("switched off");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("the app's own Assistant through a subscription CLI", () => {
  it("adds the reader's view and suggestions only for a live session the app made, found by name", async () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-mcp-session-"));
    const root = join(directory, "assistant-sessions");
    const file = join(directory, "library.sqlite");
    const library = new LocalLibrary(file);
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.close();
    try {
      const appState = { page: "work", work: { id: film.id, title: "Arrival", medium: "film" as const } };
      const made = createAssistantSession({ root, appState, permissions: { library: true, appState: true, suggestions: true }, mcp: { command: "x", args: [] } });
      const id = made.mcp.args.at(-1)!.split("=")[1]!;
      // A path, a folder made elsewhere or a stale session is no session.
      const elsewhere = mkdtempSync(join(tmpdir(), "session-"));
      writeFileSync(join(elsewhere, "app-state.json"), JSON.stringify({ expiresAt: Date.now() + 60_000, appState, permissions: { library: true, appState: true, suggestions: true } }));
      expect(readAssistantSession(root, elsewhere)).toBeUndefined();
      expect(readAssistantSession(root, `../${id}`)).toBeUndefined();
      expect(readAssistantSession(root, id, () => Date.now() + 11 * 60_000)).toBeUndefined();
      rmSync(elsewhere, { recursive: true, force: true });

      // MCP for outside agents stays off; the session works regardless, and adds its own tools.
      const server = createLocalMcpServer(file, join(directory, "access.json"), "0.1.0", readAssistantSession(root, id));
      const client = new Client({ name: "leaflogue-test", version: "1" });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport); await client.connect(clientTransport);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(["get_app_state", "propose_set_status", "list_works"]));
      expect(JSON.stringify(await client.callTool({ name: "get_app_state", arguments: {} }))).toContain("Arrival");
      expect((await client.callTool({ name: "propose_set_status", arguments: { workId: film.id, status: "finished" } })).isError).not.toBe(true);
      expect(made.proposals()).toEqual([{ id: "proposal-1", proposal: { kind: "set_status", workId: film.id, workTitle: "Arrival", medium: "film", status: "finished" } }]);
      // Each call is written down for the reader's view of the answer's steps, by name.
      expect(made.steps().map(({ tool, title }) => [tool, title])).toEqual([["get_app_state", "Checked what you have open"], ["propose_set_status", "Suggested a new status for Arrival"]]);

      // Once the answer is done the session is gone, and a server still connected reads nothing more.
      made.dispose();
      expect((await client.callTool({ name: "list_works", arguments: {} })).isError).toBe(true);
      expect((await client.callTool({ name: "get_app_state", arguments: {} })).isError).toBe(true);
      await client.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("tool calls as the reader reads them", () => {
  it("names what each call looked for, by title where the library knows it, never by id", async () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const thread = library.createThread({ name: "Language" });
    expect(await describeToolCall(library, "search_passages", { query: "the gate of the feral gods" })).toBe("Searched quotes for “the gate of the feral gods”");
    expect(await describeToolCall(library, "search_passages", { bookId: film.id })).toBe("Browsed quotes in Arrival");
    expect(await describeToolCall(library, "list_works", { medium: "film", query: "arrival" })).toBe("Searched your films for “arrival”");
    expect(await describeToolCall(library, "get_work", { workId: film.id })).toBe("Read about Arrival");
    expect(await describeToolCall(library, "get_work", { workId: "8c061d5e-7aab-4c55-8f02-0e7909cecc91" })).toBe("Read a work's details");
    expect(await describeToolCall(library, "get_thread", { threadId: thread.id })).toBe("Read the thread “Language”");
    expect(await describeToolCall(library, "propose_tag_quote", { tagName: "Revisit" })).toBe("Suggested tagging a quote “Revisit”");
    expect(await describeToolCall(undefined, "unknown_tool", {})).toBe("Used a library tool");
  });
});

describe("locations the agent may quote", () => {
  it.each([
    ["span#kobo\\.174\\.3", undefined], ["OEBPS/chapter3.xhtml", undefined], ["epubcfi(/6/4!/4/2)", undefined],
    ["epub:abc:0:1:2:1:9", undefined], ["174-176", "Location 174-176"], ["Page 12", "Page 12"], ["Chapter 3 · page 40", "Chapter 3 · page 40"],
  ])("%s reads as %s", (raw, readable) => {
    expect(readableSourceLocation(raw)).toBe(readable);
  });
});

describe("where a quote is, as the Assistant cites it", () => {
  it("links every quote, to the reader when its book's file is attached, and never gives a raw position", async () => {
    using library = new LocalLibrary(":memory:");
    const book = library.createBook({ title: "Good Material" });
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const kept = library.createHighlight({ bookId: book.id, text: "The further away I get from the pain", sourceLocation: "span#kobo\\.174\\.3" });
    library.createHighlight({ bookId: film.id, text: "Language is the foundation", location: { version: 1, kind: "time", at: 6730 } });
    const cite = async (attached: boolean) => (await run(library, "search_passages", { limit: 20, offset: 0 }, { propose: () => "", hasReaderFile: () => attached }) as { passages: { bookId: string; citation: Record<string, unknown> }[] }).passages;
    const linked = (await cite(true)).find(({ bookId }) => bookId === book.id)!.citation;
    expect(linked.link).toBe(`leaflogue://quote/${book.id}/${kept.id}?reader`);
    expect(linked.location).toBeUndefined();
    const plain = await cite(false);
    const unlinked = plain.find(({ bookId }) => bookId === book.id)!.citation;
    expect(unlinked.link).toBe(`leaflogue://quote/${book.id}/${kept.id}`);
    expect(unlinked).not.toHaveProperty("location");
    expect(JSON.stringify(plain)).not.toContain("kobo");
    expect(plain.find(({ bookId }) => bookId === film.id)!.citation.location).toEqual(expect.any(String));
  });
});

describe("cards the Assistant can show", () => {
  const run = async (library: LocalLibrary, name: string, args: Record<string, unknown>, inApp: boolean) =>
    await LIBRARY_TOOLS.find((tool) => tool.name === name)!.run(library, { limit: 20, offset: 0, ...args }, inApp ? { propose: () => "" } : undefined) as Record<string, unknown>;

  it("notes the works and threads it returns as cards inside the app, without handing over their links", async () => {
    using library = new LocalLibrary(":memory:");
    const book = library.createBook({ title: "Good Material" });
    const album = library.createWork({ medium: "album", title: "My Beautiful Dark Twisted Fantasy" });
    const quote = library.createHighlight({ bookId: book.id, text: "You say goodbye over a lifetime." });
    const thread = library.createThread({ name: "Breakup" });
    library.setHighlightThreadMembership({ bookId: book.id, highlightId: quote.id, threadIds: [thread.id], expectedHighlightRevision: quote.revision });

    const notedCards = async (name: string, args: Record<string, unknown>) => {
      const noted: NamedCard[] = [];
      const output = await LIBRARY_TOOLS.find((tool) => tool.name === name)!.run(library, { limit: 20, offset: 0, ...args }, { propose: () => "", card: (card) => noted.push(card) });
      expect(JSON.stringify(output)).not.toContain("leaflogue://work/");
      expect(JSON.stringify(output)).not.toContain("leaflogue://thread/");
      return noted;
    };
    const goodMaterial = { title: "Good Material", link: `leaflogue://work/${book.id}`, medium: "book", kind: "Book" };
    const breakup = { title: "Breakup", link: `leaflogue://thread/${thread.id}`, kind: "thread" };
    expect(await notedCards("list_works", {})).toContainEqual({ title: album.title, link: `leaflogue://work/${album.id}`, medium: "album", kind: "Album" });
    expect(await notedCards("get_work", { workId: book.id })).toEqual([goodMaterial]);
    expect(await notedCards("list_books", {})).toEqual([goodMaterial]);
    expect(await notedCards("get_book", { bookId: book.id })).toEqual([goodMaterial]);
    expect(await notedCards("list_threads", {})).toEqual([breakup]);
    expect(await notedCards("get_thread", { threadId: thread.id })).toEqual([breakup]);
  });

  it("gives an outside agent no links it cannot open", async () => {
    using library = new LocalLibrary(":memory:");
    const book = library.createBook({ title: "Good Material" });
    library.createThread({ name: "Breakup" });
    const outside = JSON.stringify(await Promise.all([run(library, "list_works", {}, false), run(library, "get_work", { workId: book.id }, false), run(library, "list_threads", {}, false), run(library, "get_statistics", {}, false)]));
    expect(outside).not.toContain("leaflogue://");
  });

  it("lists works by status, so a suggestion can come from what the reader hasn't finished", async () => {
    using library = new LocalLibrary(":memory:");
    const read = library.createBook({ title: "Piranesi" });
    library.setBookReadingStatus({ id: read.id, status: "finished", expectedRevision: read.revision });
    const paused = library.createBook({ title: "Jonathan Strange & Mr Norrell" });
    library.setBookReadingStatus({ id: paused.id, status: "paused", expectedRevision: paused.revision });
    library.createWork({ medium: "film", title: "Arrival" });
    const titles = async (status: string) => ((await run(library, "list_works", { status }, true)).works as { title: string }[]).map(({ title }) => title);
    expect(await titles("paused")).toEqual(["Jonathan Strange & Mr Norrell"]);
    expect(await titles("unread")).toEqual(["Arrival"]);
  });
});

describe("statistics the Assistant can count", () => {
  /** Finishes a book: this year when no date is given, as the reader marking it does. */
  const finished = (library: LocalLibrary, title: string, completedOn?: string) => {
    const book = library.createBook({ title });
    const marked = library.setBookReadingStatus({ id: book.id, status: "finished", expectedRevision: book.revision }).book;
    if (completedOn) library.setBookCompletionDate({ id: book.id, completedOn, expectedRevision: marked.revision });
    return book;
  };
  const stats = async (library: LocalLibrary, args: Record<string, unknown>, inApp = true) =>
    await LIBRARY_TOOLS.find((tool) => tool.name === "get_statistics")!.run(localToolReader(library, () => mediaStatistics(createLibraryExport(library))), args, inApp ? { propose: () => "" } : undefined) as Record<string, unknown>;

  it("counts only works finished in the period, by their known finish date, from the Statistics page's own figures", async () => {
    using library = new LocalLibrary(":memory:");
    const piranesi = finished(library, "Piranesi");
    finished(library, "The Idiot", "2019-05-01");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.setWorkReadingStatus({ id: film.id, status: "finished", expectedRevision: film.revision });
    library.createHighlight({ bookId: piranesi.id, text: "The Beauty of the House is immeasurable." });

    const year = await stats(library, { period: "year" });
    expect(year).toMatchObject({ period: "year", quotes: 1, finished: { total: 2 } });
    expect((year.finished as { byMedium: unknown[] }).byMedium).toEqual([
      { medium: "book", count: 1, unit: "books finished" },
      { medium: "film", count: 1, unit: "films watched" },
    ]);

    // The reply shows the figures as [[Statistics]]: the latest period asked for.
    const session = proposalCollector();
    const statsCard = async (args: Record<string, unknown>) => {
      await LIBRARY_TOOLS.find((tool) => tool.name === "get_statistics")!.run(localToolReader(library, () => mediaStatistics(createLibraryExport(library))), args, session);
      return session.named().at(-1);
    };
    expect(await statsCard({ period: "year" })).toEqual({ title: "Statistics", link: "leaflogue://stats/year" });
    expect(await statsCard({ period: "all", medium: "book" })).toEqual({ title: "Statistics", link: "leaflogue://stats/all/book" });
    expect(await statsCard({ period: "year" })).toEqual({ title: "Statistics", link: "leaflogue://stats/year" });

    const all = await stats(library, { period: "all", medium: "book" });
    expect(all).toMatchObject({ period: "all", medium: "book", finished: { total: 2 } });
  });

  it("says when the host can't count, rather than guessing", async () => {
    using library = new LocalLibrary(":memory:");
    expect(await run(library, "get_statistics", {})).toEqual({ unavailable: expect.any(String) });
    expect(await describeToolCall(library, "get_statistics", { period: "all", medium: "film" })).toBe("Counted your films, all time");
    expect(await describeToolCall(library, "get_statistics", {})).toBe("Counted your library this year");
  });
});
