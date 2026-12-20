import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { BookId, MediaStatistics, ResolvedCoverImage, StatisticsMedium, StatisticsPeriod, ThreadDetails, ThreadId, ThreadPassage, Work, WorkId } from "@leaflogue/contracts";
import { statusLabelFor, workLabel } from "@leaflogue/domain";
import { Icon, type IconName } from "@leaflogue/ui";
import { href } from "../router";
import { countOf, Cover, creatorsLabel, MEDIUM_ICON, STATUS_ICON, useArtBlend, useArtWash } from "./shared";
import { useQuotePlace } from "./quote-place";
import { finishedIn, mediumColor, tabLabel } from "./dashboard/media";
import styles from "./assistant-cards.module.css";

/**
 * The works and threads the Assistant names on lines of their own, shown as
 * cards from the library itself: the link only says which, so a title the
 * model got wrong, or a work since deleted, never shows as if it were there.
 */
export interface CardItem {
  readonly id: string;
  readonly title: string;
  /** Why the Assistant picked a work, in its words; only recommendations have one. */
  readonly why?: string;
}

/** The icon a medium's works share: an episode is a show's, a song an album's. */

/** Live works by id, in one call where the host has it; missing ids are left out. */
async function loadWorks(ids: readonly string[]): Promise<ReadonlyMap<string, Work>> {
  const api = window.leaflogue.works;
  const found = api.getMany
    ? await api.getMany(ids as readonly WorkId[])
    : (await Promise.all(ids.map((id) => api.get(id as WorkId).catch(() => undefined)))).filter((work): work is Work => work !== undefined);
  return new Map(found.map((work) => [work.id, work]));
}

/** Reads once per set of ids; undefined while reading, and an empty map if the library can't be read. */
export function useWorks(ids: readonly string[]): ReadonlyMap<string, Work> | undefined {
  const key = ids.join(" ");
  const [works, setWorks] = useState<{ readonly key: string; readonly works: ReadonlyMap<string, Work> }>();
  useEffect(() => {
    let active = true;
    const wanted = key ? key.split(" ") : [];
    void loadWorks(wanted).catch(() => new Map<string, Work>()).then((loaded) => { if (active) setWorks({ key, works: loaded }); });
    return () => { active = false; };
  }, [key]);
  return works?.key === key ? works.works : undefined;
}

/** A card's foot: what it is, and a way to the page it came from or the card's own actions. */
export function Strip({ icon, children, open, actions, wrap }: {
  readonly icon: IconName;
  readonly children: ReactNode;
  readonly open?: { readonly href: string; readonly label: string };
  readonly actions?: ReactNode;
  /** Words that must be read whole, such as what a suggestion would change, wrap instead of being cut. */
  readonly wrap?: boolean;
}) {
  return (
    <div className={styles.strip} data-wrap={wrap ? "" : undefined}>
      <Icon name={icon} size={14} aria-hidden="true" />
      <span className={styles.grow}>{children}</span>
      {open && <a className={styles.go} href={open.href} aria-label={open.label} title={open.label}><Icon name="open" size={16} aria-hidden="true" /></a>}
      {actions}
    </div>
  );
}

function WorkCard({ work }: { readonly work: Work }) {
  const { props: wash, onArt } = useArtWash();
  const status = statusLabelFor(work.medium, work.status);
  const statusIcon = work.status ? STATUS_ICON[work.status] : undefined;
  const maker = creatorsLabel(work);
  const page = href.work(work.id);
  return (
    <article className={`${styles.card} ll-art-wash`} {...wash} aria-label={work.title}>
      <div className={styles.work}>
        <a className={styles.workCover} href={page} tabIndex={-1} aria-hidden="true"><Cover book={work} onArt={onArt} /></a>
        {/* The title starts level with the cover's top; its facts sit level with its foot. */}
        <div className={`${styles.grow} ${styles.workText}`}>
          <div>
            <h4 className="font-reader"><a href={page}>{work.title}</a></h4>
            {maker && <small className={styles.dim}>{maker}</small>}
          </div>
          {(work.archived || statusIcon || work.highlightCount > 0) && (
            <p className={styles.meta}>
              {work.archived
                ? <span><Icon name="archive" size={13} aria-hidden="true" />Archived</span>
                : statusIcon && status && <span><Icon name={statusIcon} size={13} aria-hidden="true" />{status}</span>}
              {work.highlightCount > 0 && <span><Icon name="passages" size={13} aria-hidden="true" />{countOf(work.highlightCount, "quote")}</span>}
            </p>
          )}
        </div>
      </div>
      <Strip icon={MEDIUM_ICON[work.medium]} open={{ href: page, label: `Open ${work.title}` }}>
        {[workLabel(work), work.releaseYear].filter(Boolean).join(" · ")}
      </Strip>
    </article>
  );
}

