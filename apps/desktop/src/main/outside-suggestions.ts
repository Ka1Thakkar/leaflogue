import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AssistantProposal, AssistantProposalCard } from "@leaflogue/contracts";
import type { ToolSession } from "@leaflogue/library-tools";
import { MAX_PROPOSAL_BYTES, parseProposalCard } from "./proposal-cards";

/** At most this many suggestions from outside agents wait for the reader at once. */
export const MAX_PENDING_SUGGESTIONS = 50;
const CARD_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/u;

/**
 * Beside the MCP access file: suggestions outside agents made, waiting in the
 * app's bell. Each is its own file, so an agent adding one while the reader
 * resolves another can never overwrite it, and one oversized card cannot hide
 * the rest.
 */
export function outsideSuggestionsFolder(accessFile: string): string { return join(dirname(accessFile), "agent-suggestions"); }

type WaitingCard = AssistantProposalCard & { readonly at: number };

function readCard(folder: string, name: string): WaitingCard | undefined {
  const match = CARD_FILE.exec(name);
  if (!match) return undefined;
  try {
    const path = join(folder, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_PROPOSAL_BYTES) return undefined;
    const value = JSON.parse(readFileSync(path, "utf8")) as { at?: unknown; id?: unknown };
    const card = parseProposalCard(value);
    return card && card.id === match[1] && typeof value.at === "number" ? { ...card, at: value.at } : undefined;
  } catch { return undefined; }
}

function cardNames(folder: string): string[] {
  try { return lstatSync(folder).isDirectory() ? readdirSync(folder).filter((name) => CARD_FILE.test(name)) : []; } catch { return []; }
}

/** Waiting suggestions, oldest first; anything unreadable is skipped, never acted on. */
export function listOutsideSuggestions(folder: string): readonly WaitingCard[] {
  return cardNames(folder).flatMap((name) => readCard(folder, name) ?? [])
    .sort((left, right) => left.at - right.at).slice(0, MAX_PENDING_SUGGESTIONS);
}

/** An outside agent's suggestions go to the waiting list; nothing in the library changes. */
export function outsideSuggestionSession(folder: string, now: () => number = Date.now): ToolSession {
  return {
    propose(proposal: AssistantProposal) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      if (lstatSync(folder).isSymbolicLink()) throw new Error("The suggestions folder must not be a symbolic link");
      // Counted by file, readable or not, so nothing an agent writes can lift the limit.
      if (cardNames(folder).length >= MAX_PENDING_SUGGESTIONS) throw new Error("Too many suggestions are waiting. Ask the reader to review them in Leaflogue first.");
      const id = randomUUID();
      const text = JSON.stringify({ id, at: now(), proposal });
      if (Buffer.byteLength(text) > MAX_PROPOSAL_BYTES) throw new Error("That suggestion is too long. Shorten the quote or reflection.");
      writeFileSync(join(folder, `${id}.json`), text, { mode: 0o600, flag: "wx" });
      return id;
    },
  };
}

/** The reader confirmed or dismissed one: it leaves the list either way, and no other card is touched. */
export function removeOutsideSuggestion(folder: string, id: string): void {
  const name = `${id}.json`;
  if (!CARD_FILE.test(name)) throw new Error("Suggestion is invalid");
  rmSync(join(folder, name), { force: true });
}
