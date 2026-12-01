import { userInfo } from "node:os";
import type { LocalCodexRuntime } from "@leaflogue/ai";
import { locateLocalCli, runLocalCliProcess, type LocalCliRequest } from "./local-cli";

/** Reuse the bounded, cancellable CLI process with a Codex-specific wire adapter. */
export async function runLocalCodex(runtime: LocalCodexRuntime, request: LocalCliRequest): Promise<string> {
  const command = locateLocalCli("codex", runtime.command);
  if (!command) throw new Error("Codex was not found. Choose its executable in AI connections.");
  const user = userInfo();
  const environment: NodeJS.ProcessEnv = { HOME: user.homedir, USER: user.username, LOGNAME: user.username };
  for (const key of ["PATH", "LANG", "LC_ALL", "TMPDIR", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  if (runtime.configDirectory) environment.CODEX_HOME = runtime.configDirectory;
  const args = [
    "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--json",
    "-c", 'forced_login_method="chatgpt"', "-c", "project_doc_max_bytes=0", "-c", "skills.include_instructions=false",
    "-c", "features.code_mode_host=false", "-c", "features.shell_tool=false", "-c", "features.apps=false", "-c", "features.browser_use=false",
    "-c", "features.computer_use=false", "-c", "features.multi_agent=false", "-c", "features.multi_agent_v2=false",
    "-c", "web_search=\"disabled\"", "-c", "mcp_servers={}", "-c", "model_reasoning_effort=\"low\"",
    ...(runtime.model === "default" ? [] : ["--model", runtime.model]), "-",
  ];
  const { stdout, stderr, exitCode } = await runLocalCliProcess(command, args, {
    input: `${request.system}\n\n${request.prompt}`, timeoutMs: request.timeoutMs ?? 120_000,
    ...(request.signal ? { signal: request.signal } : {}), providerName: "Codex subscription", environment,
  });
  let answer: string | undefined;
  let completed = false;
  let failure: string | undefined;
  for (const line of stdout.split("\n").filter(Boolean)) {
    let event: unknown;
    try { event = JSON.parse(line); } catch { throw new Error("Codex returned an invalid response. Update Codex and try again."); }
    if (typeof event !== "object" || event === null) throw new Error("Codex returned an invalid event");
    const value = event as Record<string, unknown>;
    if (value.type === "turn.completed") completed = true;
    if (value.type === "error" && typeof value.message === "string") failure = value.message;
    if (value.type === "turn.failed") {
      completed = false;
      const error = value.error;
      if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") failure = error.message;
    }
    if (value.type === "item.completed" && typeof value.item === "object" && value.item !== null) {
      const item = value.item as Record<string, unknown>;
      if (item.type === "agent_message" && typeof item.text === "string") answer = item.text;
    }
  }
  if (!answer || !completed || exitCode !== 0) {
    const detail = (failure ?? stderr).trim().split("\n")[0]?.slice(0, 200);
    throw new Error(`Codex subscription could not answer${detail ? `: ${detail}` : ". Check its login and CLI version."} Sign in to the configured folder with codex login if needed.`);
  }
  return answer;
}
