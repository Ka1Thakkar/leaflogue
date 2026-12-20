import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { createLocalMcpServer } from "./mcp-server";
import { mcpAccessEnabled, saveMcpAccess } from "./mcp-access";

const textOf = (result: unknown) => JSON.stringify(result);

describe("read-only local MCP", () => {
  it("negotiates MCP, returns citations, bounds requests, rejects writes, and revokes an existing session", async () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-mcp-"));
    const file = join(directory, "library.sqlite"), access = join(directory, "access.json");
    const library = new LocalLibrary(file);
    const book = library.createBook({ title: "A Test Book", authors: ["A Test Author"] });
    const highlight = library.createHighlight({ bookId: book.id, text: "The tide keeps its own calendar.", sourceLocation: "Chapter 2" });
    library.createNote({ bookId: book.id, highlightId: highlight.id, markdown: "Reader reflection", origin: "reader" });
    library.createNote({ bookId: book.id, markdown: "A standalone note", origin: "reader" });
    const thread = library.createThread({ name: "Time" });
    library.setHighlightThreadMembership({ threadIds: [thread.id], highlightId: highlight.id, bookId: book.id, expectedHighlightRevision: library.listHighlights({ bookId: book.id }).entries[0]!.revision });
    const show = library.createWork({ medium: "show", title: "Mushishi", authors: ["Artland"] });
    const { work: episode } = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "The Green Seat" }, season: 1, number: 1 });
    library.createHighlight({ bookId: episode.id, text: "The tide of light runs under the hills.", location: { version: 1, kind: "time", at: 754, speaker: "Ginko" } } as never);
    library.close();
    const server = createLocalMcpServer(file, access, "0.1.0");
    const client = new Client({ name: "leaflogue-test", version: "1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport); await client.connect(clientTransport);
      const tools = await client.listTools();
      expect(tools.tools.map(tool => tool.name).sort()).toEqual(["get_book", "get_statistics", "get_thread", "get_work", "list_books", "list_threads", "list_works", "search_passages"]);
      expect(tools.tools.every(tool => tool.annotations?.readOnlyHint)).toBe(true);
      expect((await client.callTool({ name: "list_books", arguments: {} })).isError).toBe(true);
      saveMcpAccess(access, true);
      expect(mcpAccessEnabled(access)).toBe(true);
      const before = readFileSync(file);
      // Counting reads the same snapshot the Statistics page does, from the read-only file, with no card link outside the app.
      const counted = await client.callTool({ name: "get_statistics", arguments: { period: "all" } });
      expect(counted.isError).not.toBe(true);
      expect(JSON.parse((counted.content as { text: string }[])[0]!.text)).toMatchObject({ period: "all", quotes: 2 });
      expect(textOf(counted)).not.toContain("leaflogue://");
      const result = await client.callTool({ name: "search_passages", arguments: { query: "tide" } });
      expect(result.isError).not.toBe(true);
      // A book without an attached file gives no location: the raw place is often an anchor, not words.
      expect(textOf(result)).not.toContain("Chapter 2");
      expect(textOf(result)).toContain("A Test Author");
      expect(textOf(result)).toContain(highlight.id);
      expect(textOf(result)).toContain("Reader reflection");
      expect(textOf(await client.callTool({ name: "get_book", arguments: { bookId: book.id } }))).toContain("A standalone note");
      // Every medium is readable: the episode's line, where it was said, and the show it belongs to.
      expect(textOf(result)).toContain("The tide of light runs under the hills.");
      expect(textOf(result)).toContain("Ginko");
      expect(textOf(result)).toContain(`#/works/${episode.id}?highlight=`);
      const shows = textOf(await client.callTool({ name: "list_works", arguments: { medium: "show" } }));
      expect(shows).toContain("Mushishi");
      expect(shows).not.toContain("A Test Book");
      const detail = textOf(await client.callTool({ name: "get_work", arguments: { workId: show.id } }));
      expect(detail).toContain("The Green Seat");
      expect(detail).toContain("Artland");
      expect(textOf(await client.callTool({ name: "get_thread", arguments: { threadId: thread.id } }))).toContain("The tide");
      expect((await client.callTool({ name: "list_books", arguments: { limit: 1000 } })).isError).toBe(true);
      expect((await client.callTool({ name: "search_passages", arguments: { query: "x".repeat(201) } })).isError).toBe(true);
      expect((await client.callTool({ name: "delete_book", arguments: { bookId: book.id } })).isError).toBe(true);
      const readOnly = new LocalLibrary(file, { readOnly: true });
      try { expect(() => readOnly.createBook({ title: "Cannot write", authors: [] })).toThrow(); } finally { readOnly.close(); }
      expect(readFileSync(file)).toEqual(before);
      saveMcpAccess(access, false);
      const denied = await client.callTool({ name: "search_passages", arguments: { query: "tide" } });
      expect(denied.isError).toBe(true); expect(textOf(denied)).not.toContain("The tide");
      writeFileSync(access, "invalid");
      expect(mcpAccessEnabled(access)).toBe(false);
    } finally { await client.close(); await server.close(); rmSync(directory, { recursive: true, force: true }); }
  });
});
