import type { AiEffort } from "@leaflogue/ai";
import { AiFailure } from "@leaflogue/ai";
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";

const MAX_OUTPUT_CHARACTERS = 2 * 1024 * 1024;
const MAX_ERROR_CHARACTERS = 8 * 1024;

export interface LocalCliRequest {
  readonly system: string;
  readonly prompt: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Leaflogue's own MCP server for this one answer, and the only tools the CLI may call. */
  readonly mcp?: LocalCliMcp;
  /** How hard the CLI's model thinks; brief when the reader has not chosen. */
  readonly effort?: AiEffort;
  /** Told each summary of the model's reasoning as the CLI reports it. */
  readonly onThought?: (text: string) => void;
}

/** How to start Leaflogue as an MCP server: the same command an outside agent is given. */
export interface McpCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

/** Leaflogue's MCP server for one CLI answer, and the only tools that CLI may call. */
export interface LocalCliMcp extends McpCommand {
  readonly tools: readonly string[];
}

/** Turns a CLI may take when it can look things up: a few look-ups, then an answer. */
export const LOOKUP_TURNS = 12;

interface ProcessOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}

/**
 * Run a subscription CLI once from an empty folder of its own (so no project's
 * CLAUDE.md or settings come along), with a trimmed environment, bounded
 * output, a time limit and cancellation.
 */
/** Variables a CLI may see: the user's identity and locale, paths and temp folders; never keys or tokens from Leaflogue's own environment. */
const PASSED_THROUGH = ["PATH", "LANG", "LC_ALL", "TMPDIR", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"] as const;

/** The trimmed environment every local CLI adapter starts from; adapters add only what they need. */
export function baseCliEnvironment(): NodeJS.ProcessEnv {
  const user = userInfo();
  const environment: NodeJS.ProcessEnv = { HOME: user.homedir, USER: user.username, LOGNAME: user.username };
  for (const key of PASSED_THROUGH) if (process.env[key] !== undefined) environment[key] = process.env[key];
  return environment;
}

/** Each whole line of a CLI's output as it arrives, for one that reports events as it works. */
export type OutputLines = (line: string) => void;

export function runLocalCliProcess(command: string, args: readonly string[], options: { readonly input?: string; readonly signal?: AbortSignal; readonly timeoutMs: number; readonly providerName: string; readonly environment: NodeJS.ProcessEnv; readonly onLine?: OutputLines }): Promise<ProcessOutput> {
  if (options.signal?.aborted) return Promise.reject(new AiFailure("cancelled", "The AI request was cancelled"));
  const workingDirectory = mkdtempSync(join(tmpdir(), "leaflogue-ai-"));
  return new Promise<ProcessOutput>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: workingDirectory,
      // npm-installed CLIs use /usr/bin/env node; its sibling node must also
      // be discoverable when the app was launched from the Dock.
      env: { ...options.environment, PATH: [dirname(command), options.environment.PATH ?? ""].join(delimiter) },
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
    const stop = (failure: Error) => finish(() => { child.kill("SIGKILL"); reject(failure); });
    const onAbort = () => stop(new AiFailure("cancelled", "The AI request was cancelled"));
    const timer = setTimeout(() => stop(new AiFailure("timeout", `${options.providerName} took too long to answer`)), options.timeoutMs);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    let lineStart = 0;
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_CHARACTERS) { stop(new Error(`${options.providerName} sent an answer too large to use`)); return; }
      if (!options.onLine) return;
      for (let end = stdout.indexOf("\n", lineStart); end !== -1; end = stdout.indexOf("\n", lineStart)) {
        const line = stdout.slice(lineStart, end).trim();
        lineStart = end + 1;
        // A listener's mistake must never cost the answer.
        if (line) try { options.onLine(line); } catch { /* ignored */ }
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { if (stderr.length < MAX_ERROR_CHARACTERS) stderr += chunk; });
    child.on("error", (error: NodeJS.ErrnoException) => finish(() => reject(error.code === "ENOENT" || error.code === "EACCES"
      ? new AiFailure("not-found", `${options.providerName} was not found on this computer. Install it or choose where it is in Settings.`)
      : error)));
    child.on("close", (exitCode) => finish(() => resolve({ stdout, stderr, exitCode })));
    // A Claude Code that exits before reading its input must not crash the app.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input ?? "");
  }).finally(() => rmSync(workingDirectory, { recursive: true, force: true }));
}

/** The usual install folders, for an app opened from the Dock that never sees the shell's PATH. */
function candidateCommands(home: string, path: string, executable: string): string[] {
  const name = process.platform === "win32" ? `${executable}.exe` : executable;
  return [
    join(home, ".local", "bin", name),
    ...(executable === "claude" ? [join(home, ".claude", "local", name)] : []),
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

/** The chosen executable if it runs, else the first one in the usual places. */
export function locateLocalCli(executable: string, command: string | undefined, where: SearchPlaces = { home: userInfo().homedir, path: searchPath() }): string | undefined {
  if (command) return isExecutable(command) ? command : undefined;
  return candidateCommands(where.home, where.path, executable).find(isExecutable);
}
