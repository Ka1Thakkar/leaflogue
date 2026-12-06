import type { CSSProperties, ReactNode } from "react";
import s from "./skeletons.module.css";
import layout from "./work.module.css";
import library from "./library.module.css";
import daily from "./daily-quote.module.css";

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

/** A book, film, show, album or game page: its hero, then the writing beside its details. */
export function WorkSkeleton({ label = "Opening…" }: { readonly label?: string }) {
  return <Skeleton label={label} className={layout.page}>
    <section className={layout.hero}>
      <div className={s.cover}><Bone w="100%" h="100%" /></div>
      <div className={s.heroText}>
        <Bone w="88px" h="20px" round />
        <Bone w="min(520px, 80%)" h="clamp(40px, 6vw, 64px)" />
        <Bone w="180px" h="14px" />
        <div className={s.row}><Bone w="112px" h="30px" /><Bone w="136px" h="30px" /><Bone w="30px" h="30px" /></div>
      </div>
    </section>
    <div className={layout.body}>
      <div className={layout.main}><div className={s.panel} style={{ minHeight: 280 }} /></div>
      <div className={layout.side}><div className={s.panel} style={{ minHeight: 220 }} /><div className={s.panel} style={{ minHeight: 52 }} /></div>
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
      <Bone w="200px" h="20px" round />
      <div className={s.lines}><Bone w="92%" h="22px" /><Bone w="86%" h="22px" /><Bone w="60%" h="22px" /></div>
      <Bone w="120px" h="12px" />
      <div className={s.row}><Bone w="104px" h="30px" /><Bone w="108px" h="30px" /><Bone w="128px" h="30px" /></div>
    </div>
  </Skeleton>;
}

/** Quote cards, in columns as Writing lays them out. */
export function CardsSkeleton({ label = "Finding your passages…", count = 6 }: { readonly label?: string; readonly count?: number }) {
  const heights = [148, 112, 172, 128, 156, 104];
  return <Skeleton label={label} className={s.cards}>
    {Array.from({ length: count }, (_, index) => <div key={index} className={s.panel} style={{ minHeight: heights[index % heights.length] }} />)}
  </Skeleton>;
}

/** A row of figures: Statistics' and Threads' totals. */
export function FiguresSkeleton({ count }: { readonly count: number }) {
  return <div className={s.figures} aria-hidden="true">
    {Array.from({ length: count }, (_, index) => <div key={index} className={s.panel} style={{ minHeight: 106 }} />)}
  </div>;
}

/** Statistics: the medium tabs, the totals, the activity and two panels. */
export function StatisticsSkeleton() {
  return <Skeleton label="Counting your library…" className={s.stack}>
    <div className={s.row}><Bone w="104px" h="28px" /><Bone w="88px" h="28px" /><Bone w="80px" h="28px" /><Bone w="84px" h="28px" /></div>
    <FiguresSkeleton count={6} />
    <div className={s.panel} style={{ minHeight: 244 }} />
    <div className={s.pair}><div className={s.panel} style={{ minHeight: 324 }} /><div className={s.panel} style={{ minHeight: 324 }} /></div>
  </Skeleton>;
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
