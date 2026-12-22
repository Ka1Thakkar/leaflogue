import { AiFailure } from "@leaflogue/ai";
import type { LocalCodexRuntime } from "@leaflogue/ai";
import { baseCliEnvironment, locateLocalCli, runLocalCliProcess, type LocalCliRequest } from "./local-cli";

/** A TOML basic string; JSON's escaping is valid TOML for the paths and words passed here. */
const toml = (value: string) => JSON.stringify(value);

/**
 * No MCP servers from the reader's setup. With the library, only Leaflogue's
 * own server for this answer, its tools approved without asking, since they
 * read or merely suggest.
 */
export function codexMcpArguments(request: LocalCliRequest): string[] {
  const { mcp } = request;
  if (!mcp) return ["-c", "mcp_servers={}"];
  return [
    "-c", `mcp_servers.leaflogue.command=${toml(mcp.command)}`,
    "-c", `mcp_servers.leaflogue.args=[${mcp.args.map(toml).join(",")}]`,
    ...(mcp.env ? ["-c", `mcp_servers.leaflogue.env={${Object.entries(mcp.env).map(([key, value]) => `${key}=${toml(value)}`).join(",")}}`] : []),
    "-c", `mcp_servers.leaflogue.enabled_tools=[${mcp.tools.map(toml).join(",")}]`,
    // Without this, "never" refuses every call: Codex asks before each MCP tool by default.
    "-c", "mcp_servers.leaflogue.default_tools_approval_mode=\"approve\"",
    "-c", "approval_policy=\"never\"",
  ];
}

/** A reasoning summary Codex reported on one line, when the model gave one. */
export function codexThought(line: string): string | undefined {
  try {
    const event = JSON.parse(line) as unknown;
    if (typeof event !== "object" || event === null || !("type" in event) || event.type !== "item.completed" || !("item" in event)) return undefined;
    const item = event.item as Record<string, unknown> | null;
    return item?.type === "reasoning" && typeof item.text === "string" && item.text.trim() ? item.text : undefined;
  } catch { return undefined; }
}

function codexEnvironment(configDirectory: string | undefined): NodeJS.ProcessEnv {
  const environment = baseCliEnvironment();
  if (configDirectory) environment.CODEX_HOME = configDirectory;
  return environment;
}

/** The models Codex offers the signed-in account, from its own catalogue; the ones it hides stay hidden. */
export async function listLocalCodexModels(codex: { readonly command: string; readonly configDirectory?: string }): Promise<string[]> {
  const { stdout, exitCode } = await runLocalCliProcess(codex.command, ["-c", "mcp_servers={}", "debug", "models"], {
    timeoutMs: 15_000, providerName: "Codex subscription", environment: codexEnvironment(codex.configDirectory),
  });
  if (exitCode !== 0) return [];
  const { models } = JSON.parse(stdout) as { models?: unknown };
  if (!Array.isArray(models)) return [];
  return (models as ({ slug?: unknown; visibility?: unknown } | null)[])
    .flatMap((model) => typeof model?.slug === "string" && model.visibility === "list" ? [model.slug] : []);
}

/** Reuse the bounded, cancellable CLI process with a Codex-specific wire adapter. */
export async function runLocalCodex(runtime: LocalCodexRuntime, request: LocalCliRequest): Promise<string> {
  const command = locateLocalCli("codex", runtime.command);
  if (!command) throw new AiFailure("not-found", "Codex was not found. Choose its executable in AI connections.");
  const environment = codexEnvironment(runtime.configDirectory);
  // Code mode, the model writing code, stays off. Its host stays on: Codex runs every tool through it, MCP included.
  const args = [
    "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--json",
    "-c", 'forced_login_method="chatgpt"', "-c", "project_doc_max_bytes=0", "-c", "skills.include_instructions=false",
    "-c", "features.code_mode=false", "-c", "features.code_mode_only=false", "-c", "features.shell_tool=false", "-c", "features.apps=false", "-c", "features.browser_use=false",
    "-c", "features.computer_use=false", "-c", "features.multi_agent=false", "-c", "features.multi_agent_v2=false",
    "-c", "web_search=\"disabled\"", ...codexMcpArguments(request), "-c", `model_reasoning_effort=${toml(request.effort ?? "low")}`,
    ...(request.onThought ? ["-c", "model_reasoning_summary=\"auto\""] : []),
    ...(runtime.model === "default" ? [] : ["--model", runtime.model]), "-",
  ];
  const { stdout, stderr, exitCode } = await runLocalCliProcess(command, args, {
    input: `${request.system}\n\n${request.prompt}`, timeoutMs: request.timeoutMs ?? 120_000,
    ...(request.signal ? { signal: request.signal } : {}), providerName: "Codex subscription", environment,
    ...(request.onThought ? { onLine: (line: string) => { const thought = codexThought(line); if (thought) request.onThought?.(thought); } } : {}),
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
    // Codex reports a missing sign-in in its own words; this adapter is the one place that reads them.
    const signedOut = /not logged in|login|unauthori[sz]ed|401|expired/iu.test(detail ?? "");
    throw new AiFailure(signedOut ? "signed-out" : "failed", `Codex subscription could not answer${detail ? `: ${detail}` : ". Check its login and CLI version."} Sign in to the configured folder with codex login if needed.`);
  }
  return answer;
}
