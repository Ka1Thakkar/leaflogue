import type { CSSProperties, ReactNode } from "react";
import { TitleRow } from "@leaflogue/ui";
import s from "./skeletons.module.css";
import layout from "./work.module.css";
import library from "./library.module.css";
import daily from "./daily-quote.module.css";
import knowledge from "./knowledge.module.css";
import statistics from "./statistics.module.css";
import threads from "./threads.module.css";

/** Statistics' title across every medium; its loading state carries it too. */
export const ALL_MEDIA_TITLE = "What stayed with you";

/**
 * Loading states drawn in the shape of what is coming, on the page's own
 * layout classes, so content lands where its placeholder was and nothing
 * below it moves. Each is one status for assistive tech, read as `label`.
 */
function Skeleton({ label, className, children }: { readonly label: string; readonly className?: string; readonly children: ReactNode }) {
  return <div role="status" aria-busy="true" className={`${s.skeleton} ${className ?? ""}`}>
    <span className={s.srOnly}>{label}</span>
    <div aria-hidden="true" style={{ display: "contents" }}>{children}</div>
  </div>;
}

/** A grey block: `w` and `h` take any CSS length. */
export function Bone({ w, h = "1em", round, style }: { readonly w?: string; readonly h?: string; readonly round?: boolean; readonly style?: CSSProperties }) {
  return <i className={s.bone} data-round={round ? "" : undefined} style={{ width: w, height: h, ...style }} />;
}

/** A row of tabs still counting: the medium tabs of a mixed shelf, Writing or Statistics. */
export function TabsSkeleton({ className, widths = [44, 64, 56, 60, 64] }: { readonly className?: string; readonly widths?: readonly number[] }) {
  return <div className={`ui-tabs ${className ?? ""}`} aria-hidden="true">
    {widths.map((width, index) => <span key={index} className={`ui-tab ${s.tab}`}><Bone w={`${width}px`} h="11px" /></span>)}
  </div>;
}

/** The search, view, sort and Filters row above a list. */
function ToolbarSkeleton() {
  return <div className={s.toolbar}><Bone h="30px" /><Bone h="30px" /><Bone h="30px" /><Bone w="85px" h="30px" /></div>;
}

/**
 * Passages as the list they arrive in: rows in a work's panel, cards in
 * Writing's columns (its stylesheet turns the same list into cards). With
 * `showWork` each carries its work's cover and title, as mixed lists do.
 */
function PassagesSkeleton({ count, showWork }: { readonly count: number; readonly showWork: boolean }) {
  const lines = [[96, 70], [92, 88, 40], [80], [94, 60], [90, 84, 52], [72]];
  return <div className={`ui-panel ${knowledge.passageList}`} data-passages="">
    {Array.from({ length: count }, (_, index) => <article key={index} className={knowledge.annotation}>
      <p className={`${knowledge.passageMeta} ${s.meta}`} data-meta="">
        {showWork && <><Bone w="22px" h="33px" /><Bone w="88px" h="11px" /></>}
        <Bone w="64px" h="11px" />
      </p>
      <blockquote className={`${knowledge.quote} ${s.lines}`}>
        {lines[index % lines.length]!.map((width, line) => <Bone key={line} w={`${width}%`} h="15px" />)}
      </blockquote>
    </article>)}
  </div>;
}

/** A book, film, show, album or game page: its hero, then the writing beside its details. */
export function WorkSkeleton({ label = "Opening…", book }: { readonly label?: string; readonly book?: boolean }) {
  return <Skeleton label={label} className={layout.page}>
    <section className={layout.hero}>
      {/* A book's cover leaves room for its pages beside it, so it stands shorter than a poster. */}
      <div className={layout.heroCover}><div className={s.cover} data-book={book ? "" : undefined}><Bone w="100%" h="100%" /></div></div>
      <div className={layout.heroText}>
        <Bone w="88px" h="20px" round />
        <Bone w="min(420px, 80%)" h="clamp(36px, 4.6vw, 64px)" />
        <Bone w="180px" h="14px" />
        <div className={`${layout.actions} ${s.heroActions}`}><Bone w="110px" h="30px" /><Bone w="30px" h="30px" /><Bone w="30px" h="30px" /></div>
      </div>
    </section>
    <div className={layout.body}>
      <div className={layout.main}>
        <div className={`ui-panel ${layout.panel}`}>
          <TabsSkeleton widths={[36, 64, 88]} />
          <ToolbarSkeleton />
          <PassagesSkeleton count={2} showWork={false} />
        </div>
      </div>
      <div className={layout.side}>
        {/* Details: the status, then a book's history, collections, tags, description and merge, or another work's collections and tags. */}
        <div className={`ui-panel ${layout.panel}`} data-details="">
          <div className={s.head}><Bone w="64px" h="11px" /></div>
          <div className={`${s.lines} ${s.field}`}><Bone w="96px" h="11px" /><Bone h="30px" /></div>
          {(book ? [112, 96, 56, 120, 116] : [88, 48]).map((width, index) => <div key={index} className={s.disclosure}><Bone w={`${width}px`} h="13px" /></div>)}
        </div>
        {book && <div className={`ui-panel ${layout.panel}`}><Bone w="96px" h="11px" /></div>}
      </div>
    </div>
  </Skeleton>;
}