export function Thumb({ work, onArt }: { readonly work: Work; readonly onArt?: (art: ResolvedCoverImage | undefined) => void }) {
  // Beside the title, the cover is decoration: hidden, so a link's name is the title alone.
  return <span className={styles.thumb} data-thumb="" aria-hidden="true"><Cover book={work} onArt={onArt} /></span>;
}

/** Works of one medium, one per row, the first few covers blended across the top. */
function WorkRows({ works, foot, icon }: { readonly works: readonly Work[]; readonly foot: ReactNode; readonly icon: IconName }) {
  const { props: wash, onArtFor } = useArtBlend(works.map((work) => work.id));
  return (
    <div className={`${styles.card} ll-art-wash`} {...wash}>
      <ul className={styles.rows}>
        {works.map((work) => (
          <li key={work.id}>
            <a href={href.work(work.id)} className={styles.row}>
              <Thumb work={work} onArt={onArtFor(work.id)} />
              <span className={styles.grow}><b>{work.title}</b>{creatorsLabel(work) && <small>{creatorsLabel(work)}</small>}</span>
              {work.highlightCount > 0 && <span className={styles.count} aria-label={countOf(work.highlightCount, "quote")}><Icon name="passages" size={13} aria-hidden="true" />{work.highlightCount.toLocaleString()}</span>}
            </a>
          </li>
        ))}
      </ul>
      <Strip icon={icon}>{foot}</Strip>
    </div>
  );
}

/** One medium reads best as a list; mixed media as a shelf of their covers. */
function WorkGroup({ items, works }: { readonly items: readonly CardItem[]; readonly works: ReadonlyMap<string, Work> }) {
  const found = items.map((item) => works.get(item.id)).filter((work): work is Work => work !== undefined);
  const kinds = new Set(found.map((work) => MEDIUM_ICON[work.medium]));
  const missing = items.length - found.length;
  const oneMedium = new Set(found.map((work) => workLabel(work))).size === 1;
  const foot = <>{countOf(found.length, oneMedium ? workLabel(found[0]!).toLocaleLowerCase() : "work")}{missing > 0 && ` · ${missing} no longer in your library`}</>;
  if (kinds.size > 1) return <WorkShelf works={found} foot={foot} />;
  return <WorkRows works={found} foot={foot} icon={[...kinds][0] ?? "library"} />;
}

/** Works of several media as a shelf of their covers, the first few blended across the top. */
function WorkShelf({ works, foot }: { readonly works: readonly Work[]; readonly foot: ReactNode }) {
  const { props: wash, onArtFor } = useArtBlend(works.map((work) => work.id));
  return (
    <div className={`${styles.card} ll-art-wash`} {...wash}>
      <ul className={styles.shelf}>
        {works.map((work) => (
          <li key={work.id}>
            <a href={href.work(work.id)} className={styles.tile}>
              <span className={styles.tileCover} aria-hidden="true"><Cover book={work} onArt={onArtFor(work.id)} /></span>
              <b>{work.title}</b>
              <small><Icon name={MEDIUM_ICON[work.medium]} size={12} aria-hidden="true" />{statusLabelFor(work.medium, work.status) ?? workLabel(work)}</small>
            </a>
          </li>
        ))}
      </ul>
      <Strip icon="library">{foot}</Strip>
    </div>
  );
}

