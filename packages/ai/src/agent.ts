import { effortFields, postProviderJson, providerTarget, readAiText, validateAiRequest, type AiRuntimeProvider, type AiTextResponse } from "./ai";
import { AiFailure } from "./failure";

/** A tool the model may call, described by a JSON Schema for its arguments. */
export interface AiTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface AiToolCall {
  readonly name: string;
  readonly arguments: unknown;
}

export interface AiAgentRequest {
  readonly system: string;
  readonly prompt: string;
  readonly tools: readonly AiTool[];
  /** Rounds of tool calls before the model must answer with what it has. */
  readonly maxSteps?: number;
  readonly maxOutputTokens?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface AiAgentResponse extends AiTextResponse {
  readonly toolCalls: number;
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const DEFAULT_MAX_STEPS = 8;
const MAX_TOOL_RESULT_CHARACTERS = 64 * 1024;
const STEP_LIMIT_RESULT = JSON.stringify({ error: "Look-up limit reached. Answer now with what you have." });

/** One provider's way of holding a conversation with tools. */
interface Dialect {
  body(): unknown;
  /** The calls the model made in this reply, or none when it answered. */
  calls(payload: unknown): readonly { readonly id: string; readonly name: string; readonly arguments: unknown }[];
  /** Adds the model's reply and each call's result to the conversation. */
  answer(payload: unknown, results: readonly { readonly id: string; readonly name: string; readonly output: string }[]): void;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const parsedArguments = (value: unknown): unknown => {
  if (typeof value !== "string") return value ?? {};
  try { return JSON.parse(value) as unknown; } catch { return { __invalid: value.slice(0, 200) }; }
};

/** Gemini accepts a narrower JSON Schema: only the keywords it knows travel. */
function geminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  if (!isRecord(schema)) return schema;
  const kept: Record<string, unknown> = {};
  for (const key of ["type", "description", "enum", "required", "minimum", "maximum", "nullable"]) if (schema[key] !== undefined) kept[key] = schema[key];
  if (isRecord(schema.properties)) kept.properties = Object.fromEntries(Object.entries(schema.properties).map(([name, value]) => [name, geminiSchema(value)]));
  if (schema.items !== undefined) kept.items = geminiSchema(schema.items);
  return kept;
}

function dialect(provider: AiRuntimeProvider, request: AiAgentRequest, maxOutputTokens: number): Dialect {
  const { family } = providerTarget(provider);
  if (family === "anthropic") {
    const messages: unknown[] = [{ role: "user", content: request.prompt }];
    const tools = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
    return {
      body: () => ({ model: provider.model, system: request.system, messages, tools, max_tokens: maxOutputTokens, ...effortFields(provider) }),
      calls: (payload) => isRecord(payload) && payload.stop_reason === "tool_use"
        ? list(payload.content).filter((block): block is Record<string, unknown> => isRecord(block) && block.type === "tool_use")
          .map((block) => ({ id: String(block.id), name: String(block.name), arguments: block.input ?? {} }))
        : [],
      answer: (payload, results) => {
        messages.push({ role: "assistant", content: isRecord(payload) ? payload.content : [] });
        messages.push({ role: "user", content: results.map((result) => ({ type: "tool_result", tool_use_id: result.id, content: result.output })) });
      },
    };
  }
  if (family === "openai") {
    const input: unknown[] = [{ role: "user", content: request.prompt }];
    const tools = request.tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.parameters }));
    return {
      body: () => ({ model: provider.model, instructions: request.system, input, tools, max_output_tokens: maxOutputTokens, ...effortFields(provider) }),
      calls: (payload) => isRecord(payload)
        ? list(payload.output).filter((item): item is Record<string, unknown> => isRecord(item) && item.type === "function_call")
          .map((item) => ({ id: String(item.call_id), name: String(item.name), arguments: parsedArguments(item.arguments) }))
        : [],
      answer: (payload, results) => {
        input.push(...(isRecord(payload) ? list(payload.output) : []));
        input.push(...results.map((result) => ({ type: "function_call_output", call_id: result.id, output: result.output })));
      },
    };
  }
  if (family === "gemini") {
    const contents: unknown[] = [{ role: "user", parts: [{ text: request.prompt }] }];
    const tools = [{ functionDeclarations: request.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: geminiSchema(tool.parameters) })) }];
    const content = (payload: unknown) => isRecord(payload) ? list(payload.candidates).map((candidate) => isRecord(candidate) ? candidate.content : undefined)[0] : undefined;
    return {
      body: () => ({ contents, systemInstruction: { parts: [{ text: request.system }] }, tools, generationConfig: { maxOutputTokens } }),
      calls: (payload) => {
        const reply = content(payload);
        return isRecord(reply) ? list(reply.parts).flatMap((part, index) => isRecord(part) && isRecord(part.functionCall)
          ? [{ id: `call-${index}`, name: String(part.functionCall.name), arguments: part.functionCall.args ?? {} }] : []) : [];
      },
      answer: (payload, results) => {
        contents.push(content(payload) ?? { role: "model", parts: [] });
        contents.push({ role: "user", parts: results.map((result) => ({ functionResponse: { name: result.name, response: { result: result.output } } })) });
      },
    };
  }
  // Mistral, xAI, DeepSeek and OpenAI-compatible servers share the chat completions shape.
  const messages: unknown[] = [{ role: "system", content: request.system }, { role: "user", content: request.prompt }];
  const tools = request.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));
  const message = (payload: unknown) => isRecord(payload) ? list(payload.choices).map((choice) => isRecord(choice) ? choice.message : undefined)[0] : undefined;
  return {
    body: () => ({ model: provider.model, messages, tools, max_tokens: maxOutputTokens }),
    calls: (payload) => {
      const reply = message(payload);
      return isRecord(reply) ? list(reply.tool_calls).flatMap((call) => isRecord(call) && isRecord(call.function)
        ? [{ id: String(call.id), name: String(call.function.name), arguments: parsedArguments(call.function.arguments) }] : []) : [];
    },
    answer: (payload, results) => {
      const reply = message(payload);
      messages.push({ role: "assistant", content: isRecord(reply) ? reply.content ?? null : null, tool_calls: isRecord(reply) ? reply.tool_calls : [] });
      messages.push(...results.map((result) => ({ role: "tool", tool_call_id: result.id, content: result.output })));
    },
  };
}

