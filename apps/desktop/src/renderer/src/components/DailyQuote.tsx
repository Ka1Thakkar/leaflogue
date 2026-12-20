import { useEffect, useMemo, useState } from "react";
import { WORK_MEDIA, type DailyHighlight, type HighlightListEntry, type QuoteLocation, type ResolvedCoverImage, type Work, type WorkMedium } from "@leaflogue/contracts";
import { dailyWorkPick, describeQuoteLocation, getWorkAdapter } from "@leaflogue/domain";
import { canEditWork, useEditsEveryMedium } from "../host";
import { href } from "../router";
import { Icon } from "@leaflogue/ui";
import { artStyle, Cover, creatorsLabel, Dialog, Loading, MEDIUM_ICON } from "./shared";
import { AddHighlight } from "./Highlights";
import { HighlightThreads } from "./PassageActions";
import { AddToThread } from "./icons";
import { useScrollFade } from "./scroll-fade";
import styles from "./daily-quote.module.css";
import { DailyQuoteSkeleton } from "./skeletons";

/** One medium's quote for today. The lead carries only what the daily pick holds; the others are full entries. */
interface Pick {
  readonly medium: WorkMedium;
  readonly work: Work;
  readonly quote: { readonly id: HighlightListEntry["id"]; readonly text: string; readonly location?: QuoteLocation };
  readonly entry?: HighlightListEntry;
}

/** Today in the reader's own calendar, as `YYYY-MM-DD`. */
const today = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/**
 * Today's quote above the shelf: the day's pick leads, the one Statistics
 * shows, and every other medium you keep quotes from has its own quote of
 * the day behind its cover. The same day gives the same quotes.
 */
