import { describe, expect, it, vi } from "vitest";
import { runAiAgent, type AiTool } from "./agent";
import type { AiProviderId } from "./ai";

const tools: AiTool[] = [{ name: "search_passages", description: "Search quotes.", parameters: { type: "object", properties: { query: { type: "string", format: "uuid", maxLength: 200 } }, additionalProperties: false, $schema: "x" } }];
const request = { system: "You are Leaflogue's assistant.", prompt: "Which quotes mention the sea?", tools };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** A fake provider: the first reply asks for a tool, the next one answers. */
function scripted(first: unknown, second: unknown) {
  const bodies: Record<string, unknown>[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return json(bodies.length === 1 ? first : second);
  });
  return { fetch, bodies };
}

const cases: { id: AiProviderId; first: unknown; second: unknown; resultIn: (body: Record<string, unknown>) => unknown }[] = [
  {
    id: "anthropic",
    first: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name: "search_passages", input: { query: "sea" } }] },
    second: { stop_reason: "end_turn", content: [{ type: "text", text: "Two quotes mention the sea." }] },
    resultIn: (body) => (body.messages as { role: string; content: unknown }[]).at(-1),
  },
  {
    id: "openai",
    first: { output: [{ type: "function_call", call_id: "call_1", name: "search_passages", arguments: "{\"query\":\"sea\"}" }] },
    second: { output_text: "Two quotes mention the sea." },
    resultIn: (body) => (body.input as unknown[]).at(-1),
  },
  {
    id: "gemini",
    first: { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "search_passages", args: { query: "sea" } } }] } }] },
    second: { candidates: [{ content: { role: "model", parts: [{ text: "Two quotes mention the sea." }] } }] },
    resultIn: (body) => (body.contents as unknown[]).at(-1),
  },
  {
    id: "mistral",
    first: { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "search_passages", arguments: "{\"query\":\"sea\"}" } }] } }] },
    second: { choices: [{ message: { role: "assistant", content: "Two quotes mention the sea." } }] },
    resultIn: (body) => (body.messages as unknown[]).at(-1),
  },
];