/** Words the link gave, while the library is read or when the work has gone. */
function Placeholder({ items, busy }: { readonly items: readonly CardItem[]; readonly busy: boolean }) {
  return (
    <div className={styles.card} aria-busy={busy || undefined}>
      <ul className={styles.rows}>{items.map((item) => <li key={item.id} className={styles.row}><span className={styles.grow}><b>{item.title}</b>{!busy && <small>No longer in your library</small>}</span></li>)}</ul>
    </div>
  );
}

/** One work as a card; several as a list or a shelf. */
export function WorkCards({ items }: { readonly items: readonly CardItem[] }) {
  const works = useWorks(items.map((item) => item.id));
  if (!works) return <Placeholder items={items} busy />;
  if (works.size === 0) return <Placeholder items={items} busy={false} />;
  if (items.length === 1) return <WorkCard work={works.get(items[0]!.id)!} />;
  return <WorkGroup items={items} works={works} />;
}

const CLIP = 240;

/** Long words show their start, with a way to read the rest in place. */
export function Clipped({ text, className }: { readonly text: string; readonly className?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > CLIP;
  return (
    <>
      <p className={className} data-clipped={long && !open ? "" : undefined}>{text}</p>
      {long && <button type="button" className={styles.more} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}</button>}
    </>
  );
}

/** A quote of the thread, its source under it, as the Assistant's quote cards are. */
function ThreadQuote({ passage, work }: { readonly passage: ThreadPassage; readonly work?: Work }) {
  const note = passage.notes.find((candidate) => candidate.markdown?.trim());
  const place = useQuotePlace({ id: passage.highlightId, bookId: passage.bookId, ...(passage.sourceLocation ? { sourceLocation: passage.sourceLocation } : {}), ...(work && work.medium !== "book" ? { medium: work.medium } : {}) });
  const source = [passage.authors.slice(0, 2).join(", "), place].filter(Boolean).join(" · ");
  const page = work ? href.page(work, { highlightId: passage.highlightId }) : href.book(passage.bookId, passage.highlightId);
  return (
    <li className={styles.quote}>
      <Clipped className={`font-reader ${styles.words}`} text={passage.text} />
      {note?.markdown && <div className={styles.reflection}><Icon name="note" size={13} aria-hidden="true" /><Clipped className={styles.reflectionText} text={note.markdown} /></div>}
      <div className={styles.source}>
        <span className={styles.grow}><strong>{passage.bookTitle}</strong>{source && ` · ${source}`}</span>
        <a className={styles.go} href={page} aria-label={`Open this quote in ${passage.bookTitle}`} title="Open the quote"><Icon name="open" size={15} aria-hidden="true" /></a>
      </div>
    </li>
  );
}

const FIRST = 2;
const MOST = 12;

