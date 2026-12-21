import { z } from "zod";
import {
  CHAT_OUT_OF_SCOPE, chatAgentRequest, chatRequest, chatScopeRequest, companionInScope, CUSTOM_AGENT_PROVIDER_ID, isLocalAiProvider,
  parseCompanionAnswer, runAiAgent, type AiEffort, type AiRuntime, type AiRuntimeProvider, type AiTool, type ChatAccess,
} from "@leaflogue/ai";
import { boundedThought, MAX_ASSISTANT_STEPS, type AiChatRequest, type AssistantAccess, type AssistantStep, type PassageExplanation } from "@leaflogue/contracts";
import { createAssistantSession } from "./assistant-session";
import { allowedTools, citeQuotes, describeToolCall, linkCards, proposalCollector, type LibraryTool, type ToolPermissions, type ToolReader } from "@leaflogue/library-tools";
import type { LocalCliMcp, McpCommand } from "./local-cli";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type Generate = (runtime: AiRuntime, request: { readonly system: string; readonly prompt: string; readonly maxOutputTokens?: number; readonly effort?: AiEffort; readonly signal: AbortSignal; readonly mcp?: LocalCliMcp; readonly onThought?: (text: string) => void }) => Promise<{ readonly provider: string; readonly model: string; readonly text: string }>;

/** Each tool's arguments as JSON Schema, for providers that take tools over their API. */
const schemaOf = (tool: LibraryTool) => z.toJSONSchema(z.object(tool.input)) as Record<string, unknown>;

/**
 * The answer's way so far: its look-ups and thoughts in the order they
 * happened, told to the reader whenever one is added. Steps recorded
 * elsewhere, such as by a CLI's MCP server, join in by time.
 */
function stepTrail(onSteps: ((steps: readonly AssistantStep[]) => void) | undefined, recorded: () => readonly AssistantStep[] = () => []) {
  const own: AssistantStep[] = [];
  let shown = 0;
  const steps = () => [...recorded(), ...own].sort((a, b) => a.at - b.at).slice(0, MAX_ASSISTANT_STEPS);
  const report = () => {
    const current = steps();
    if (current.length !== shown) { shown = current.length; onSteps?.(current); }
    return current;
  };
  const add = (step: AssistantStep) => { if (own.length < MAX_ASSISTANT_STEPS) own.push(step); report(); };
  return {
    tool: (tool: string, title: string) => add({ tool, title, at: Date.now() }),
    thought: (text: string) => { const kept = boundedThought(text); if (kept) add({ kind: "thought", text: kept, at: Date.now() }); },
    report,
  };
}

/**
 * One Assistant answer with what the reader allowed it. An API provider looks
 * things up in a bounded loop; Claude Code and Codex reach the same tools
 * through Leaflogue's MCP server for this one answer; a custom agent, which
 * is any program, gets no tools and only the reader's view if allowed. With
 * every switch off it is the plain chat. Suggestions come back as cards;
 * nothing here writes to the library.
 */
