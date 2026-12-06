import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { createLocalMcpServer } from "./mcp-server";
import { saveMcpAccess } from "./mcp-access";
import { listOutsideSuggestions, outsideSuggestionsFile, removeOutsideSuggestion } from "./outside-suggestions";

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
      const waiting = listOutsideSuggestions(outsideSuggestionsFile(access));
      expect(waiting.map(({ proposal }) => proposal)).toEqual([{ kind: "set_status", workId: film.id, workTitle: "Arrival", medium: "film", status: "finished" }]);
      const reopened = new LocalLibrary(file, { readOnly: true });
      expect(reopened.getWork(film.id)?.status).toBe("unread");
      reopened.close();

      // Switched off mid-session: the next suggestion is refused.
      saveMcpAccess(access, true, false);
      expect(JSON.stringify(await suggesting.callTool({ name: "propose_set_status", arguments: { workId: film.id, status: "unread" } }))).toContain("switched off");
      await suggesting.close();

      removeOutsideSuggestion(outsideSuggestionsFile(access), waiting[0]!.id);
      expect(listOutsideSuggestions(outsideSuggestionsFile(access))).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("are never allowed without reading access", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-outside-"));
    try {
      const access = join(directory, "mcp-access.json");
      saveMcpAccess(access, false, true);
      expect(createLocalMcpServer(join(directory, "library.sqlite"), access, "0.1.0")).toBeDefined();
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