describe("answering with tools", () => {
  for (const { id, first, second, resultIn } of cases) {
    it(`looks things up and answers with ${id}`, async () => {
      const { fetch, bodies } = scripted(first, second);
      const callTool = vi.fn().mockResolvedValue("{\"passages\":[]}");
      const answer = await runAiAgent({ id, model: "model", apiKey: "key" }, request, callTool, fetch);
      expect(callTool).toHaveBeenCalledWith({ name: "search_passages", arguments: { query: "sea" } });
      expect(answer).toMatchObject({ provider: id, text: "Two quotes mention the sea.", toolCalls: 1 });
      // The tool's result goes back in this provider's own shape.
      expect(JSON.stringify(resultIn(bodies[1]!))).toContain("{\\\"passages\\\":[]}");
      expect(JSON.stringify(bodies[0])).toContain("search_passages");
    });
  }

  it("gives Gemini only the schema keywords it accepts", async () => {
    const { fetch, bodies } = scripted(cases[2]!.second, cases[2]!.second);
    await runAiAgent({ id: "gemini", model: "model", apiKey: "key" }, request, vi.fn(), fetch);
    const parameters = JSON.stringify((bodies[0]!.tools as { functionDeclarations: unknown[] }[])[0]!.functionDeclarations[0]);
    expect(parameters).not.toContain("additionalProperties");
    expect(parameters).not.toContain("$schema");
    expect(parameters).not.toContain("format");
  });

  const thinkingCases: { id: AiProviderId; model: string; first: unknown; second: unknown; asked: (body: Record<string, unknown>) => unknown }[] = [
    {
      id: "anthropic", model: "claude-opus-5-5",
      first: { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "I should search for the sea.", signature: "s" }, { type: "tool_use", id: "toolu_1", name: "search_passages", input: { query: "sea" } }] },
      second: { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "thinking", thinking: "Two results fit.", signature: "s" }, { type: "text", text: "Two quotes mention the sea." }] },
      asked: (body) => body.thinking,
    },
    {
      id: "openai", model: "gpt-5.5",
      first: { output: [{ type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "I should search for the sea." }] }, { type: "function_call", call_id: "call_1", name: "search_passages", arguments: "{\"query\":\"sea\"}" }] },
      second: { output: [{ type: "reasoning", id: "rs_2", summary: [{ type: "summary_text", text: "Two results fit." }] }, { type: "message", content: [{ type: "output_text", text: "Two quotes mention the sea." }] }] },
      asked: (body) => (body.reasoning as Record<string, unknown> | undefined)?.summary,
    },
    {
      id: "gemini", model: "gemini-3-pro",
      first: { candidates: [{ content: { role: "model", parts: [{ text: "I should search for the sea.", thought: true }, { functionCall: { name: "search_passages", args: { query: "sea" } } }] } }] },
      second: { candidates: [{ content: { role: "model", parts: [{ text: "Two results fit.", thought: true }, { text: "Two quotes mention the sea." }] } }] },
      asked: (body) => (body.generationConfig as Record<string, unknown>).thinkingConfig,
    },
    {
      id: "deepseek", model: "deepseek-reasoner",
      first: { choices: [{ message: { role: "assistant", content: null, reasoning_content: "I should search for the sea.", tool_calls: [{ id: "call_1", type: "function", function: { name: "search_passages", arguments: "{\"query\":\"sea\"}" } }] } }] },
      second: { choices: [{ message: { role: "assistant", content: "Two quotes mention the sea.", reasoning_content: "Two results fit." } }] },
      asked: () => "unasked",
    },
  ];
  for (const { id, model, first, second, asked } of thinkingCases) {
    it(`passes on ${id}'s reasoning between look-ups, never as the answer`, async () => {
      const { fetch, bodies } = scripted(first, second);
      const thoughts: string[] = [];
      const answer = await runAiAgent({ id, model, apiKey: "key" }, { ...request, onThought: (text) => thoughts.push(text) }, vi.fn().mockResolvedValue("{}"), fetch);
      expect(thoughts).toEqual(["I should search for the sea.", "Two results fit."]);
      expect(answer.text).toBe("Two quotes mention the sea.");
      expect(asked(bodies[0]!)).toBeTruthy();
    });
  }

  it("asks for reasoning only when it is shown, and only from models that give it", async () => {
    const quiet = scripted(cases[0]!.second, cases[0]!.second);
    await runAiAgent({ id: "anthropic", model: "claude-opus-5-5", apiKey: "key" }, request, vi.fn(), quiet.fetch);
    expect(quiet.bodies[0]!.thinking).toBeUndefined();
    const older = scripted(cases[0]!.second, cases[0]!.second);
    await runAiAgent({ id: "anthropic", model: "claude-opus-4-5", apiKey: "key" }, { ...request, onThought: vi.fn() }, vi.fn(), older.fetch);
    expect(older.bodies[0]!.thinking).toBeUndefined();
    const flash = scripted(cases[2]!.second, cases[2]!.second);
    await runAiAgent({ id: "gemini", model: "gemini-2.0-flash", apiKey: "key" }, { ...request, onThought: vi.fn() }, vi.fn(), flash.fetch);
    expect((flash.bodies[0]!.generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
  });

  it("answers without reasoning when the provider refuses to give it", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      const reasoning = body.reasoning as Record<string, unknown> | undefined;
      return reasoning?.summary ? new Response("{}", { status: 400 }) : json({ output_text: "An answer." });
    });
    const answer = await runAiAgent({ id: "openai", model: "gpt-5.5", apiKey: "key", effort: "low" }, { ...request, onThought: vi.fn() }, vi.fn(), fetch);
    expect(answer.text).toBe("An answer.");
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.reasoning).toEqual({ effort: "low" });
  });

  it("does not hide other failures behind the reasoning retry", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 401 }));
    await expect(runAiAgent({ id: "openai", model: "gpt-5.5", apiKey: "key" }, { ...request, onThought: vi.fn() }, vi.fn(), fetch)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("tells a model that keeps looking to answer, and gives up on one that will not", async () => {
    const asking = cases[0]!.first;
    const fetch = vi.fn(async () => json(asking));
    const callTool = vi.fn().mockResolvedValue("{}");
    await expect(runAiAgent({ id: "anthropic", model: "model", apiKey: "key" }, { ...request, maxSteps: 2 }, callTool, fetch)).rejects.toThrow("kept looking things up");
    // Two rounds ran the tool; the round after was told to answer instead.
    expect(callTool).toHaveBeenCalledTimes(2);
  });
});
