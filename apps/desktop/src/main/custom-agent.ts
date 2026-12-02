import { userInfo } from "node:os";
import type { CustomAgentRuntime } from "@leaflogue/ai";
import { runLocalCliProcess, type LocalCliRequest } from "./local-cli";

/**
 * Explicit adapter protocol for user-owned programs. A wrapper reads one JSON
 * object from stdin ({version, system, prompt, model}) and writes plain text to
 * stdout. Arguments are literal: no shell or prompt substitution is involved.
 * The program is trusted by the user; unlike the built-in subscription adapters,
 * Leaflogue cannot control tools that an arbitrary executable may enable.
 */
export async function runCustomAgent(runtime: CustomAgentRuntime, request: LocalCliRequest): Promise<string> {
  const user = userInfo();
  const environment: NodeJS.ProcessEnv = { HOME: user.homedir, USER: user.username, LOGNAME: user.username };
  for (const key of ["PATH", "LANG", "LC_ALL", "TMPDIR", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  const { stdout, exitCode } = await runLocalCliProcess(runtime.command, runtime.args, {
    input: JSON.stringify({ version: 1, system: request.system, prompt: request.prompt, model: runtime.model }),
    environment, providerName: "Custom local agent", timeoutMs: request.timeoutMs ?? 120_000,
    ...(request.signal ? { signal: request.signal } : {}),
  });
  if (exitCode !== 0) throw new Error("The local agent exited without an answer. Check its configuration and login in a terminal.");
  const answer = stdout.trim();
  if (!answer) throw new Error("The local agent returned an empty answer. It must write plain text to stdout.");
  return answer;
}