/** A thread: its works as cover filters, its first quotes, and more on request. */
export function ThreadCard({ item }: { readonly item: CardItem }) {
  const [details, setDetails] = useState<ThreadDetails | null>();
  const [only, setOnly] = useState<BookId>();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    void window.leaflogue.threads.get(item.id as ThreadId).catch(() => undefined).then((found) => { if (active) setDetails(found ?? null); });
    return () => { active = false; };
  }, [item.id]);
  const bookIds = [...new Set(details?.passages.map((passage) => passage.bookId) ?? [])];
  const works = useWorks(bookIds);
  const { props: wash, onArtFor } = useArtBlend(bookIds);
  if (details === undefined) return <Placeholder items={[item]} busy />;
  if (details === null) return <Placeholder items={[item]} busy={false} />;
  const { thread, passages } = details;
  const filtered = only ? passages.filter((passage) => passage.bookId === only) : passages;
  const shown = filtered.slice(0, expanded ? MOST : FIRST);
  const left = filtered.length - shown.length;
  const page = href.thread(thread.id);
  // A thread from one work wears that work's cover in place of the thread mark, so its wash has a cover to come from.
  const onlyWork = bookIds.length === 1 ? works?.get(bookIds[0]!) : undefined;
  return (
    <article className={`${styles.card} ll-art-wash`} {...wash} aria-label={`Thread: ${thread.name}`}>
      <header className={styles.threadHead}>
        {onlyWork
          ? <Thumb work={onlyWork} onArt={onArtFor(onlyWork.id)} />
          : <span className={styles.badge}><Icon name="threads" size={15} aria-hidden="true" /></span>}
        <span className={styles.grow}>
          <b><a href={page}>{thread.name}</a></b>
          <small>{countOf(passages.length, "quote")} · {bookIds.length === 1 ? `all from ${passages[0]!.bookTitle}` : `from ${countOf(bookIds.length, "work")}`}</small>
        </span>
      </header>
      {bookIds.length > 1 && (
        <ul className={styles.filters} aria-label="Show quotes from one work">
          {bookIds.map((bookId) => {
            const title = passages.find((passage) => passage.bookId === bookId)!.bookTitle;
            const work = works?.get(bookId);
            return (
              <li key={bookId}>
                <button type="button" aria-pressed={only === bookId} aria-label={`Only quotes from ${title}`} title={title} onClick={() => setOnly(only === bookId ? undefined : bookId)}>
                  {work ? <Thumb work={work} onArt={onArtFor(bookId)} /> : <span className={styles.thumb} data-thumb="" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > 0 && <ol className={styles.quotes}>{shown.map((passage) => <ThreadQuote key={passage.highlightId} passage={passage} work={works?.get(passage.bookId)} />)}</ol>}
      {left > 0 && (expanded
        ? <a className={styles.moreRow} href={page}>{countOf(left, "more quote")} in the thread<Icon name="chevron-right" size={13} aria-hidden="true" /></a>
        : <button type="button" className={styles.moreRow} onClick={() => setExpanded(true)}>{countOf(Math.min(left, MOST - FIRST), "more quote")}<Icon name="chevron-down" size={13} aria-hidden="true" /></button>)}
      <Strip icon="threads" open={{ href: page, label: `Open the thread ${thread.name}` }}>Thread</Strip>
    </article>
  );
}

/** Works the Assistant recommends from the library, each with its reason; a work no longer there is left out. */
export function PickCards({ items }: { readonly items: readonly CardItem[] }) {
  const works = useWorks(items.map((item) => item.id));
  if (!works) return <Placeholder items={items} busy />;
  // A "reason" that only names the work's maker says nothing the card doesn't already show.
  const picks = items.flatMap((item) => { const work = works.get(item.id); return work ? [{ work, why: sameWords(item.why, creatorsLabel(work)) ? undefined : item.why }] : []; });
  if (picks.length === 0) return <Placeholder items={items} busy={false} />;
  // With no reason left, they are a list of works, not picks.
  if (!picks.some(({ why }) => why)) return <WorkGroup items={items} works={works} />;
  return <PickRows picks={picks} />;
}

/** Whether a reason is only the maker's name, "by" or a full stop aside. */
const sameWords = (why: string | undefined, maker: string | undefined) => {
  const plain = (text: string) => text.trim().replace(/^by\s+/iu, "").replace(/\.$/u, "").toLocaleLowerCase();
  return Boolean(why && maker) && plain(why!) === plain(maker!);
};

function PickRows({ picks }: { readonly picks: readonly { readonly work: Work; readonly why: string | undefined }[] }) {
  const { props: wash, onArtFor } = useArtBlend(picks.map(({ work }) => work.id));
  return (
    <div className={`${styles.card} ll-art-wash`} {...wash}>
      <ul className={styles.rows} aria-label="Picks from your library">
        {picks.map(({ work, why }) => {
          const maker = creatorsLabel(work);
          return (
            <li key={work.id} className={styles.pick}>
              <span className={styles.pickCover} data-thumb="" aria-hidden="true"><Cover book={work} onArt={onArtFor(work.id)} /></span>
              <span className={styles.grow}>
                <b>{work.title}</b>
                {maker && <small>{maker}</small>}
                {why && <span className={styles.why} data-why="">{why}</span>}
              </span>
              <a className={styles.go} href={href.work(work.id)} aria-label={`Open ${work.title}`} title={`Open ${work.title}`}><Icon name="open" size={16} aria-hidden="true" /></a>
            </li>
          );
        })}
      </ul>
      <Strip icon="passages">{countOf(picks.length, "pick")} from your library</Strip>
    </div>
  );
}

/** Reads the Statistics page's figures once; undefined while reading, null if they can't be read. */
function useStatistics(): MediaStatistics | null | undefined {
  const [statistics, setStatistics] = useState<MediaStatistics | null>();
  useEffect(() => {
    let active = true;
    void window.leaflogue.statistics.get().then((found) => found.media, () => null).then((found) => { if (active) setStatistics(found); });
    return () => { active = false; };
  }, []);
  return statistics;
}

/** One row of bars, as long as its share of the longest. */
function Bars({ label, rows }: { readonly label: string; readonly rows: readonly { readonly key: string; readonly name: ReactNode; readonly count: number; readonly color?: string; readonly said?: string }[] }) {
  const most = Math.max(1, ...rows.map(({ count }) => count));
  return (
    <>
      <p className={styles.sec} aria-hidden="true">{label}</p>
      <ul className={styles.bars} aria-label={label}>
        {rows.map(({ key, name, count, color, said }) => (
          <li key={key} aria-label={said}>
            <span className={styles.barName}>{name}</span>
            <i aria-hidden="true" style={{ "--w": `${(count / most) * 100}%`, ...(color ? { "--col": color } : {}) } as CSSProperties} />
            <em>{count.toLocaleString()}</em>
          </li>
        ))}
      </ul>
    </>
  );
}

const STATS_ICON: Readonly<Record<StatisticsMedium, IconName>> = { book: "book", film: "film", show: "show", music: "music", game: "game" };

/**
 * A period's statistics, from the same figures the Statistics page shows:
 * counts as tiles, finished works by medium as bars, then who was quoted most.
 * The link only names the period and medium, so the numbers are never the model's.
 */
export function StatsCard({ spec }: { readonly spec: string }) {
  const [period, medium] = spec.split("/") as [StatisticsPeriod, StatisticsMedium | undefined];
  const statistics = useStatistics();
  const when = period === "all" ? "all time" : "this year";
  const label = ["Statistics", medium && tabLabel(medium).toLocaleLowerCase(), when].filter(Boolean).join(", ");
  const foot = [period === "all" ? "All time" : `This year · ${new Date().getFullYear()}`, medium && tabLabel(medium)].filter(Boolean).join(" · ");
  const open = { href: href.statistics(), label: "Open Statistics" };
  if (statistics === undefined) return <div className={styles.card} aria-busy="true"><p className={styles.empty}>Counting…</p></div>;
  const slice = statistics?.scopes[medium ?? "all"]?.[period];
  if (!slice) {
    return (
      <div className={styles.card}>
        <p className={styles.empty}>{statistics ? "Nothing to count yet." : "Statistics aren't available right now."}</p>
        <Strip icon="statistics" open={open}>{foot}</Strip>
      </div>
    );
  }
  const finished = slice.finished.reduce((sum, { count }) => sum + count, 0);
  // Bars only for media with finishes, and only where there are several media to set side by side.
  const byMedium = slice.finished.length > 1 ? slice.finished.filter(({ count }) => count > 0) : [];
  const voices = slice.voices.slice(0, 4);
  return (
    <article className={styles.card} aria-label={label}>
      <dl className={styles.tiles}>
        <div><dt><Icon name="passages" size={13} aria-hidden="true" />Quotes</dt><dd>{slice.quotes.toLocaleString()}</dd></div>
        <div><dt><Icon name="note" size={13} aria-hidden="true" />Reflections</dt><dd>{slice.reflections.toLocaleString()}</dd></div>
        {slice.finished.length > 0 && <div><dt><Icon name="check" size={13} aria-hidden="true" />Finished</dt><dd>{finished.toLocaleString()}</dd></div>}
      </dl>
      {byMedium.length > 0 && (
        <Bars label="Finished, by medium" rows={byMedium.map(({ medium: tab, count }) => ({
          key: tab, count, color: mediumColor(tab), said: finishedIn(tab, count),
          name: <><Icon name={STATS_ICON[tab]} size={13} aria-hidden="true" />{tabLabel(tab)}</>,
        }))} />
      )}
      {voices.length > 0 && <Bars label="Who you quoted most" rows={voices.map((voice, index) => ({ key: `${index}:${voice.name}`, name: voice.name, count: voice.quotes }))} />}
      <Strip icon="statistics" open={open}>{foot}</Strip>
    </article>
  );
}