export function DailyQuote({ works, version }: { readonly works: readonly Work[]; readonly version: number }) {
  const [lead, setLead] = useState<DailyHighlight | null>();
  const [media, setMedia] = useState<readonly WorkMedium[]>(WORK_MEDIA);
  const [others, setOthers] = useState<readonly Pick[]>([]);
  const [chosen, setChosen] = useState<WorkMedium>();
  const everyMedium = useEditsEveryMedium();
  const byId = useMemo(() => new Map(works.map((work) => [work.id, work])), [works]);

  useEffect(() => {
    let active = true;
    // A bonus above the shelf: if any of this cannot be read, the shelf still shows.
    Promise.resolve().then(() => window.leaflogue.daily.ensure({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })).then(
      (next) => { if (active) setLead(next ?? null); },
      () => { if (active) setLead(null); },
    );
    Promise.resolve().then(() => window.leaflogue.works.getDailyMedia()).then(
      (setting) => { if (active) setMedia(setting.media); },
      () => undefined,
    );
    return () => { active = false; };
  }, [version]);

  const leadWork = lead ? byId.get(lead.passage.bookId) : undefined;
  // Quotes per medium, from each work's count; only media switched on for the daily quote.
  const counts = useMemo(() => new Map(WORK_MEDIA.map((medium) => [medium, works.filter((work) => work.medium === medium).reduce((sum, work) => sum + work.highlightCount, 0)])), [works]);
  const otherMedia = useMemo(() => media.filter((medium) => (counts.get(medium) ?? 0) > 0 && medium !== leadWork?.medium), [media, counts, leadWork?.medium]);
  const otherKey = otherMedia.join(",");

  useEffect(() => {
    if (lead === undefined) return;
    let active = true;
    const day = today();
    void Promise.all(otherMedia.map(async (medium): Promise<Pick | undefined> => {
      // One work's quotes are one indexed read; a whole medium's would scan every quote on the web.
      const place = dailyWorkPick(`${day}:${medium}`, works.filter((work) => work.medium === medium));
      if (!place) return undefined;
      const read = (offset: number) => window.leaflogue.library.listHighlights({ bookId: place.workId as Work["id"], sort: "oldest", offset, limit: 1 });
      // A count that ran ahead of the quotes still lands on the work's first one.
      const entry = (await read(place.offset)).entries[0] ?? (place.offset > 0 ? (await read(0)).entries[0] : undefined);
      const work = entry ? byId.get(entry.bookId) : undefined;
      return entry && work ? { medium, work, entry, quote: { id: entry.id, text: entry.text, ...(entry.location ? { location: entry.location } : {}) } } : undefined;
    }).map((read) => read.catch(() => undefined))).then((picks) => { if (active) setOthers(picks.filter((pick): pick is Pick => pick !== undefined)); });
    return () => { active = false; };
  }, [lead, otherKey, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const picks: Pick[] = [
    ...(lead && leadWork ? [{ medium: leadWork.medium, work: leadWork, quote: { id: lead.passage.highlightId, text: lead.passage.text, ...(lead.passage.location ? { location: lead.passage.location } : {}) } }] : []),
    ...others,
  ];
  const [art, setArt] = useState<ResolvedCoverImage>();
  const current = picks.find(({ medium }) => medium === chosen) ?? picks[0];
  const [quoteRef, quoteScroll] = useScrollFade<HTMLQuoteElement>(current?.quote.text);
  // Until the day's pick is known, a band its size holds the shelf where it will be.
  if (lead === undefined) return works.some((work) => work.highlightCount > 0) ? <DailyQuoteSkeleton /> : null;
  if (!current) return null;
  const { work, quote } = current;
  // The cover and Open both go to the work's page at this quote, lit for a moment.
  const open = href.page(work, { highlightId: quote.id });
  const label = getWorkAdapter(work.medium).label;
  // Where this medium only reads (the web app, for now), the quote opens but takes no new writing.
  const editable = canEditWork(everyMedium, work);
  // The day it was picked for, as the mock's chip has it: "20 Dec".
  const day = lead?.selection.localDay ? new Date(`${lead.selection.localDay}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : undefined;
  return (
    <section className={styles.spot} aria-label="Today's quote" style={artStyle(art)}>
      <a className={styles.cover} href={open} aria-label={`Open this quote in ${work.title}`} tabIndex={-1}><Cover book={work} onArt={setArt} /></a>
      <div className={styles.body}>
        <p className={styles.label}>Today's quote{day && <> · {day}</>}</p>
        <blockquote ref={quoteRef} className={`font-reader ${styles.quote}`} {...quoteScroll}>{quote.text}</blockquote>
      </div>
      {/* The source strip, as on every quote card: where it is from, then what to do with it. */}
      <div className={styles.strip}>
        <a className={styles.source} href={open}>
          <Icon name={MEDIUM_ICON[work.medium]} size={15} />
          {/* Where the line comes from when it was marked; who made the work otherwise. */}
          <span><b>{work.title}</b>{(quote.location || creatorsLabel(work)) && <> · <cite>{quote.location ? describeQuoteLocation(quote.location) : creatorsLabel(work)}</cite></>}</span>
        </a>
        <span className={styles.actions} data-spot-actions>
          <a className="ll-icon-button" href={open} aria-label={`Open ${label.toLocaleLowerCase()}`} title="Open"><Icon name="open" size={16} /></a>
          {editable && <>
            <AddHighlight bookId={work.id} medium={work.medium} iconOnly quiet onSaved={() => undefined} />
            <Dialog label="Add to thread" title="Thematic threads" icon={AddToThread} iconOnly>
              {() => current.entry ? <HighlightThreads highlight={current.entry} /> : <LeadThreads bookId={work.id} highlightId={quote.id} />}
            </Dialog>
          </>}
        </span>
      </div>
      {picks.length > 1 && (
        <div className={styles.recent} role="group" aria-label="Quote of the day by medium">
          {/* The other media's covers only: today's is already the big one. */}
          {picks.filter((pick) => pick.medium !== current.medium).map((pick) => (
            <button key={pick.medium} type="button" aria-label={`${getWorkAdapter(pick.medium).label}: ${pick.work.title}`} title={`${getWorkAdapter(pick.medium).label}: ${pick.work.title}`} onClick={() => setChosen(pick.medium)}>
              <Cover book={pick.work} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** The day's pick names its quote; threads need the full entry, so find it in its work only when asked. */
function LeadThreads({ bookId, highlightId }: { readonly bookId: Work["id"]; readonly highlightId: HighlightListEntry["id"] }) {
  const [entry, setEntry] = useState<HighlightListEntry | null>();
  useEffect(() => {
    let active = true;
    void (async () => {
      for (let offset = 0; offset < 2_000; offset += 100) {
        const page = await window.leaflogue.library.listHighlights({ bookId, sort: "oldest", offset, limit: 100 });
        const found = page.entries.find(({ id }) => id === highlightId);
        if (found || !page.hasMore) return found ?? null;
      }
      return null;
    })().then((found) => { if (active) setEntry(found); }, () => { if (active) setEntry(null); });
    return () => { active = false; };
  }, [bookId, highlightId]);
  if (entry === undefined) return <Loading>Opening threads…</Loading>;
  if (entry === null) return <p className="ll-muted">This quote couldn't be found. Open it in its work to add it to a thread.</p>;
  return <HighlightThreads highlight={entry} />;
}
