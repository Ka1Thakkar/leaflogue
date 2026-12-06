import { lstatSync, readFileSync } from "node:fs";
import { MAX_ASSISTANT_PROPOSALS, type AssistantProposal, type AssistantProposalCard } from "@leaflogue/contracts";

/** Every kind of suggestion; a new kind in the contract fails to compile until it is listed here. */
const KINDS: Readonly<Record<AssistantProposal["kind"], true>> = { keep_quote: true, add_to_thread: true, tag_quote: true, set_status: true, open: true };

/** The largest one suggestion may be when written down, a long quote with its reflection included. */
export const MAX_PROPOSAL_BYTES = 64 * 1024;

/** A stored card, if it is one: an id and a suggestion of a known kind. Anything else is skipped, never acted on. */
export function parseProposalCard(value: unknown): AssistantProposalCard | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const card = value as { id?: unknown; proposal?: { kind?: unknown } };
  return typeof card.id === "string" && typeof card.proposal?.kind === "string" && Object.hasOwn(KINDS, card.proposal.kind)
    ? value as AssistantProposalCard : undefined;
}

/** The cards one Assistant answer wrote, one per line, read each time they are asked for. */
export function readProposalCards(file: string): () => readonly AssistantProposalCard[] {
  return () => {
    let text: string;
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > MAX_ASSISTANT_PROPOSALS * MAX_PROPOSAL_BYTES) return [];
      text = readFileSync(file, "utf8");
    } catch { return []; }
    return text.split("\n").filter(Boolean).slice(0, MAX_ASSISTANT_PROPOSALS).flatMap((line) => {
      try { const card = parseProposalCard(JSON.parse(line)); return card ? [card] : []; } catch { return []; }
    });
  };
}
