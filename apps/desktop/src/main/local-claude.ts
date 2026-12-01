import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { delimiter, join } from "node:path";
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
  return environment;
}

export interface LocalClaudeRequest {
  readonly system: string;
  readonly prompt: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/** Claude Code starts a whole program before it answers, so it gets longer than an API call. */
const DEFAULT_TIMEOUT_MS = 120_000;
/** The same ceiling an API provider's response gets. */
const MAX_OUTPUT_CHARACTERS = 2 * 1024 * 1024;
const MAX_ERROR_CHARACTERS = 8 * 1024;

/**
 * Print mode with nothing but text in and text out: no tools, no plugins,
 * hooks, skills or MCP servers from the reader's setup, and no saved session.
 * A passage can contain instructions, so Claude must have nothing to act with.
 */
function sandboxArguments(claude: LocalClaude, request: LocalClaudeRequest): string[] {
  return [
    "--print", "--output-format", "json",
    "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands",
    "--tools", "",
    // One reply, thought through briefly: the sidebar wants a quick answer, and a
    // passage that tries to steer Claude cannot make it run long on the reader's plan.
    "--max-turns", "1", "--effort", "low",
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

interface ProcessOutput {
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Run Claude Code once from an empty folder of its own (so no project's
 * CLAUDE.md or settings come along), with a trimmed environment, bounded
 * output, a time limit and cancellation.
 */
function runClaudeProcess(claude: LocalClaude, args: readonly string[], options: { readonly input?: string; readonly signal?: AbortSignal; readonly timeoutMs: number }): Promise<ProcessOutput> {
  if (options.signal?.aborted) return Promise.reject(new Error("The AI request was cancelled"));
  const workingDirectory = mkdtempSync(join(tmpdir(), "leaflogue-claude-"));
  return new Promise<ProcessOutput>((resolve, reject) => {
    const child = spawn(claude.command, args, {
      cwd: workingDirectory,
      env: claudeEnvironment(claude),
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      outcome();
    };
    const stop = (message: string) => finish(() => { child.kill("SIGKILL"); reject(new Error(message)); });
    const onAbort = () => stop("The AI request was cancelled");
    const timer = setTimeout(() => stop("Claude subscription took too long to answer"), options.timeoutMs);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_CHARACTERS) stop("Claude subscription sent an answer too large to use");
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { if (stderr.length < MAX_ERROR_CHARACTERS) stderr += chunk; });
    child.on("error", (error: NodeJS.ErrnoException) => finish(() => reject(error.code === "ENOENT" || error.code === "EACCES"
      ? new Error("Claude Code was not found on this computer. Install it or choose where it is in Settings.")
      : error)));
    child.on("close", () => finish(() => resolve({ stdout, stderr })));
    // A Claude Code that exits before reading its input must not crash the app.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input ?? "");
  }).finally(() => rmSync(workingDirectory, { recursive: true, force: true }));
}

/** Ask the reader's own signed-in Claude Code, so their Claude plan pays for the answer. */
export async function runLocalClaude(claude: LocalClaude, request: LocalClaudeRequest): Promise<string> {
  const { stdout, stderr } = await runClaudeProcess(claude, sandboxArguments(claude, request), {
    input: request.prompt,
    ...(request.signal ? { signal: request.signal } : {}),
    timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
  let result = parseObject(stdout);
  if (!result) {
    try {
      const events: unknown = JSON.parse(stdout);
      if (Array.isArray(events)) {
        result = events.findLast((event: unknown): event is Record<string, unknown> =>
          typeof event === "object" && event !== null && "type" in event && event.type === "result");
      }
    } catch { /* The bounded CLI diagnostic below explains malformed output. */ }
  }
  if (!result) throw new Error(`Claude subscription stopped without an answer (${firstLine(stderr)}). Update Claude Code and try again.`);
  if (result.is_error !== false && typeof result.result === "string" && /not logged in/iu.test(result.result)) {
    throw new Error("Claude subscription is signed out for its configured Claude folder. In Settings → AI connections, select the folder used by your signed-in Claude Code, or sign in to that folder with claude auth login.");
  }
  if (result.is_error !== false) throw new Error(`Claude subscription could not answer: ${String(result.result)}`);
  return String(result.result);
}

const AUTH_TIMEOUT_MS = 15_000;

/** The usual install folders, for an app opened from the Dock that never sees the shell's PATH. */
function candidateCommands(home: string, path: string): string[] {
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  return [
    join(home, ".local", "bin", name),
    join(home, ".claude", "local", name),
    ...path.split(delimiter).filter(Boolean).map((folder) => join(folder, name)),
  ];
}

/** The app's PATH plus the package-manager folders a Dock-launched app leaves out. */
const searchPath = () => [process.env.PATH ?? "", ...(process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"])].join(delimiter);

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

interface SearchPlaces {
  readonly home: string;
  readonly path: string;
}

/** The reader's chosen Claude Code if it runs, else the first one in the usual places. */
export function locateLocalClaude(command: string | undefined, where: SearchPlaces = { home: homedir(), path: searchPath() }): string | undefined {
  if (command) return isExecutable(command) ? command : undefined;
  return candidateCommands(where.home, where.path).find(isExecutable);
}

/** Find the reader's Claude Code and whether it is signed in. */
export async function findLocalClaude(
  settings: { readonly command?: string; readonly configDirectory?: string },
  where?: SearchPlaces,
): Promise<LocalClaudeStatus> {
  const command = locateLocalClaude(settings.command, where);
  if (!command) return { state: "missing" };
  const claude: LocalClaude = { command, model: "default", ...(settings.configDirectory ? { configDirectory: settings.configDirectory } : {}) };
  const status = parseObject((await runClaudeProcess(claude, ["auth", "status", "--json"], { timeoutMs: AUTH_TIMEOUT_MS })).stdout);
  if (status?.loggedIn !== true) return { state: "signed-out", command };
  return { state: "ready", command, ...(typeof status.subscriptionType === "string" ? { plan: status.subscriptionType } : {}) };
}
