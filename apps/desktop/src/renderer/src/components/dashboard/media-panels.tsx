import type { ReactNode } from "react";
import { STATISTICS_MEDIA, type DashboardChart, type MediaStatistics, type ReadingStatus, type ScopeStatistics, type StatisticsCoverage, type StatisticsMedium, type StatisticsPeriod, type StatisticsPerson, type StatisticsProgress, type StatisticsScope, type WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter, scopeMedia, statisticsMediumOf, statisticsPolicy, statusLabelFor } from "@leaflogue/domain";
import { AreaChart, Bars, Dot, Legend, Meter, Ranked, type Bar } from "@leaflogue/ui";
import { href } from "../../router";
import { countOf } from "../shared";
import { finishedIn, legendFor, mediumChart, mediumColor, MediumMark, tabLabel, WorkThumb } from "./media";
import styles from "./dashboard.module.css";

/*
 * The panels of the stat sheet that follow the medium tab: each takes one
 * tab's statistics in one period and draws them with the shared charts.
 */

export interface ScopeContext {
  readonly media: MediaStatistics;
  readonly scope: StatisticsScope;
  readonly period: StatisticsPeriod;
  readonly slice: ScopeStatistics;
}

/** The media the chosen tab covers. */
export const scopedMedia = ({ media, scope }: ScopeContext) => scopeMedia(scope, media.media);

/** The finishing media of a tab, in their own units: books finished, films watched. */
export function FinishedUnits({ finished }: { readonly finished: ScopeStatistics["finished"] }) {
  return (
    <span className={styles.units}>
      {finished.map(({ medium, count }) => (
        <span key={medium}><Dot color={mediumColor(medium)} />{finishedIn(medium, count)}</span>
      ))}
    </span>
  );
}

/** "Jan" for a month, "2026" for a year, with the full name for the hover card and table. */
function bucketLabel(key: string): { label: string; detail: string } {
  if (key.length === 4) return { label: key, detail: key };
  const date = new Date(`${key}-01T00:00:00Z`);
  return {
    label: date.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }),
    detail: date.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" }),
  };
}

/** Stacked by medium on All media, one colour on a medium's own tab. */
function stacked(counts: readonly { medium: StatisticsMedium; count: number }[], stack: boolean): Pick<Bar, "value" | "segments"> {
  const value = counts.reduce((sum, { count }) => sum + count, 0);
  return stack
    ? { value, segments: counts.map(({ medium, count }) => ({ label: tabLabel(medium), value: count, color: mediumColor(medium) })) }
    : { value };
}

/** The media with any writing in a set of stacked counts, in tab order. */
function mediaWithWriting(rows: readonly { readonly counts: readonly { medium: StatisticsMedium; count: number }[] }[]): StatisticsMedium[] {
  return STATISTICS_MEDIA.filter((medium) => rows.some(({ counts }) => counts.some((entry) => entry.medium === medium && entry.count > 0)));
}

/**
 * Writing per month (this year) or per year (all time), stacked by medium on
 * All media and in the tab's colour otherwise, with a line for the panel's
 * header naming the busiest and the average its dashed line marks.
 */
