import { isAiModelId, LOCAL_CLAUDE_PROVIDER_ID, LOCAL_CODEX_PROVIDER_ID } from "@leaflogue/ai";
import type { AiConnectionSummary } from "@leaflogue/contracts";
import { listLocalClaudeModels } from "./local-claude";
import { locateLocalCli } from "./local-cli";
import { listLocalCodexModels } from "./local-codex";

/** A CLI's models change with its version and the account's plan, so an answer is kept for a day at most. */
const REMEMBERED_MS = 24 * 60 * 60 * 1_000;
const MAX_MODELS = 100;

interface Subscription { readonly executable: string; readonly command?: string; readonly configDirectory?: string }

/** Which program a subscription connection runs, and for which account. */
function subscription(connection: AiConnectionSummary): Subscription | undefined {
  const at = (executable: string, command: string | undefined, configDirectory: string | undefined): Subscription =>
    ({ executable, ...(command ? { command } : {}), ...(configDirectory ? { configDirectory } : {}) });
  if (connection.provider === LOCAL_CLAUDE_PROVIDER_ID) return at("claude", connection.claudeCommand, connection.claudeConfigDirectory);
  if (connection.provider === LOCAL_CODEX_PROVIDER_ID) return at("codex", connection.codexCommand, connection.codexConfigDirectory);
  return undefined;
}

async function ask({ executable, command: chosen, configDirectory }: Subscription): Promise<readonly string[] | null> {
  const command = locateLocalCli(executable, chosen);
  if (!command) return null;
  const list = executable === "claude" ? listLocalClaudeModels : listLocalCodexModels;
  try {
    const reported = (await list({ command, ...(configDirectory ? { configDirectory } : {}) })).filter(isAiModelId);
    // "default" is Leaflogue's own word for leaving the choice to the CLI.
    return reported.length ? [...new Set(["default", ...reported])].slice(0, MAX_MODELS) : null;
  } catch {
    // An older CLI, or one that changed how it answers: the built-in list still works.
    return null;
  }
}

const remembered = new Map<string, { readonly at: number; readonly models: Promise<readonly string[] | null> }>();

/** The models a subscription's CLI offers its account, or null when it does not say. */
export function reportedModels(connection: AiConnectionSummary, refresh = false, now: number = Date.now()): Promise<readonly string[] | null> {
  const target = subscription(connection);
  if (!target) return Promise.resolve(null);
  // Keyed by program and account, so changing either in Settings asks again.
  const key = JSON.stringify([target.executable, target.command, target.configDirectory]);
  const kept = remembered.get(key);
  if (kept && !refresh && now - kept.at < REMEMBERED_MS) return kept.models;
  const entry = { at: now, models: ask(target) };
  remembered.set(key, entry);
  // No answer is not worth remembering: the reader may install or update the CLI next. An earlier answer still is.
  void entry.models.then(async (models) => {
    if (models) return;
    const earlier = await kept?.models;
    if (remembered.get(key) !== entry) return;
    if (kept && earlier) remembered.set(key, kept); else remembered.delete(key);
  });
  return entry.models;
}
