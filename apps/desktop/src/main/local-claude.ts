import { AiFailure } from "@leaflogue/ai";
import { userInfo } from "node:os";
import { locateLocalCli, LOOKUP_TURNS, runLocalCliProcess, type LocalCliRequest } from "./local-cli";
import type { LocalClaudeStatus } from "@leaflogue/contracts";

/** Where the reader's own Claude Code lives, and which model it should use. */
export interface LocalClaude {
  readonly command: string;
  /** A Claude Code model alias, or "default" for whatever the reader's Claude Code uses. */
  readonly model: string;
  /** The reader's Claude folder when it is not the default (CLAUDE_CONFIG_DIR). */
  readonly configDirectory?: string;
}

/**
 * What Claude Code needs to find its program, its sign-in and its locale.
 * Everything else stays behind: an ANTHROPIC_API_KEY would switch Claude Code
 * from the reader's plan to API billing, and other providers' keys are none of
 * its business.
 */
const INHERITED_ENVIRONMENT = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TERM", "CLAUDE_CONFIG_DIR",
  "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR"];

function claudeEnvironment(claude: LocalClaude): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const name of INHERITED_ENVIRONMENT) {
    const value = process.env[name];
    if (value !== undefined) environment[name] = value;
  }
  // Isolated desktop profiles can override HOME. Claude's login belongs to the OS user.
  const user = userInfo();
  environment.HOME = user.homedir;
  environment.USER = user.username;
  environment.LOGNAME = user.username;
  delete environment.CLAUDE_CONFIG_DIR;
  if (claude.configDirectory) environment.CLAUDE_CONFIG_DIR = claude.configDirectory;
  // None of the reader's CLAUDE.md files, and none of their claude.ai connectors.
  environment.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
  environment.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  return environment;
}

/** Claude Code starts a whole program before it answers, so it gets longer than an API call. */
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Print mode with nothing but text in and text out: no tools, no plugins,
 * hooks, skills or MCP servers from the reader's setup, and no saved session.
 * A passage can contain instructions, so Claude must have nothing to act with.
 * No --safe-mode: it makes Claude Code ignore every MCP server, Leaflogue's own
 * included. Reading no settings files keeps the reader's hooks and plugins out instead.
 */
function sandboxArguments(claude: LocalClaude, request: LocalCliRequest, thoughts: boolean): string[] {
  const { mcp } = request;
  return [
    // To show its reasoning as it goes, Claude Code reports each event on a line of its own,
    // with readable thinking summaries rather than the empty blocks it sends by default.
    "--print", ...(request.onThought ? ["--output-format", "stream-json", "--verbose"] : ["--output-format", "json"]),
    ...(thoughts ? ["--thinking-display", "summarized"] : []),
    "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands",
    "--tools", "",
    // With the library: only Leaflogue's own server, and only its tools by name.
    ...(mcp ? [
      "--mcp-config", JSON.stringify({ mcpServers: { leaflogue: { command: mcp.command, args: mcp.args, ...(mcp.env ? { env: mcp.env } : {}) } } }),
      "--allowedTools", mcp.tools.map((name) => `mcp__leaflogue__${name}`).join(","),
    ] : []),
    // One reply, thought through briefly: the sidebar wants a quick answer, and a
    // passage that tries to steer Claude cannot make it run long on the reader's plan.
    // Looking things up takes a few turns more, still capped.
    "--max-turns", String(mcp ? LOOKUP_TURNS : 1),
    ...(claude.model.startsWith("claude-haiku-4") ? [] : ["--effort", request.effort ?? "low"]),
    "--system-prompt", request.system,
    ...(claude.model === "default" ? [] : ["--model", claude.model]),
  ];
}

