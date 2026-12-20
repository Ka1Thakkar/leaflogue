import { createContext, useContext, useState, type MouseEvent } from "react";
import type { Highlight, HighlightId, Work } from "@leaflogue/contracts";
import { describeQuoteLocation } from "@leaflogue/domain";
import { ChevronDown, Pin } from "./icons";
import { navigate } from "../router";
import { InlineError } from "./shared";
import { useScrollFade } from "./scroll-fade";
import styles from "./quote-pins.module.css";

/**
 * The page's pinned quote. A page that can pin (a work or book page) provides
 * it; quote lists rendered inside offer the pin, and lists elsewhere don't.
 */
export interface QuotePins {
  readonly pinnedId?: HighlightId;
  /** Pin this quote, or clear the pin with null. The page reports its own failures; this never rejects. */
  readonly pin: (quote: Highlight | null) => Promise<void>;
}

const QuotePinsContext = createContext<QuotePins | undefined>(undefined);
export const QuotePinsProvider = QuotePinsContext.Provider;

/** Pinning one quote to its page, or nothing outside a page that pins. */
export function useQuotePin(quote: Highlight): { readonly label: string; readonly pinned: boolean; readonly pending: boolean; readonly toggle: () => Promise<void> } | undefined {
  const pins = useContext(QuotePinsContext);
  const [pending, setPending] = useState(false);
  if (!pins) return undefined;
  const pinned = pins.pinnedId === quote.id;
  return {
    label: pinned ? "Unpin from the top of this page" : "Pin to the top of this page",
    pinned,
    pending,
    toggle: async () => {
      setPending(true);
      try { await pins.pin(pinned ? null : quote); } finally { setPending(false); }
    },
  };
}

/** A page's pins, with the pinned quote itself and the last failure to show beside it. */
export type WorkPins = QuotePins & { readonly quote?: Highlight; readonly error: string };

/**
 * Pinning for one work, or nothing until its record has loaded. Adding or
 * editing a quote moves the work's revision without touching its pin, so a
 * stale revision is retried once against the latest work, but only while
 * nobody else has changed the pin meanwhile.
 */
export function useWorkPins(work: Work | undefined, highlights: readonly Highlight[], onWorkChanged: (work: Work) => void): WorkPins | undefined {
  const [lastPinned, setLastPinned] = useState<Highlight>();
  const [error, setError] = useState("");
  if (!work) return undefined;
  const quote = work.pinnedHighlightId === undefined ? undefined
    : lastPinned?.id === work.pinnedHighlightId ? lastPinned : highlights.find(({ id }) => id === work.pinnedHighlightId);
  const pin = async (next: Highlight | null) => {
    setError("");
    const request = (expectedRevision: number) => window.leaflogue.works.pinQuote({ workId: work.id, highlightId: next?.id ?? null, expectedRevision });
    try {
      let saved: Work;
      try {
        saved = await request(work.revision);
      } catch (failure) {
        const latest = await window.leaflogue.works.get(work.id);
        if (!latest || latest.pinnedHighlightId !== work.pinnedHighlightId) {
          if (latest) onWorkChanged(latest);
          throw failure;
        }
        saved = await request(latest.revision);
      }
      if (next) setLastPinned(next);
      onWorkChanged(saved);
    } catch {
      setError("The pin changed elsewhere before this could be saved. Check the pinned quote and try again.");
    }
  };
  return { ...(work.pinnedHighlightId ? { pinnedId: work.pinnedHighlightId } : {}), pin, ...(quote ? { quote } : {}), error };
}

/**
 * The quote the reader keeps at the top of a work. Pass `emptyHint` to keep
 * its place visible, with that invitation, while nothing is pinned.
 */
/**
 * Bring a quote on this page into view and light it, through the same
 * `?highlight=` link Writing uses; again in place when it is already the target.
 */
export function revealQuote(id: HighlightId): void {
  const [path = ""] = window.location.hash.split("?");
  const target = `${path}?highlight=${id}`;
  if (window.location.hash !== target) { navigate(target); return; }
  const element = document.getElementById(`highlight-${id}`);
  element?.scrollIntoView?.({ block: "center" });
  element?.focus({ preventScroll: true });
  for (const animation of element?.getAnimations?.() ?? []) { animation.currentTime = 0; animation.play(); }
}

export function PinnedQuote({ pins, className }: {
  readonly pins: WorkPins;
  readonly className?: string;
}) {
  const { quote } = pins;
  const [quoteRef, quoteScroll] = useScrollFade<HTMLQuoteElement>(quote?.text);
  // Nothing pinned, nothing shown: the pin on each quote says how.
  if (!quote && !pins.error) return null;
  const classes = [styles.pull, className].filter(Boolean).join(" ");
  // The pinned quote is a way to its place in the list, where its own pin unpins it: one way to unpin.
  const reveal = () => { if (quote && window.getSelection()?.isCollapsed !== false) revealQuote(quote.id); };
  return (
    <figure className={classes} aria-label="Pinned quote" {...(quote ? { "data-opens": "", onClick: (event: MouseEvent<HTMLElement>) => { if (!(event.target as Element).closest("button")) reveal(); } } : { "data-empty": "" })}>
      {quote ? (
        <>
          <blockquote ref={quoteRef} className="font-reader" {...quoteScroll}>{quote.text}</blockquote>
          {/* The source strip, as on every quote card: where it was pinned from, and the way to it in the list. */}
          <figcaption className={styles.strip}>
            <Pin size={14} aria-hidden="true" />
            <span>Pinned{quote.location && <> · <cite>{describeQuoteLocation(quote.location)}</cite></>}</span>
            <button type="button" className="ll-icon-button" aria-label="Show this quote in the list" title="Show this quote in the list" onClick={reveal}>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          </figcaption>
        </>
      ) : null}
      <InlineError>{pins.error}</InlineError>
    </figure>
  );
}