export async function answerWithAssistant(deps: {
  readonly runtime: AiRuntime;
  readonly access: AssistantAccess;
  readonly request: AiChatRequest;
  readonly signal: AbortSignal;
  readonly library: ToolReader;
  readonly generate: Generate;
  readonly mcp: () => McpCommand;
  /** The app's own folder for subscription-CLI sessions. */
  readonly sessions: string;
  readonly fetch?: Fetch;
  /** Whether a book has a file to open in the reader, so the reply can link a quote there. */
  readonly hasReaderFile?: (bookId: string) => boolean;
  /** Told the answer's steps so far each time one is added, for the reader to watch. */
  readonly onSteps?: (steps: readonly AssistantStep[]) => void;
  /** How often a subscription CLI's steps are read while it works. */
  readonly stepPollMs?: number;
}): Promise<PassageExplanation> {
  const { runtime, access, request, signal } = deps;
  // What this turn may do: the reader's switches, with their view only when it came along.
  const permissions: ToolPermissions = { ...access, appState: access.appState && request.appState !== undefined };
  const chat: ChatAccess = permissions;
  const anything = permissions.library || permissions.appState || permissions.suggestions;

  // A short classifier answers first, so an unrelated request never reaches the tools.
  // What the reader has open goes with the question itself, so "this book" never waits on a tool call.
  const viewing = permissions.appState ? request.appState : undefined;
  const scope = chatScopeRequest(request.question, request.history, anything ? chat : undefined, viewing);
  const verdict = await deps.generate(runtime, { system: scope.system ?? "", prompt: scope.prompt, ...(scope.maxOutputTokens ? { maxOutputTokens: scope.maxOutputTokens } : {}), ...(scope.effort ? { effort: scope.effort } : {}), signal });
  if (!companionInScope(verdict.text)) return { providerId: verdict.provider, model: verdict.model, explanation: CHAT_OUT_OF_SCOPE, saveable: false };

  if (!anything) {
    const plain = chatRequest(request.question, request.history);
    const response = await deps.generate(runtime, { system: plain.system ?? "", prompt: plain.prompt, ...(plain.maxOutputTokens ? { maxOutputTokens: plain.maxOutputTokens } : {}), signal });
    return { providerId: response.provider, model: response.model, explanation: parseCompanionAnswer(response.text), saveable: false };
  }

  const prompt = chatAgentRequest(request.question, request.history, chat, viewing);
  if (!isLocalAiProvider(runtime.id)) {
    const tools = allowedTools(permissions);
    const collector = { ...proposalCollector(permissions.appState ? request.appState : undefined), ...(deps.hasReaderFile ? { hasReaderFile: deps.hasReaderFile } : {}) };
    const offered: AiTool[] = tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: schemaOf(tool) }));
    const trail = stepTrail(deps.onSteps);
    const answer = await runAiAgent(runtime as AiRuntimeProvider, { system: prompt.system, prompt: prompt.prompt, tools: offered, maxOutputTokens: 2_000, signal, onThought: trail.thought }, async ({ name, arguments: args }) => {
      const tool = tools.find((candidate) => candidate.name === name);
      if (!tool) return JSON.stringify({ error: `There is no tool called ${name}.` });
      const parsed = z.object(tool.input).safeParse(args);
      if (!parsed.success) return JSON.stringify({ error: "Those arguments do not fit this tool.", issues: parsed.error.issues.slice(0, 5).map((issue) => issue.message) });
      trail.tool(name, await describeToolCall(deps.library, name, parsed.data));
      try { return JSON.stringify(await tool.run(deps.library, parsed.data, collector)); }
      catch (error) { return JSON.stringify({ error: error instanceof Error ? error.message : "The tool could not run." }); }
    }, deps.fetch);
    const steps = trail.report();
    // A quote the reply wrote without its link is cited from the quotes the look-ups returned.
    return { providerId: answer.provider, model: answer.model, explanation: linkCards(citeQuotes(parseCompanionAnswer(answer.text), collector.quotes()), collector.named()), saveable: false, proposals: collector.cards(), lookups: answer.toolCalls, ...(steps.length ? { steps } : {}) };
  }

  if (runtime.id === CUSTOM_AGENT_PROVIDER_ID) {
    // Any program the reader set up: it gets no tools, only their view if they allow it.
    const own = chatAgentRequest(request.question, request.history, { library: false, appState: permissions.appState, suggestions: false }, viewing);
    const response = await deps.generate(runtime, { system: own.system, prompt: own.prompt, signal });
    return { providerId: response.provider, model: response.model, explanation: parseCompanionAnswer(response.text), saveable: false };
  }

  const session = createAssistantSession({ root: deps.sessions, ...(request.appState ? { appState: request.appState } : {}), permissions, mcp: deps.mcp() });
  // The CLI's server writes each look-up into the session, read as it works; its thoughts come from the CLI itself.
  const trail = stepTrail(deps.onSteps, session.steps);
  const watch = deps.onSteps ? setInterval(trail.report, deps.stepPollMs ?? 400) : undefined;
  try {
    const response = await deps.generate(runtime, { system: prompt.system, prompt: prompt.prompt, signal, mcp: session.mcp, onThought: trail.thought });
    const steps = trail.report();
    return { providerId: response.provider, model: response.model, explanation: linkCards(citeQuotes(parseCompanionAnswer(response.text), session.quotes()), session.cards()), saveable: false, proposals: session.proposals(), ...(steps.length ? { steps } : {}) };
  } finally {
    if (watch) clearInterval(watch);
    session.dispose();
  }
}
