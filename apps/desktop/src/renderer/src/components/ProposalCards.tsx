import { useRef, useState, type ReactNode } from "react";
import type { AssistantProposal, AssistantProposalCard, Work } from "@leaflogue/contracts";
import { statusLabelFor, workLabel } from "@leaflogue/domain";
import { Icon, type IconName } from "@leaflogue/ui";
import { carryOutProposal, describeProposal, restoreStatus } from "../assistant-actions";
import { Strip, Thumb, useWorks } from "./AssistantCards";
import { MEDIUM_ICON } from "./shared";
import { offerUndo } from "./undo";
import cards from "./assistant-cards.module.css";
import styles from "./knowledge.module.css";

type Outcome =
  | { readonly state: "working" }
  | { readonly state: "done"; readonly message: string }
  | { readonly state: "dismissed" }
  | { readonly state: "failed"; readonly message: string }
  /** Carried out, but its waiting list could not be told: only clearing it is offered, never doing it again. */
  | { readonly state: "unsettled"; readonly message: string };

/** The work a suggestion is about, when it is about one. */
const workOf = (proposal: AssistantProposal): string | undefined =>
  proposal.kind === "set_status" || proposal.kind === "open" || proposal.kind === "keep_quote" ? proposal.workId : undefined;

const KIND_ICON: Readonly<Record<AssistantProposal["kind"], IconName>> = { keep_quote: "passages", add_to_thread: "add-to-thread", tag_quote: "tag", set_status: "check", open: "open" };

/** What the suggestion would touch: a work with what changes on it, or the quote's words. */
function Body({ proposal, work, reflection }: { readonly proposal: AssistantProposal; readonly work?: Work; readonly reflection?: string }) {
  if (proposal.kind === "set_status" || proposal.kind === "open") {
    const before = proposal.kind === "set_status" && work ? statusLabelFor(work.medium, work.status) : undefined;
    const after = proposal.kind === "set_status" ? statusLabelFor(proposal.medium, proposal.status) ?? proposal.status : workLabel(work ?? { medium: proposal.medium });
    return (
      <div className={cards.row}>
        {work && <Thumb work={work} />}
        <span className={cards.grow}>
          <b>{proposal.workTitle}</b>
          <small className={cards.flow}>
            <Icon name={MEDIUM_ICON[proposal.medium]} size={12} aria-hidden="true" />
            {before && before !== after && <><span>{before}</span><Icon name="arrow-right" size={12} aria-hidden="true" /><span className="sr-only"> to </span></>}
            <span>{after}</span>
          </small>
        </span>
      </div>
    );
  }
  const words: readonly string[] = proposal.kind === "keep_quote" ? [proposal.text]
    : proposal.kind === "add_to_thread" ? [proposal.excerpt, ...(proposal.also ?? []).map((quote) => quote.excerpt)]
    : [proposal.excerpt];
  // Everything it would save shows in full, never clipped, before the reader decides.
  return (
    <div className={cards.suggested}>
      {words.map((text, index) => <p key={index} className={`font-reader ${cards.words}`}>“{text}”</p>)}
      {reflection && (
        <div className={cards.reflection}>
          <Icon name="note" size={13} aria-hidden="true" />
          <p className={cards.reflectionText}><span className="sr-only">With this reflection: </span>{reflection}</p>
        </div>
      )}
    </div>
  );
}

/**
 * What the Assistant suggested, one card each. Nothing has changed yet: the
 * reader confirms a card with its tick to carry it out, or dismisses it. What
 * happened is read out from one place that stays, so it is heard even when the
 * card leaves; focus moves to the next card, or the list, when it does. A
 * status it changed can be put back from the Undo toast.
 */
export function ProposalCards({ cards: suggestions, onSettled }: {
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
  const works = useWorks([...new Set(suggestions.map(({ proposal }) => workOf(proposal)).filter((id): id is string => id !== undefined))]);
  const set = (id: string, outcome: Outcome) => setOutcomes((current) => ({ ...current, [id]: outcome }));

  /** Before a settled card may leave the list: where focus goes next. */
  function focusAfter(id: string) {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])];
    const index = items.findIndex((item) => item.dataset.card === id);
    const next = items[index + 1] ?? items[index - 1];
    requestAnimationFrame(() => (next?.querySelector<HTMLElement>("[data-decide]") ?? list.current)?.focus());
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
    const { proposal } = card;
    // The status it had, read before the change, is what Undo puts back.
    const work = proposal.kind === "set_status" ? works?.get(proposal.workId) : undefined;
    set(id, { state: "working" });
    let message: string;
    try { message = await carryOutProposal(proposal); }
    catch (cause) {
      set(id, { state: "failed", message: cause instanceof Error && cause.message ? `That didn't work: ${cause.message}` : "That didn't work. Try it by hand from the page." });
      return;
    }
    if (proposal.kind === "set_status" && work?.status && work.status !== proposal.status) {
      const before = work.status;
      offerUndo({ message, work, undo: () => restoreStatus(proposal.workId, before), failed: `Leaflogue couldn't put ${proposal.workTitle} back.` });
    }
    await settle(id, { state: "done", message });
  }

  return <>
    <ul ref={list} className={styles.proposals} aria-label="Suggested changes" tabIndex={-1}>
      {suggestions.map((card) => {
        const { id, proposal } = card;
        const { title, reflection } = describeProposal(proposal);
        const outcome = outcomes[id];
        const open = !outcome || outcome.state === "failed" || outcome.state === "working";
        const working = outcome?.state === "working";
        const workId = workOf(proposal);
        let after: ReactNode;
        if (outcome?.state === "done") after = outcome.message;
        else if (outcome?.state === "dismissed") after = "Dismissed.";
        return (
          <li key={id} data-card={id} className={`${cards.card} ${styles.proposal}`} data-state={outcome?.state ?? "waiting"}>
            <Body proposal={proposal} {...(workId && works?.get(workId) ? { work: works.get(workId)! } : {})} {...(reflection ? { reflection } : {})} />
            {(outcome?.state === "failed" || outcome?.state === "unsettled") && <p role="alert" className={styles.proposalProblem}>{outcome.message}</p>}
            <Strip icon={outcome?.state === "done" ? "check" : KIND_ICON[proposal.kind]} wrap actions={<>
              {open && <>
                <button type="button" data-decide="" className={styles.proposalYes} aria-label={proposal.kind === "open" ? "Open" : "Confirm"} title={proposal.kind === "open" ? "Open" : "Confirm"} disabled={working} onClick={() => void confirm(id, card)}>
                  <Icon name={proposal.kind === "open" ? "open" : "check"} size={15} aria-hidden="true" />
                </button>
                <button type="button" className={styles.proposalNo} aria-label="Dismiss" title="Dismiss" disabled={working} onClick={() => void settle(id, { state: "dismissed" })}>
                  <Icon name="close" size={15} aria-hidden="true" />
                </button>
              </>}
              {outcome?.state === "unsettled" && <button type="button" data-decide="" className={styles.proposalClear} onClick={() => void settle(id, { state: "dismissed" })}>Clear</button>}
            </>}>
              {after ?? title}
            </Strip>
          </li>
        );
      })}
    </ul>
    <p role="status" className="sr-only">{announcement}</p>
  </>;
}
