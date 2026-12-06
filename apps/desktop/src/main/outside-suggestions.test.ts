import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { createLocalMcpServer } from "./mcp-server";
import { saveMcpAccess } from "./mcp-access";
import { listOutsideSuggestions, MAX_PENDING_SUGGESTIONS, outsideSuggestionSession, outsideSuggestionsFolder, removeOutsideSuggestion } from "./outside-suggestions";

async function connect(file: string, access: string) {
  const server = createLocalMcpServer(file, access, "0.1.0");
  const client = new Client({ name: "outside-agent", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return client;
}

describe("suggestions from outside agents", () => {
  it("are offered only when the reader allows them, wait for the reader, and change nothing", async () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-outside-"));
    const file = join(directory, "library.sqlite"), access = join(directory, "mcp-access.json");
    const library = new LocalLibrary(file);
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.close();
    try {
      saveMcpAccess(access, true);
      const reading = await connect(file, access);
      expect((await reading.listTools()).tools.some((tool) => tool.name.startsWith("propose_"))).toBe(false);
      await reading.close();

      saveMcpAccess(access, true, true);
      const suggesting = await connect(file, access);
      expect((await suggesting.listTools()).tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["propose_set_status", "list_works"]));
      expect((await suggesting.listTools()).tools.map((tool) => tool.name)).not.toContain("get_app_state");
      expect((await suggesting.callTool({ name: "propose_set_status", arguments: { workId: film.id, status: "finished" } })).isError).not.toBe(true);
      const waiting = listOutsideSuggestions(outsideSuggestionsFolder(access));
      expect(waiting.map(({ proposal }) => proposal)).toEqual([{ kind: "set_status", workId: film.id, workTitle: "Arrival", medium: "film", status: "finished" }]);
      const reopened = new LocalLibrary(file, { readOnly: true });
      expect(reopened.getWork(film.id)?.status).toBe("unread");
      reopened.close();

      // Switched off mid-session: the next suggestion is refused.
      saveMcpAccess(access, true, false);
      expect(JSON.stringify(await suggesting.callTool({ name: "propose_set_status", arguments: { workId: film.id, status: "unread" } }))).toContain("switched off");
      await suggesting.close();

      removeOutsideSuggestion(outsideSuggestionsFolder(access), waiting[0]!.id);
      expect(listOutsideSuggestions(outsideSuggestionsFolder(access))).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("are never allowed without reading access", async () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-outside-"));
    const file = join(directory, "library.sqlite"), access = join(directory, "mcp-access.json");
    const library = new LocalLibrary(file);
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.close();
    try {
      // Suggestions asked for while reading is off are stored as off.
      saveMcpAccess(access, false, true);
      const client = await connect(file, access);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names.some((name) => name.startsWith("propose_"))).toBe(false);
      const read = await client.callTool({ name: "list_works", arguments: {} }).catch((cause: unknown) => ({ isError: true, cause }));
      expect(read.isError).toBe(true);
      const proposed = await client.callTool({ name: "propose_set_status", arguments: { workId: film.id, status: "finished" } }).catch((cause: unknown) => ({ isError: true, cause }));
      expect(proposed.isError).toBe(true);
      expect(listOutsideSuggestions(outsideSuggestionsFolder(access))).toEqual([]);
      await client.close();
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it("keeps each suggestion apart, so resolving one never loses another and a large one hides nothing", () => {
    const folder = join(mkdtempSync(join(tmpdir(), "leaflogue-outside-")), "agent-suggestions");
    try {
      let clock = 1;
      const session = outsideSuggestionSession(folder, () => clock++);
      const open = (title: string) => ({ kind: "open" as const, workId: "w" as never, workTitle: title, medium: "film" as const });
      const first = session.propose(open("Arrival"));
      session.propose({ kind: "keep_quote", workId: "w" as never, workTitle: "Long", text: "q".repeat(20_000), reflection: "r".repeat(20_000) });
      // Another agent adds one while the reader resolves the first.
      session.propose(open("Solaris"));
      removeOutsideSuggestion(folder, first);
      expect(listOutsideSuggestions(folder).map(({ proposal }) => "workTitle" in proposal ? proposal.workTitle : "")).toEqual(["Long", "Solaris"]);

      expect(() => session.propose({ kind: "keep_quote", workId: "w" as never, workTitle: "Huge", text: "q".repeat(70_000) })).toThrow("too long");
      // Unreadable files still count, so junk cannot lift the limit.
      for (let index = readdirSync(folder).length; index < MAX_PENDING_SUGGESTIONS; index += 1) writeFileSync(join(folder, `${crypto.randomUUID()}.json`), "not json");
      expect(() => session.propose(open("One more"))).toThrow("Too many");
      expect(() => removeOutsideSuggestion(folder, "../mcp-access")).toThrow("invalid");
    } finally { rmSync(join(folder, ".."), { recursive: true, force: true }); }
  });
});
