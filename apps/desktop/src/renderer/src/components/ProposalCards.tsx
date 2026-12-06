import { useState } from "react";
import type { AssistantProposalCard } from "@leaflogue/contracts";
import { carryOutProposal, describeProposal } from "../assistant-actions";
import styles from "./knowledge.module.css";

type Outcome = { readonly state: "working" } | { readonly state: "done"; readonly message: string } | { readonly state: "dismissed" } | { readonly state: "failed"; readonly message: string };

/**
 * What the Assistant suggested, one card each. Nothing has changed yet: the
 * reader confirms a card to carry it out, or dismisses it.
 */
export function ProposalCards({ cards, onSettled }: {
  readonly cards: readonly AssistantProposalCard[];
  /** Told once a card is confirmed and done, or dismissed, e.g. to take it off a waiting list. */
  readonly onSettled?: (id: string) => void;
}) {
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, Outcome>>>({});
  const set = (id: string, outcome: Outcome) => {
    setOutcomes((current) => ({ ...current, [id]: outcome }));
    if (outcome.state === "done" || outcome.state === "dismissed") onSettled?.(id);
  };
  return (
    <ul className={styles.proposals} aria-label="Suggested changes">
      {cards.map(({ id, proposal }) => {
        const { title, detail } = describeProposal(proposal);
        const outcome = outcomes[id];
        return (
          <li key={id} className={styles.proposal} data-state={outcome?.state ?? "waiting"}>
            <div>
              <strong>{title}</strong>
              {detail && <span className="ll-muted">{detail}</span>}
            </div>
            {outcome?.state === "done" && <p role="status" className="ll-muted">{outcome.message}</p>}
            {outcome?.state === "dismissed" && <p className="ll-muted">Dismissed.</p>}
            {outcome?.state === "failed" && <p role="alert" className="ll-muted">{outcome.message}</p>}
            {(!outcome || outcome.state === "failed" || outcome.state === "working") && (
              <div className={styles.proposalActions}>
                <button type="button" className="ll-button" disabled={outcome?.state === "working"} onClick={async () => {
                  set(id, { state: "working" });
                  try { set(id, { state: "done", message: await carryOutProposal(proposal) }); }
                  catch (cause) { set(id, { state: "failed", message: cause instanceof Error && cause.message ? `That didn't work: ${cause.message}` : "That didn't work. Try it by hand from the page." }); }
                }}>{proposal.kind === "open" ? "Open" : "Confirm"}</button>
                <button type="button" className="ll-button-secondary" disabled={outcome?.state === "working"} onClick={() => set(id, { state: "dismissed" })}>Dismiss</button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