/** The shelf of covers. */
export function ShelfSkeleton({ label = "Loading your library…" }: { readonly label?: string }) {
  return <Skeleton label={label} className={library.posters}>
    {Array.from({ length: 12 }, (_, index) => <div key={index} className={s.poster}>
      <Bone w="100%" h="auto" style={{ aspectRatio: "2 / 3" }} />
      <Bone w="80%" h="13px" /><Bone w="55%" h="11px" />
    </div>)}
  </Skeleton>;
}

/** Today's quote, the size of the band it becomes. */
export function DailyQuoteSkeleton() {
  return <Skeleton label="Choosing today's quote…" className={daily.spot}>
    <div className={`${daily.cover} ${s.dailyCover}`}><Bone w="100%" h="100%" /></div>
    <div className={daily.body}>
      <div className={s.row}><Bone w="96px" h="20px" round /><Bone w="120px" h="12px" /></div>
      {/* The band's own figure keeps room for the longest quote, so the shelf below never moves. */}
      <div className={daily.figure}>
        <div className={`${s.lines} ${s.indent}`}><Bone w="min(420px, 92%)" h="20px" /><Bone w="min(380px, 80%)" h="20px" /></div>
        <Bone w="110px" h="12px" style={{ marginLeft: 21 }} />
      </div>
      <div className={daily.actions}><Bone w="96px" h="30px" /><Bone w="30px" h="30px" /><Bone w="30px" h="30px" /></div>
    </div>
  </Skeleton>;
}

/** Passages loading where a list of them goes: cards in Writing, rows on a work's page. */
export function CardsSkeleton({ label = "Finding your passages…", count = 6, showWork = true }: { readonly label?: string; readonly count?: number; readonly showWork?: boolean }) {
  return <Skeleton label={label}>
    <PassagesSkeleton count={count} showWork={showWork} />
  </Skeleton>;
}

/** A row of figures: Statistics' and Threads' totals. */
export function FiguresSkeleton({ count }: { readonly count: number }) {
  return <div className={s.figures} aria-hidden="true">
    {Array.from({ length: count }, (_, index) => <div key={index} className={`${s.panel} ${s.figure}`}>
      <Bone w="72px" h="11px" /><Bone w="44px" h="26px" /><Bone w="88px" h="11px" />
    </div>)}
  </div>;
}

/** A dashboard panel: its heading and note along the top, the rest to come. */
function PanelSkeleton({ height }: { readonly height: number }) {
  return <div className={`${s.panel} ${s.widget}`} style={{ minHeight: height }}>
    <div className={s.widgetHead}><Bone w="96px" h="11px" /><Bone w="120px" h="11px" /></div>
  </div>;
}

/** Statistics while it counts: its title and controls, the medium tabs, the totals, the activity and two panels. */
export function StatisticsSkeleton() {
  return <div className={statistics.page}>
    <TitleRow title={ALL_MEDIA_TITLE} actions={<span className={statistics.controls} aria-hidden="true"><Bone w="128px" h="30px" /><Bone w="110px" h="30px" /></span>} />
    <Skeleton label="Counting your library…" className={statistics.page}>
      <TabsSkeleton className={statistics.tabs} widths={[88, 72, 64, 72, 64, 64]} />
      <FiguresSkeleton count={6} />
      <PanelSkeleton height={244} />
      <div className={s.pair}><PanelSkeleton height={324} /><PanelSkeleton height={324} /></div>
    </Skeleton>
  </div>;
}

/** Threads while they load: the title and New thread, the totals, then the list beside the open thread. */
export function ThreadsSkeleton() {
  return <div className={threads.page}>
    <TitleRow title="Threads" actions={<Bone w="124px" h="30px" />} />
    <div className={threads.loadingLayout}>
      <FiguresSkeleton count={4} />
      <div className={threads.layout}><RowsSkeleton label="Opening your threads…" rows={2} /><RowsSkeleton label="Opening the thread…" rows={3} /></div>
    </div>
  </div>;
}

/** A list of passages in a panel: a thread's, or a source's lines. */
export function RowsSkeleton({ label, rows = 4 }: { readonly label: string; readonly rows?: number }) {
  return <Skeleton label={label} className={`${s.panel} ${s.rows}`}>
    {Array.from({ length: rows }, (_, index) => <div key={index} className={s.passage}>
      <Bone w="36px" h="52px" />
      <div className={s.lines}><Bone w="40%" h="11px" /><Bone w="96%" h="15px" /><Bone w="88%" h="15px" /><Bone w="52%" h="15px" /></div>
    </div>)}
  </Skeleton>;
}
