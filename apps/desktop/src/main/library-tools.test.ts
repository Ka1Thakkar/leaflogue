import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { allowedTools, LIBRARY_TOOLS, proposalCollector } from "./library-tools";
import { createLocalMcpServer, readAssistantSession } from "./mcp-server";

const run = (library: LocalLibrary, name: string, args: object, session = proposalCollector()) =>
  LIBRARY_TOOLS.find((tool) => tool.name === name)!.run(library, args as never, session) as Record<string, unknown>;

describe("library tools", () => {
  it("tells the Assistant what the reader is looking at, and suggests changes without making them", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const quote = library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation." });
    const session = proposalCollector({ page: "work", work: { id: film.id, title: "Arrival", medium: "film" }, quoteId: quote.id });
    expect(run(library, "get_app_state", {}, session)).toEqual({ page: "work", work: { id: film.id, title: "Arrival", medium: "film" }, quoteId: quote.id });

    expect(run(library, "propose_set_status", { workId: film.id, status: "finished" }, session)).toMatchObject({ proposed: true, id: "proposal-1" });
    expect(run(library, "propose_add_to_thread", { highlightId: quote.id, threadName: "Language" }, session)).toMatchObject({ proposed: true });
    expect(run(library, "propose_keep_quote", { workId: film.id, text: "Now is now.", reflection: "Hirayama's rule." }, session)).toMatchObject({ proposed: true });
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

  it("refuses suggestions about things that are not there, and outside the app", () => {
    using library = new LocalLibrary(":memory:");
    const song = library.createWork({ medium: "recording", title: "Pyramid Song" });
    expect(run(library, "propose_set_status", { workId: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41", status: "finished" })).toEqual({ notFound: true });
    // A song keeps no status of its own.
    expect(run(library, "propose_set_status", { workId: song.id, status: "finished" })).toHaveProperty("error");
    expect(LIBRARY_TOOLS.find((tool) => tool.name === "propose_open")!.run(library, { workId: song.id } as never, undefined)).toHaveProperty("error");
  });
});

describe("what the reader allows", () => {
  it("offers only the tools the reader's switches allow", () => {
    const names = (permissions: Parameters<typeof allowedTools>[0]) => allowedTools(permissions).map((tool) => tool.name);
    expect(names({ read: true, state: false, suggest: false })).not.toContain("get_app_state");
    expect(names({ read: true, state: false, suggest: false }).some((name) => name.startsWith("propose_"))).toBe(false);
    expect(names({ read: false, state: true, suggest: false })).toEqual(["get_app_state"]);
    expect(names({ read: false, state: false, suggest: true }).every((name) => name.startsWith("propose_"))).toBe(true);
  });

  it("gives a session only what the app recorded the reader allowing", () => {
    const sessionDirectory = mkdtempSync(join(tmpdir(), "leaflogue-assistant-"));
    try {
      writeFileSync(join(sessionDirectory, "app-state.json"), JSON.stringify({ expiresAt: Date.now() + 60_000, appState: { page: "library" }, permissions: { read: true, state: false, suggest: false } }));
      const assistant = readAssistantSession(sessionDirectory)!;
      expect(assistant.permissions).toEqual({ read: true, state: false, suggest: false });
      expect(assistant.session.appState).toBeUndefined();
      expect(() => assistant.session.propose({ kind: "open", workId: "x" as never, workTitle: "x", medium: "film" })).toThrow("switched off");
    } finally { rmSync(sessionDirectory, { recursive: true, force: true }); }
  });
});

describe("the app's own Assistant through a subscription CLI", () => {
  it("adds the reader's view and suggestions only for a fresh session folder the app made", async () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-mcp-session-"));
    const sessionDirectory = mkdtempSync(join(tmpdir(), "leaflogue-assistant-"));
    const elsewhere = join(directory, "leaflogue-assistant-x");
    mkdirSync(elsewhere);
    const file = join(directory, "library.sqlite");
    const library = new LocalLibrary(file);
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.close();
    try {
      const appState = { page: "work", work: { id: film.id, title: "Arrival", medium: "film" } };
      const permissions = { read: true, state: true, suggest: true };
      writeFileSync(join(sessionDirectory, "app-state.json"), JSON.stringify({ expiresAt: Date.now() + 60_000, appState, permissions }));
      writeFileSync(join(elsewhere, "app-state.json"), JSON.stringify({ expiresAt: Date.now() + 60_000, appState, permissions }));
      expect(readAssistantSession(elsewhere)).toBeUndefined();
      expect(readAssistantSession(sessionDirectory, Date.now() + 120_000)).toBeUndefined();

      // MCP for outside agents stays off; the session works regardless, and adds its own tools.
      const server = createLocalMcpServer(file, join(directory, "access.json"), "0.1.0", readAssistantSession(sessionDirectory));
      const client = new Client({ name: "leaflogue-test", version: "1" });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport); await client.connect(clientTransport);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(["get_app_state", "propose_set_status", "list_works"]));
      expect(JSON.stringify(await client.callTool({ name: "get_app_state", arguments: {} }))).toContain("Arrival");
      expect((await client.callTool({ name: "propose_set_status", arguments: { workId: film.id, status: "finished" } })).isError).not.toBe(true);
      expect(readFileSync(join(sessionDirectory, "proposals.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as unknown))
        .toEqual([{ id: "proposal-1", proposal: { kind: "set_status", workId: film.id, workTitle: "Arrival", medium: "film", status: "finished" } }]);
      await client.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
      rmSync(sessionDirectory, { recursive: true, force: true });
    }
  });
});