function parseObject(stdout: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(stdout);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

const firstLine = (text: string) => text.trim().split("\n")[0]?.trim().slice(0, 200) || "no details";

const isResult = (event: unknown): event is Record<string, unknown> =>
  typeof event === "object" && event !== null && "type" in event && event.type === "result";

/** The result event, from one JSON object, an array of events, or one event per line. */
function readResult(stdout: string): Record<string, unknown> | undefined {
  const whole = parseObject(stdout);
  if (whole) return whole;
  try {
    const events: unknown = JSON.parse(stdout);
    if (Array.isArray(events)) return events.findLast(isResult);
  } catch { /* One event per line, read below. */ }
  return stdout.split("\n").map((line) => parseObject(line.trim())).findLast(isResult);
}

/** The readable thinking in one streamed event, if it is the assistant's. */
function thoughtsIn(line: string): string[] {
  const event = parseObject(line);
  if (event?.type !== "assistant" || typeof event.message !== "object" || event.message === null) return [];
  const content = (event.message as Record<string, unknown>).content;
  return Array.isArray(content)
    ? content.flatMap((block: unknown) => typeof block === "object" && block !== null && "type" in block && block.type === "thinking" && "thinking" in block && typeof block.thinking === "string" && block.thinking.trim() ? [block.thinking] : [])
    : [];
}

/** Ask the reader's own signed-in Claude Code, so their Claude plan pays for the answer. */
export async function runLocalClaude(claude: LocalClaude, request: LocalCliRequest): Promise<string> {
  const run = (thoughts: boolean) => runLocalCliProcess(claude.command, sandboxArguments(claude, request, thoughts), {
    input: request.prompt,
    ...(request.signal ? { signal: request.signal } : {}),
    timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    providerName: "Claude subscription", environment: claudeEnvironment(claude),
    ...(request.onThought ? { onLine: (line: string) => { for (const thought of thoughtsIn(line)) request.onThought?.(thought); } } : {}),
  });
  const thoughts = request.onThought !== undefined && !claude.model.startsWith("claude-haiku-4");
  let { stdout, stderr } = await run(thoughts);
  // An older Claude Code without the thinking display still answers, only without its thoughts.
  if (thoughts && !readResult(stdout) && /unknown option.{0,8}--thinking-display/iu.test(stderr)) ({ stdout, stderr } = await run(false));
  const result = readResult(stdout);
  if (!result) throw new Error(`Claude subscription stopped without an answer (${firstLine(stderr)}). Update Claude Code and try again.`);
  // Claude Code reports a missing or expired sign-in in its own words; this adapter is the one place that reads them.
  if (result.is_error !== false && typeof result.result === "string" && /not logged in|failed to authenticate|cannot be renewed|token.{0,30}expired/iu.test(result.result)) {
    throw new AiFailure("signed-out", "Claude subscription is signed out for its configured Claude folder. In Settings → AI connections, select the folder used by your signed-in Claude Code, or sign in to that folder with claude auth login.");
  }
  if (result.is_error !== false) throw new Error(`Claude subscription could not answer: ${String(result.result)}`);
  return String(result.result);
}

/**
 * The models Claude Code offers this account, from the reply to the handshake
 * its SDK opens with. No prompt is sent, so nothing is asked of a model. An
 * alias is listed as the version it stands for now, and again under its own
 * name at the end for a reader who wants to follow it.
 */
export async function listLocalClaudeModels(claude: Omit<LocalClaude, "model">): Promise<string[]> {
  const { stdout } = await runLocalCliProcess(claude.command, [
    "--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands", "--tools", "",
  ], {
    input: `${JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } })}\n`,
    timeoutMs: MODELS_TIMEOUT_MS, providerName: "Claude subscription", environment: claudeEnvironment({ ...claude, model: "default" }),
  });
  const reply = stdout.split("\n").map((line) => parseObject(line.trim())).find((event) => event?.type === "control_response");
  const models = (reply?.response as { response?: { models?: unknown } } | undefined)?.response?.models;
  if (!Array.isArray(models)) return [];
  const versions: string[] = [];
  const aliases: string[] = [];
  for (const model of models as ({ value?: unknown; resolvedModel?: unknown } | null)[]) {
    if (typeof model?.value !== "string" || model.value === "default") continue;
    const version = typeof model.resolvedModel === "string" ? model.resolvedModel : model.value;
    versions.push(version);
    if (version !== model.value) aliases.push(model.value);
  }
  return [...versions, ...aliases];
}

const MODELS_TIMEOUT_MS = 15_000;
const AUTH_TIMEOUT_MS = 15_000;

export const locateLocalClaude = (command: string | undefined, where?: { home: string; path: string }) => locateLocalCli("claude", command, where);

/** Find the reader's Claude Code and whether it is signed in. */
export async function findLocalClaude(
  settings: { readonly command?: string; readonly configDirectory?: string },
  where?: { home: string; path: string },
): Promise<LocalClaudeStatus> {
  const command = locateLocalClaude(settings.command, where);
  if (!command) return { state: "missing" };
  const claude: LocalClaude = { command, model: "default", ...(settings.configDirectory ? { configDirectory: settings.configDirectory } : {}) };
  const status = parseObject((await runLocalCliProcess(claude.command, ["auth", "status", "--json"], { timeoutMs: AUTH_TIMEOUT_MS, providerName: "Claude subscription", environment: claudeEnvironment(claude) })).stdout);
  if (status?.loggedIn !== true) return { state: "signed-out", command };
  return { state: "ready", command, ...(typeof status.subscriptionType === "string" ? { plan: status.subscriptionType } : {}) };
}
