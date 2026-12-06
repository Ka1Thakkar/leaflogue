import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AssistantProposal, AssistantProposalCard } from "@leaflogue/contracts";
import type { ToolSession } from "./library-tools";

/** At most this many suggestions from outside agents wait for the reader at once. */
export const MAX_PENDING_SUGGESTIONS = 50;
const MAX_FILE_BYTES = 512 * 1024;
const KINDS: ReadonlySet<string> = new Set(["keep_quote", "add_to_thread", "tag_quote", "set_status", "open"]);

/** Beside the MCP access file: suggestions outside agents made, waiting in the app's bell. */
export function outsideSuggestionsFile(accessFile: string): string { return join(dirname(accessFile), "agent-suggestions.jsonl"); }

/** Waiting suggestions, oldest first; anything unreadable is skipped, never acted on. */
export function listOutsideSuggestions(file: string): readonly (AssistantProposalCard & { readonly at: number })[] {
  let text: string;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) return [];
    text = readFileSync(file, "utf8");
  } catch { return []; }
  return text.split("\n").filter(Boolean).slice(0, MAX_PENDING_SUGGESTIONS).flatMap((line) => {
    try {
      const card = JSON.parse(line) as { id?: unknown; at?: unknown; proposal?: { kind?: unknown } };
      return typeof card.id === "string" && typeof card.at === "number" && typeof card.proposal?.kind === "string" && KINDS.has(card.proposal.kind)
        ? [card as AssistantProposalCard & { at: number }] : [];
    } catch { return []; }
  });
}

/** An outside agent's suggestions go to the waiting list; nothing in the library changes. */
export function outsideSuggestionSession(file: string, now: () => number = Date.now): ToolSession {
  return {
    propose(proposal: AssistantProposal) {
      if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error("The suggestions file must not be a symbolic link");
      if (listOutsideSuggestions(file).length >= MAX_PENDING_SUGGESTIONS) throw new Error("Too many suggestions are waiting. Ask the reader to review them in Leaflogue first.");
      const id = randomUUID();
      appendFileSync(file, `${JSON.stringify({ id, at: now(), proposal })}\n`, { mode: 0o600 });
      return id;
    },
  };
}

/** The reader confirmed or dismissed one: it leaves the list either way. */
export function removeOutsideSuggestion(file: string, id: string): void {
  const kept = listOutsideSuggestions(file).filter((card) => card.id !== id);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, kept.map((card) => `${JSON.stringify(card)}\n`).join(""), { mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } finally { rmSync(temporary, { force: true }); }
}