/**
 * Answer a question with tools: the model asks for a tool, the result goes
 * back, and so on until it answers. Every step goes through the same bounded
 * request as a single answer. After `maxSteps` rounds each further call is
 * told to answer with what it has; a model that still will not is a failure.
 */
export async function runAiAgent(
  provider: AiRuntimeProvider,
  request: AiAgentRequest,
  callTool: (call: AiToolCall) => Promise<string>,
  fetchImplementation: Fetch = fetch,
): Promise<AiAgentResponse> {
  const maxOutputTokens = request.maxOutputTokens ?? 2_000;
  validateAiRequest(provider, { system: request.system, prompt: request.prompt, maxOutputTokens, ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}) });
  const maxSteps = request.maxSteps ?? DEFAULT_MAX_STEPS;
  const { url, headers } = providerTarget(provider);
  const conversation = dialect(provider, request, maxOutputTokens);
  let toolCalls = 0;
  for (let step = 0; step <= maxSteps + 1; step += 1) {
    const payload = await postProviderJson(provider, { url, headers, body: conversation.body() }, request, fetchImplementation);
    const calls = conversation.calls(payload);
    if (calls.length === 0) {
      const { text, truncated } = readAiText(provider.id, payload);
      if (truncated) throw new AiFailure("failed", "The AI provider stopped before finishing. Try again or choose another model.");
      if (!text) throw new AiFailure("failed", "The AI provider returned no text");
      return { provider: provider.id, model: provider.model, text, toolCalls };
    }
    if (step > maxSteps) break;
    const results = [];
    for (const call of calls) {
      if (request.signal?.aborted) throw new AiFailure("cancelled", "The AI request was cancelled");
      toolCalls += 1;
      const output = step === maxSteps ? STEP_LIMIT_RESULT : (await callTool({ name: call.name, arguments: call.arguments })).slice(0, MAX_TOOL_RESULT_CHARACTERS);
      results.push({ id: call.id, name: call.name, output });
    }
    conversation.answer(payload, results);
  }
  throw new AiFailure("failed", "The assistant kept looking things up without answering. Try asking more narrowly.");
}
