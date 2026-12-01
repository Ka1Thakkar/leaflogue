import { useEffect, useMemo, useState } from "react";
import type { HighlightListEntry, ResolvedCoverImage, Work, WorkId } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { href } from "../router";
import { artStyle, authorsLabel, Cover, Dialog } from "./shared";
import { AddHighlight } from "./Highlights";
import { HighlightThreads } from "./PassageActions";
import { describeQuoteLocation } from "./quote-location";
import { Network } from "./icons";
import styles from "./latest-quote.module.css";

/** How far back to look for distinct works, and how many of them to offer. */
const RECENT_QUOTES = 40;
const RECENT_WORKS = 4;

/**
 * The newest quote on the shelf, with its work's cover, and the other works
 * quoted most recently one click away. Hidden until there is a quote to show.
 */
export function LatestQuote({ works, version }: { readonly works: readonly Work[]; readonly version: number }) {
  const [quotes, setQuotes] = useState<readonly HighlightListEntry[]>([]);
  const [chosen, setChosen] = useState<WorkId>();
  useEffect(() => {
    let active = true;
    // A bonus above the shelf: if it cannot be read, the shelf still shows.
    Promise.resolve().then(() => window.leaflogue.library.listHighlights({ sort: "newest", limit: RECENT_QUOTES })).then(
      ({ entries }) => { if (active) setQuotes(entries); },
      () => undefined,
    );
    return () => { active = false; };
  }, [version]);
  const recent = useMemo(() => {
    const byId = new Map(works.map((work) => [work.id, work]));
    const seen = new Map<WorkId, { readonly work: Work; readonly quote: HighlightListEntry }>();
    for (const quote of quotes) {
      const work = byId.get(quote.bookId);
      if (work && !seen.has(work.id)) seen.set(work.id, { work, quote });
      if (seen.size === RECENT_WORKS) break;
    }
    return [...seen.values()];
  }, [quotes, works]);
  const [art, setArt] = useState<ResolvedCoverImage>();
  const current = recent.find(({ work }) => work.id === chosen) ?? recent[0];
  if (!current) return null;
  const { work, quote } = current;
  // A book opens at this quote; other works open their page, as the shelf's poster does.
  const atQuote = work.medium === "book";
  const open = atQuote ? href.book(work.id, quote.id) : href.work(work.id);
  return (
    <section className={styles.spot} aria-label="Latest quote" style={artStyle(art)}>
      <a className={styles.cover} href={open} aria-label={atQuote ? `Open this quote in ${work.title}` : `Open ${work.title}`}><Cover book={work} onArt={setArt} /></a>
      <div className={styles.body}>
        <p className={styles.eyebrow}>
          <span className={styles.chip}>Latest quote</span>
          <span>{work.title} · {getWorkAdapter(work.medium).label}</span>
        </p>
        <figure className={styles.figure}>
          <blockquote className={`font-reader ${styles.quote}`}>{quote.text}</blockquote>
          {/* Where the line comes from when it was marked; who made the work otherwise. */}
          <figcaption className={styles.cite}>{quote.location ? describeQuoteLocation(quote.location) : authorsLabel(work.authors)}</figcaption>
        </figure>
        <div className={styles.actions} data-spot-actions>
          <a className="ll-button" href={work.medium === "book" ? href.book(work.id) : href.work(work.id)}>Open {getWorkAdapter(work.medium).label.toLocaleLowerCase()}</a>
          <AddHighlight bookId={work.id} medium={work.medium} onSaved={() => undefined} />
          <Dialog label="Add to thread" title="Thematic threads" icon={Network} secondary>
            {(close) => <HighlightThreads highlight={quote} onClose={close} />}
          </Dialog>
        </div>
      </div>
      {recent.length > 1 && (
        <div className={styles.recent} role="group" aria-label="Recently quoted">
          {recent.map(({ work: option }) => (
            <button key={option.id} type="button" aria-label={option.title} aria-pressed={option.id === work.id} onClick={() => setChosen(option.id)}>
              <Cover book={option} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
