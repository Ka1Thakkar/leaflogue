import { useRef, useState } from "react";
import type { AssistantProposalCard } from "@leaflogue/contracts";
import { carryOutProposal, describeProposal } from "../assistant-actions";
import styles from "./knowledge.module.css";

type Outcome =
  | { readonly state: "working" }
  | { readonly state: "done"; readonly message: string }
  | { readonly state: "dismissed" }
  | { readonly state: "failed"; readonly message: string }
  /** Carried out, but its waiting list could not be told: only clearing it is offered, never doing it again. */
  | { readonly state: "unsettled"; readonly message: string };

/**
 * What the Assistant suggested, one card each. Nothing has changed yet: the
 * reader confirms a card to carry it out, or dismisses it. What happened is
 * read out from one place that stays, so it is heard even when the card
 * leaves; focus moves to the next card, or the list, when it does.
 */
export function ProposalCards({ cards, onSettled }: {
  readonly cards: readonly AssistantProposalCard[];
  /**
   * Told once a card is confirmed and done, or dismissed, e.g. to take it off
   * a waiting list. A rejection keeps the card, offering only to clear it.
   */
  readonly onSettled?: (id: string) => Promise<void> | void;
}) {
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, Outcome>>>({});
  const [announcement, setAnnouncement] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const set = (id: string, outcome: Outcome) => setOutcomes((current) => ({ ...current, [id]: outcome }));

  /** Before a settled card may leave the list: where focus goes next. */
  function focusAfter(id: string) {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])];
    const index = items.findIndex((item) => item.dataset.card === id);
    const next = items[index + 1] ?? items[index - 1];
    requestAnimationFrame(() => (next?.querySelector<HTMLElement>("button") ?? list.current)?.focus());
  }

  async function settle(id: string, outcome: Extract<Outcome, { state: "done" | "dismissed" }>) {
    const message = outcome.state === "done" ? outcome.message : "Dismissed.";
    try {
      const focused = list.current?.querySelector(`[data-card="${CSS.escape(id)}"]`)?.contains(document.activeElement) ?? false;
      if (focused && onSettled) focusAfter(id);
      await onSettled?.(id);
      set(id, outcome);
      setAnnouncement(message);
    } catch {
      set(id, { state: "unsettled", message: outcome.state === "done" ? `${outcome.message} Leaflogue couldn't clear this suggestion; clear it to finish.` : "Leaflogue couldn't clear this suggestion. Try again." });
    }
  }

  async function confirm(id: string, card: AssistantProposalCard) {
    set(id, { state: "working" });
    let message: string;
    try { message = await carryOutProposal(card.proposal); }
    catch (cause) {
      set(id, { state: "failed", message: cause instanceof Error && cause.message ? `That didn't work: ${cause.message}` : "That didn't work. Try it by hand from the page." });
      return;
    }
    await settle(id, { state: "done", message });
  }

  return <>
    <ul ref={list} className={styles.proposals} aria-label="Suggested changes" tabIndex={-1}>
      {cards.map((card) => {
        const { id, proposal } = card;
        const { title, detail, reflection } = describeProposal(proposal);
        const outcome = outcomes[id];
        const open = !outcome || outcome.state === "failed" || outcome.state === "working";
        return (
          <li key={id} data-card={id} className={styles.proposal} data-state={outcome?.state ?? "waiting"}>
            <div>
              <strong>{title}</strong>
              {detail && <span className="ll-muted">{detail}</span>}
              {reflection && <span className={styles.proposalReflection}><span className="sr-only">With this reflection: </span>{reflection}</span>}
            </div>
            {outcome?.state === "done" && <p className="ll-muted">{outcome.message}</p>}
            {outcome?.state === "dismissed" && <p className="ll-muted">Dismissed.</p>}
            {(outcome?.state === "failed" || outcome?.state === "unsettled") && <p role="alert" className="ll-muted">{outcome.message}</p>}
            {open && (
              <div className={styles.proposalActions}>
                <button type="button" className="ll-button" disabled={outcome?.state === "working"} onClick={() => void confirm(id, card)}>{proposal.kind === "open" ? "Open" : "Confirm"}</button>
                <button type="button" className="ll-button-secondary" disabled={outcome?.state === "working"} onClick={() => void settle(id, { state: "dismissed" })}>Dismiss</button>
              </div>
            )}
            {outcome?.state === "unsettled" && (
              <div className={styles.proposalActions}>
                <button type="button" className="ll-button-secondary" onClick={() => void settle(id, { state: "dismissed" })}>Clear</button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
    <p role="status" className="sr-only">{announcement}</p>
  </>;
}
