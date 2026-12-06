import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_ASSISTANT_PROPOSALS, type AppStateSnapshot, type AssistantProposal, type AssistantProposalCard } from "@leaflogue/contracts";
import { allowedTools, type ToolPermissions } from "./library-tools";
import type { LocalCliMcp } from "./local-cli";

/** How long one answer's session may be used; a subscription CLI is given a little over its own time limit. */
const SESSION_MS = 10 * 60_000;
const KINDS: ReadonlySet<AssistantProposal["kind"]> = new Set(["keep_quote", "add_to_thread", "tag_quote", "set_status", "open"]);

/** How to start Leaflogue as an MCP server: the same command an outside agent is given. */
export interface McpCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * One subscription answer's link to the library: a private folder in the
 * temporary directory holding the reader's view and what they allowed, the
 * MCP server command that reads it, and the suggestions that come back.
 * Disposing removes the folder, which also ends the session for any server
 * still running.
 */
export function createAssistantSession(input: { readonly appState?: AppStateSnapshot; readonly permissions: ToolPermissions; readonly mcp: McpCommand; readonly now?: number }): {
  readonly mcp: LocalCliMcp;
  readonly proposals: () => readonly AssistantProposalCard[];
  readonly dispose: () => void;
} {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-assistant-"));
  writeFileSync(join(directory, "app-state.json"), JSON.stringify({
    expiresAt: (input.now ?? Date.now()) + SESSION_MS,
    permissions: input.permissions,
    ...(input.permissions.state && input.appState ? { appState: input.appState } : {}),
  }), { mode: 0o600 });
  return {
    mcp: {
      command: input.mcp.command,
      args: [...input.mcp.args, `--assistant-session=${directory}`],
      ...(input.mcp.env ? { env: input.mcp.env } : {}),
      tools: allowedTools(input.permissions).map(({ name }) => name),
    },
    proposals: () => {
      let text: string;
      try { text = readFileSync(join(directory, "proposals.jsonl"), "utf8"); } catch { return []; }
      return text.split("\n").filter(Boolean).slice(0, MAX_ASSISTANT_PROPOSALS).flatMap((line) => {
        try {
          const card = JSON.parse(line) as AssistantProposalCard;
          return typeof card.id === "string" && KINDS.has(card.proposal?.kind) ? [card] : [];
        } catch { return []; }
      });
    },
    dispose: () => rmSync(directory, { recursive: true, force: true }),
  };
}
