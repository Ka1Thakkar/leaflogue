import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { LocalLibrary } from "@leaflogue/storage";
import { isThoughtStep, type AiChatRequest, type AssistantStep } from "@leaflogue/contracts";
import { answerWithAssistant } from "./assistant-answer";
import { readAssistantSession } from "./assistant-session";

const label = (step: AssistantStep) => isThoughtStep(step) ? `thought: ${step.text}` : step.title;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const allowed = { library: true, appState: true, suggestions: true };
const mcp = () => ({ command: "/opt/Leaflogue", args: ["--mcp"] });
const inScope = vi.fn(async () => ({ provider: "x", model: "m", text: "IN_SCOPE" }));
const sessions = mkdtempSync(join(tmpdir(), "leaflogue-sessions-"));
afterAll(() => rmSync(sessions, { recursive: true, force: true }));

describe("an Assistant answer", () => {
  it("looks things up in the library over an API and suggests, without writing", async () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation." });
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "anthropic", model: "m" }, question: "Mark the film I'm on as watched", history: [], appState: { page: "work", work: { id: film.id, title: "Arrival", medium: "film" } } };
    const replies = [
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "get_app_state", input: {} }] },
      { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "  The reader is on Arrival.  ", signature: "s" }, { type: "tool_use", id: "b", name: "propose_set_status", input: { workId: film.id, status: "finished" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "I suggested marking Arrival as watched." }] },
    ];
    const sent: string[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => { sent.push(String(init?.body)); return json(replies.shift()); });
    const progress: string[][] = [];
    const answer = await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: allowed, request, signal: new AbortController().signal, library, generate: inScope, mcp, sessions, fetch, onSteps: (steps) => progress.push(steps.map(label)) });
    expect(answer.explanation).toBe("I suggested marking Arrival as watched.");
    expect(answer.lookups).toBe(2);
    // Each step reaches the reader as it happens, named as they'd say it, and stays with the reply;
    // the model's thoughts sit between its look-ups in the order they came.
    expect(progress).toEqual([
      ["Checked what you have open"],
      ["Checked what you have open", "thought: The reader is on Arrival."],
      ["Checked what you have open", "thought: The reader is on Arrival.", "Suggested a new status for Arrival"],
    ]);
    expect(answer.steps?.map(label)).toEqual(progress.at(-1));
    expect(answer.steps?.find((step) => !isThoughtStep(step))).toMatchObject({ tool: "get_app_state" });
    expect(answer.proposals).toEqual([{ id: "proposal-1", proposal: { kind: "set_status", workId: film.id, workTitle: "Arrival", medium: "film", status: "finished" } }]);
    // The reader's view went with the question, and again through the tool; the film is not yet changed.
    const first = JSON.parse(sent[0]!) as { messages: { content: string }[] };
    expect(JSON.parse(first.messages[0]!.content)).toMatchObject({ viewing: { work: { title: "Arrival" } } });
    expect(sent[1]).toContain("Arrival");
    expect(library.getWork(film.id)?.status).toBe("unread");
  });

  it("cites a quote the reply wrote without its link from what its look-ups returned", async () => {
    using library = new LocalLibrary(":memory:");
    const book = library.createBook({ title: "Piranesi", authors: ["Susanna Clarke"] });
    const kept = library.createHighlight({ bookId: book.id, text: "The Beauty of the House is immeasurable; its Kindness infinite." });
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "anthropic", model: "m" }, question: "A line about the House", history: [] };
    const replies = [
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "search_passages", input: { query: "House" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "This one:\n\n> “The Beauty of the House is immeasurable; its Kindness infinite.”" }] },
    ];
    const fetch = vi.fn(async () => json(replies.shift()));
    const answer = await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: allowed, request, signal: new AbortController().signal, library, generate: inScope, mcp, sessions, fetch });
    expect(answer.explanation).toBe(`This one:\n\n> “The Beauty of the House is immeasurable; its Kindness infinite.”\n> — [Piranesi · Susanna Clarke](leaflogue://quote/${book.id}/${kept.id})`);
  });

  it("shows a work the reply names as [[Title]] as the card its look-ups returned", async () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    library.createWork({ medium: "book", title: "Arrival" });
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "anthropic", model: "m" }, question: "Which films do I have?", history: [] };
    const replies = [
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "list_works", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "[[Arrival · film]]\n\nAnd [[Dune]], which you have not added." }] },
    ];
    const fetch = vi.fn(async () => json(replies.shift()));
    const answer = await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: allowed, request, signal: new AbortController().signal, library, generate: inScope, mcp, sessions, fetch });
    // A name the look-ups never returned stays as its words.
    expect(answer.explanation).toBe(`[Arrival](leaflogue://work/${film.id})\n\nAnd Dune, which you have not added.`);
  });

  it("offers only what the reader allowed, and nothing at all when every switch is off", async () => {
    using library = new LocalLibrary(":memory:");
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "anthropic", model: "m" }, question: "Recommend a film", history: [], appState: { page: "library" } };
    const bodies: Record<string, unknown>[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return json({ stop_reason: "end_turn", content: [{ type: "text", text: "Try Arrival." }] }); });
    await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: { library: true, appState: false, suggestions: false }, request, signal: new AbortController().signal, library, generate: inScope, mcp, sessions, fetch });
    const names = (bodies[0]!.tools as { name: string }[]).map(({ name }) => name);
    expect(names).toContain("search_passages");
    expect(names.some((name) => name === "get_app_state" || name.startsWith("propose_"))).toBe(false);

    const generate = vi.fn(async (_runtime: unknown, call: { system: string }) => ({ provider: "x", model: "m", text: call.system.includes("Classify") ? "IN_SCOPE" : "Try Arrival." }));
    const off = await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: { library: false, appState: false, suggestions: false }, request, signal: new AbortController().signal, library, generate, mcp, sessions });
    expect(off).toMatchObject({ explanation: "Try Arrival." });
    expect(off.proposals).toBeUndefined();
    expect(generate.mock.calls.at(-1)![1].system).toContain("No library content has been attached");
  });

  it("gives a subscription CLI Leaflogue's MCP server for one answer and brings its suggestions back", async () => {
    using library = new LocalLibrary(":memory:");
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "claude-local", model: "default" }, question: "What am I looking at?", history: [], appState: { page: "writing" } };
    let session: { args: readonly string[]; tools: readonly string[] } | undefined;
    const generate = vi.fn(async (_runtime: unknown, call: { system: string; mcp?: { args: readonly string[]; tools: readonly string[] }; onThought?: (text: string) => void }) => {
      if (!call.mcp) return { provider: "claude-local", model: "default", text: "IN_SCOPE" };
      session = call.mcp;
      // The MCP server, run by the CLI, records a suggestion in the session folder.
      const directory = join(sessions, call.mcp.args.find((arg) => arg.startsWith("--assistant-session="))!.split("=")[1]!);
      appendFileSync(join(directory, "proposals.jsonl"), `${JSON.stringify({ id: "proposal-1", proposal: { kind: "open", workId: "w", workTitle: "Arrival", medium: "film" } })}\n`);
      appendFileSync(join(directory, "steps.jsonl"), `${JSON.stringify({ tool: "get_app_state", title: "Checked what you have open", at: 1 })}\nnot json\n`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      // The CLI itself reports what the model thought; an empty thought is no step.
      call.onThought?.("They are writing.");
      call.onThought?.("   ");
      return { provider: "claude-local", model: "default", text: "You are on Writing." };
    });
    const progress: number[] = [];
    const answer = await answerWithAssistant({ runtime: { id: "claude-local", model: "default" } as never, access: allowed, request, signal: new AbortController().signal, library, generate: generate as never, mcp, sessions, onSteps: (steps) => progress.push(steps.length), stepPollMs: 5 });
    // The server's steps are read from the session while the CLI works; a damaged line is skipped.
    expect(progress).toEqual([1, 2]);
    expect(answer.steps).toEqual([{ tool: "get_app_state", title: "Checked what you have open", at: 1 }, { kind: "thought", text: "They are writing.", at: expect.any(Number) }]);
    expect(answer.explanation).toBe("You are on Writing.");
    // Only the session's name: the server finds it in its own config folder, never at a path it is handed.
    expect(session?.args).toEqual(["--mcp", expect.stringMatching(/^--assistant-session=session-[A-Za-z0-9]{6}$/u)]);
    expect(session?.tools).toEqual(expect.arrayContaining(["get_app_state", "search_passages", "propose_open"]));
    expect(answer.proposals).toEqual([{ id: "proposal-1", proposal: { kind: "open", workId: "w", workTitle: "Arrival", medium: "film" } }]);
  });

  it("cites a subscription CLI's quotes from what its server's look-ups returned", async () => {
    using library = new LocalLibrary(":memory:");
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "claude-local", model: "default" }, question: "A line about chaos", history: [] };
    const link = "leaflogue://quote/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222";
    const work = "leaflogue://work/11111111-1111-4111-8111-111111111111";
    const generate = vi.fn(async (_runtime: unknown, call: { mcp?: { args: readonly string[] } }) => {
      if (!call.mcp) return { provider: "claude-local", model: "default", text: "IN_SCOPE" };
      // The server, in its own process, notes each quote it returns in the session.
      const id = call.mcp.args.find((arg) => arg.startsWith("--assistant-session="))!.split("=")[1]!;
      const server = readAssistantSession(sessions, id)!;
      server.session.cite?.({ text: "Violence breeds chaos. From chaos we were born.", title: "The Gate of the Feral Gods", authors: ["Matt Dinniman"], link });
      server.session.cite?.({ text: "A quote with a link that is not the app's own.", title: "X", authors: [], link: "https://example.com" });
      // And each card it returns; statistics asked for twice show the latest.
      server.session.card?.({ title: "The Gate of the Feral Gods", link: work, medium: "book", kind: "Book" });
      server.session.card?.({ title: "Statistics", link: "leaflogue://stats/year" });
      server.session.card?.({ title: "Statistics", link: "leaflogue://stats/all" });
      server.session.card?.({ title: "Elsewhere", link: "https://example.com" });
      return { provider: "claude-local", model: "default", text: "> Violence breeds chaos.\n> — The Gate of the Feral Gods\n\n[[The Gate of the Feral Gods]]\n[[Statistics]]\n[[Elsewhere]]" };
    });
    const answer = await answerWithAssistant({ runtime: { id: "claude-local", model: "default" } as never, access: allowed, request, signal: new AbortController().signal, library, generate: generate as never, mcp, sessions });
    expect(answer.explanation).toBe(`> Violence breeds chaos.\n> — [The Gate of the Feral Gods · Matt Dinniman](${link})\n\n[The Gate of the Feral Gods](${work})\n[Statistics](leaflogue://stats/all)\nElsewhere`);
  });

  it("gives a custom agent no tools, only the reader's view if allowed", async () => {
    using library = new LocalLibrary(":memory:");
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "custom-agent", model: "default" }, question: "What am I looking at?", history: [], appState: { page: "statistics" } };
    const generate = vi.fn(async (_runtime: unknown, call: { system: string; prompt: string; mcp?: unknown }) => ({ provider: "custom-agent", model: "default", text: call.system.includes("Classify") ? "IN_SCOPE" : "Statistics." }));
    await answerWithAssistant({ runtime: { id: "custom-agent", model: "default" } as never, access: allowed, request, signal: new AbortController().signal, library, generate: generate as never, mcp, sessions });
    const last = generate.mock.calls.at(-1)![1];
    expect(last.mcp).toBeUndefined();
    expect(last.prompt).toContain("\"page\":\"statistics\"");
    expect(last.system).toContain("You cannot read the reader's library");
  });

  it("lets the scope check see the page, so \"this book\" is a question about the book open", async () => {
    using library = new LocalLibrary(":memory:");
    const request: AiChatRequest = { requestId: "1", choice: { connectionId: "anthropic", model: "m" }, question: "What is this book about?", history: [], appState: { page: "work", work: { id: "00000000-0000-4000-8000-000000000001" as never, title: "Designing Data-Intensive Applications", medium: "book" } } };
    type Call = { system: string; prompt: string; maxOutputTokens?: number; effort?: string };
    const generate = vi.fn<(runtime: unknown, call: Call) => Promise<{ provider: string; model: string; text: string }>>().mockResolvedValue({ provider: "x", model: "m", text: "OUT_OF_SCOPE" });
    await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: allowed, request, signal: new AbortController().signal, library, generate: generate as never, mcp, sessions });
    const scope = generate.mock.calls[0]![1];
    expect(JSON.parse(scope.prompt)).toMatchObject({ viewing: { work: { title: "Designing Data-Intensive Applications" } } });
    expect(scope.system).toContain("questions about it");
    // Enough room for a reasoning model to think before its one word, kept brief.
    expect(scope.maxOutputTokens).toBeGreaterThanOrEqual(512);
    expect(scope.effort).toBe("low");

    generate.mockClear();
    await answerWithAssistant({ runtime: { id: "anthropic", model: "m", apiKey: "k" }, access: { ...allowed, appState: false }, request, signal: new AbortController().signal, library, generate: generate as never, mcp, sessions });
    expect(JSON.parse(generate.mock.calls[0]![1].prompt)).not.toHaveProperty("viewing");
  });
});