export function whereItCameFrom(context: ScopeContext, chart: DashboardChart = "columns"): { readonly summary?: string; readonly body: ReactNode } {
  const stack = context.scope === "all";
  const bars: Bar[] = context.slice.buckets.map(({ key, counts }) => ({ ...bucketLabel(key), ...stacked(counts, stack) }));
  const max = Math.max(0, ...bars.map(({ value }) => value));
  // "October was busiest" this year; "2025 was busiest" over all time.
  const top = max > 0 ? context.slice.buckets[bars.findIndex(({ value }) => value === max)] : undefined;
  const busiest = top && (top.key.length === 4 ? top.key : new Date(`${top.key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" }));
  const shown = stack ? bars : bars.map((bar) => ({ ...bar, highlight: max > 0 && bar.value === max }));
  return {
    ...(busiest ? { summary: `${busiest} was busiest · average ${Math.round(bars.reduce((sum, { value }) => sum + value, 0) / bars.length).toLocaleString()}` } : {}),
    body: (
      <>
        {chart === "area"
          ? <AreaChart title={`Quotes and reflections by ${context.period === "year" ? "month" : "year"}`} bars={bars} height={170} average />
          : <Bars title={`Quotes and reflections by ${context.period === "year" ? "month" : "year"}`} bars={shown} height={170} share average />}
        {stack && <Legend items={legendFor(mediaWithWriting(context.slice.buckets))} />}
      </>
    ),
  };
}

/** A work's reflections: a light tint of its quotes' colour, so they never pass for another medium. */
export function reflectionColor(color: string): string {
  return `color-mix(in srgb, ${color} 40%, transparent)`;
}

/** The works with the most writing, each with its cover, maker, and a meter of quotes in its medium's colour then reflections. */
export function TopWorks({ context, tall }: { readonly context: ScopeContext; readonly tall: boolean }) {
  const all = context.scope === "all";
  return (
    <Ranked entries={context.slice.topWorks.slice(0, tall ? 10 : 5).map((work) => {
      const color = mediumColor(statisticsMediumOf(work.medium));
      return {
        key: work.workId,
        label: work.title,
        href: href.page({ id: work.workId, medium: work.medium }),
        lead: <WorkThumb work={work} />,
        sub: [work.creators.join(", "), all ? getWorkAdapter(work.medium).label.toLowerCase() : ""].filter(Boolean).join(" · ") || undefined,
        value: work.quotes + work.reflections,
        shown: `${work.quotes.toLocaleString()} · ${work.reflections.toLocaleString()}`,
        parts: [{ value: work.quotes, color }, { value: work.reflections, color: reflectionColor(color) }],
      };
    })} />
  );
}

/** Creators and credited people, with their roles; on All media their media are named too, not left to colour. */
export function Voices({ context, tall }: { readonly context: ScopeContext; readonly tall: boolean }) {
  const all = context.scope === "all";
  return (
    <Ranked entries={context.slice.voices.slice(0, tall ? 10 : 5).map((voice) => ({
      key: voice.name,
      label: voice.name,
      // One medium's tab is already all in its colour.
      ...(all ? { dot: mediumColor(voice.media[0]!) } : {}),
      sub: [voice.roles.join(" · "), all ? voice.media.map(tabLabel).join(", ") : ""].filter(Boolean).join(" · "),
      value: voice.quotes,
      color: mediumColor(voice.media[0]!),
    }))} />
  );
}

/** "1 of 4 books finished": the unit follows the total. */
const PROGRESS_UNITS: Readonly<Record<StatisticsProgress["kind"], { one: string; other: string }>> = {
  series: { one: "book finished", other: "books finished" },
  show: { one: "episode watched", other: "episodes watched" },
  album: { one: "song with quotes", other: "songs with quotes" },
};
const PROGRESS_TITLES: Readonly<Record<StatisticsProgress["kind"], string>> = { series: "Series", show: "Shows", album: "Albums" };
/** Which kinds of progress each tab can hold. */
const PROGRESS_KINDS: Readonly<Partial<Record<StatisticsMedium, StatisticsProgress["kind"]>>> = { book: "series", show: "show", music: "album" };
/** Segments drawn per row; longer series and shows are drawn to scale. */
const SEGMENTS = 24;

/** The progress panel's title for a tab: "Series", "Shows", or "Series, shows and albums". */
export function progressTitle(context: ScopeContext): string | undefined {
  const kinds = scopedMedia(context).flatMap((medium) => PROGRESS_KINDS[medium] ?? []);
  if (kinds.length === 0) return undefined;
  const names = kinds.map((kind, index) => (index === 0 ? PROGRESS_TITLES[kind] : PROGRESS_TITLES[kind].toLowerCase()));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Whether episodes or songs could be listed on this tab but the host can't link them. */
export function progressGap(context: ScopeContext): boolean {
  return context.media.gaps.includes("work-links") && scopedMedia(context).some((medium) => medium === "show" || medium === "music");
}

/** Book series, shows and albums, as segments filled for each book finished, episode watched or song quoted. */
export function ProgressList({ context, tall }: { readonly context: ScopeContext; readonly tall: boolean }) {
  return (
    <ul className={styles.series}>
      {context.slice.progress.slice(0, tall ? 8 : 4).map((item) => {
        const drawn = Math.min(item.of, SEGMENTS);
        const filled = Math.round((item.done / Math.max(1, item.of)) * drawn);
        return (
          <li key={`${item.kind}:${item.workId ?? item.title}`} style={mediumChart(item.medium)}>
            <div>
              {item.workId ? <a href={href.page({ id: item.workId, medium: item.kind === "show" ? "show" : "album" })}>{item.title}</a> : <span>{item.title}</span>}
              <span className="ui-number">{item.writing.toLocaleString()}</span>
            </div>
            <div className={styles.seriesBooks} aria-hidden="true">
              {Array.from({ length: drawn }, (_, index) => <i key={index} data-finished={index < filled ? "" : undefined} />)}
            </div>
            <span className="ui-sub">{item.done.toLocaleString()} of {item.of.toLocaleString()} {PROGRESS_UNITS[item.kind][item.of === 1 ? "one" : "other"]}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Works named under each thread; the rest are counted, so one long thread never stretches its whole row. */
const THREAD_WORKS = 4;

/** Threads whose writing spans media, each work a chip in its medium's colour; the tab's own works come first and others are dimmed. */
export function ThreadList({ context, tall }: { readonly context: ScopeContext; readonly tall: boolean }) {
  const media = scopedMedia(context);
  const inTab = (work: { readonly medium: WorkMedium }) => media.includes(statisticsMediumOf(work.medium));
  return (
    <ul className={styles.threads}>
      {context.slice.threads.slice(0, tall ? 6 : 3).map((thread) => (
        <li key={thread.threadId}>
          <a href={href.thread(thread.threadId)}>{thread.name}</a>
          <span className="ui-sub">{thread.media.map(tabLabel).join(", ")}</span>
          <span className={styles.chips}>
            {[...thread.works].sort((a, b) => Number(inTab(b)) - Number(inTab(a))).slice(0, THREAD_WORKS).map((work) => (
              <a key={work.workId} href={href.page({ id: work.workId, medium: work.medium })} className={styles.chip} data-outside={inTab(work) ? undefined : ""}>
                <MediumMark medium={work.medium} /><span>{work.title}</span>
              </a>
            ))}
            {thread.works.length > THREAD_WORKS && <a href={href.thread(thread.threadId)} className={styles.chip} data-outside="">{(thread.works.length - THREAD_WORKS).toLocaleString()} more</a>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Dated finishes per year, stacked by medium on All media, each medium in its own unit. */
export function FinishedYears({ context }: { readonly context: ScopeContext }) {
  const stack = context.scope === "all";
  const media = context.slice.finished.map(({ medium }) => medium);
  const bars: Bar[] = context.slice.finishedByYear.map(({ year, counts }) => ({
    label: String(year), detail: `Finished in ${year}`, ...stacked(counts, stack),
  }));
  return (
    <>
      <Bars title={finishedTitle(context) ?? "Finished each year"} height={90} bars={bars} />
      {stack && <Legend items={media.map((medium) => ({ label: finishedLegend(medium), color: mediumColor(medium) }))} />}
    </>
  );
}

/** How filled each status reads: finished solid, then under way, set aside, and not started. */
const STANDING_SHADE: Readonly<Record<ReadingStatus, number>> = { finished: 100, reading: 65, paused: 40, unread: 18 };

/** Works by status: a list on one medium's tab, one line per medium across media. */
export function Standing({ context }: { readonly context: ScopeContext }) {
  // A status, or a medium, with nothing in it says nothing.
  const standing = context.slice.standing.map(({ medium, counts }) => ({ medium, counts: counts.filter(({ count }) => count > 0) })).filter(({ counts }) => counts.length > 0);
  if (context.scope !== "all") {
    return (
      <Ranked entries={standing.flatMap(({ medium, counts }) => counts.map(({ status, count }) => ({
        key: `${medium}:${status}`, label: statusLabelFor(medium, status) ?? status, value: count,
      })))} />
    );
  }
  return (
    <ul className={styles.standing}>
      {standing.map(({ medium, counts }) => {
        const total = counts.reduce((sum, { count }) => sum + count, 0);
        const held = [...counts].sort((a, b) => STANDING_SHADE[b.status] - STANDING_SHADE[a.status]);
        const color = mediumColor(statisticsMediumOf(medium));
        return (
          <li key={medium}>
            <div><span>{getWorkAdapter(medium).plural}</span><span className="ui-number">{total.toLocaleString()}</span></div>
            <Meter value={total} max={total} parts={held.map(({ status, count }) => ({ value: count, color: `color-mix(in srgb, ${color} ${STANDING_SHADE[status]}%, transparent)` }))} />
            <span className="ui-sub">{held.map(({ status, count }) => `${count.toLocaleString()} ${(statusLabelFor(medium, status) ?? status).toLowerCase()}`).join(" · ")}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Works by decade of release, stacked by medium on All media. */
export function Decades({ context }: { readonly context: ScopeContext }) {
  const stack = context.scope === "all";
  const { decades } = context.slice;
  const bars: Bar[] = decades.map(({ decade, counts }) => ({ label: `${decade}s`, detail: `From the ${decade}s`, ...stacked(counts, stack) }));
  const max = Math.max(...bars.map(({ value }) => value));
  return (
    <>
      <Bars title="Works by decade of release" height={110} unit="work" share bars={stack ? bars : bars.map((bar) => ({ ...bar, highlight: bar.value === max }))} />
      {stack && <Legend items={legendFor(mediaWithWriting(decades))} />}
    </>
  );
}

/** Who says the quotes, each named with the work they are in. */
export function Characters({ context, tall }: { readonly context: ScopeContext; readonly tall: boolean }) {
  return (
    <Ranked entries={context.slice.characters.slice(0, tall ? 10 : 5).map((character) => {
      const color = mediumColor(statisticsMediumOf(character.medium));
      return {
        key: `${character.workId}:${character.name}`, label: character.name, sub: character.title, value: character.quotes, color,
        href: href.page({ id: character.workId, medium: character.medium }), ...(context.scope === "all" ? { dot: color } : {}),
      };
    })} />
  );
}

/** Cast or crew, by how many works they are credited in. */
export function People({ people, context, tall }: { readonly people: readonly StatisticsPerson[]; readonly context: ScopeContext; readonly tall: boolean }) {
  const all = context.scope === "all";
  return (
    <Ranked entries={people.slice(0, tall ? 10 : 5).map((person) => ({
      key: person.name, label: person.name, value: person.works, color: mediumColor(person.media[0]!),
      ...(all ? { dot: mediumColor(person.media[0]!) } : {}),
      sub: [person.roles.join(" · "), all ? person.media.map(tabLabel).join(", ") : ""].filter(Boolean).join(" · "),
    }))} />
  );
}

/** Anime beside the reader's other shows, by quotes kept. */
export function Formats({ context }: { readonly context: ScopeContext }) {
  return (
    <Ranked entries={context.slice.formats.map(({ format, shows, episodes, quotes }) => ({
      key: format, label: format === "anime" ? "Anime" : "Other shows", value: quotes, color: mediumColor("show"),
      shown: countOf(quotes, "quote"), sub: `${countOf(shows, "show")} · ${countOf(episodes, "episode")} watched`,
    }))} />
  );
}

/** "Books finished", "Films watched": a medium's unit as a legend names it. */
function finishedLegend(medium: StatisticsMedium): string {
  const other = statisticsPolicy(medium).finished?.other ?? tabLabel(medium);
  return other.charAt(0).toUpperCase() + other.slice(1);
}

/** "Finished each year", or one medium's own: "Films watched each year". */
export function finishedTitle(context: ScopeContext): string | undefined {
  if (context.slice.finished.length === 0) return undefined;
  return context.scope === "all" ? "Finished each year" : `${finishedLegend(context.scope)} each year`;
}

/** "finished film", or "finished work" across media. */
export function finishedNoun(scope: StatisticsScope): string {
  return scope === "all" ? "finished work" : `finished ${tabLabel(scope).toLowerCase().replace(/s$/u, "")}`;
}

/** What a coverage line is called, counts and feeds, on each kind of tab. */
function coverageWords(key: StatisticsCoverage["key"], scope: StatisticsScope): { label: string; unit: string; use: string } {
  switch (key) {
    case "dates": return scope === "book"
      ? { label: "Highlight date", unit: "quote", use: "used by activity and months; the rest count on the day they were added" }
      : scope === "all"
        ? { label: "Highlight or save date", unit: "quote", use: "used by activity and months; the rest count on the day they were added" }
        : { label: "Save date", unit: "quote", use: "used by activity and months" };
    case "finish-dates": return { label: "Finish date", unit: finishedNoun(scope), use: "used by finished each year" };
    case "series": return { label: "Series", unit: "book", use: "used by series" };
    case "credits": return { label: "Creators and credits", unit: "work", use: "used by voices you quote" };
    case "episodes": return { label: "Episode list", unit: "show", use: "used by shows" };
    case "tracks": return { label: "Album tracks", unit: "album", use: "used by albums" };
  }
}

/** How much of the tab carries each kind of data, so a chart can say what it leaves out. */
export function CoverageList({ context }: { readonly context: ScopeContext }) {
  const gap = context.media.gaps.includes("work-links");
  const unfinished = context.scope === "all" ? undefined : statisticsPolicy(context.scope).unfinished;
  return (
    <ul className={styles.coverageList} data-columns="">
      {context.slice.coverage.filter(({ of }) => of > 0).map(({ key, have, of }) => {
        const words = coverageWords(key, context.scope);
        // The web app can't list a show's episodes or an album's songs yet.
        if (gap && (key === "episodes" || key === "tracks")) return <CoverageLine key={key} label={words.label} use="listed in the desktop app" />;
        return (
          <CoverageLine key={key} label={words.label} use={words.use}
            figure={<span className="ui-number">{have.toLocaleString()} of {countOf(of, words.unit)}</span>}
            meter={<Meter value={have} max={of} tone={have >= of ? "good" : "mark"} />} />
        );
      })}
      {unfinished && <CoverageLine label="No finishing" use={unfinished} />}
    </ul>
  );
}

function CoverageLine({ label, use, figure, meter }: { readonly label: string; readonly use: string; readonly figure?: ReactNode; readonly meter?: ReactNode }) {
  return (
    <li className={styles.coverage}>
      <div><span>{label}</span>{figure}</div>
      {meter}
      <span className="ui-sub">{use}</span>
    </li>
  );
}
