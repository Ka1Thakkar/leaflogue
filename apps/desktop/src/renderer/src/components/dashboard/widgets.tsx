import type { ReactNode } from "react";
import type { DashboardChart, DashboardWidgetId, DashboardWidth, LibraryPassageStatistic, LibraryProgressStatistic, LibraryStatistics, StatisticsMedium } from "@leaflogue/contracts";
import { statisticsMediumOf, statisticsPolicy } from "@leaflogue/domain";
import { Bars, Dot, FillHeatmap, Panel, StatTile, type Bar } from "@leaflogue/ui";
import { href } from "../../router";
import { DailyHighlight } from "../DailyHighlight";
import { countOf } from "../shared";
import { formatDay, parseDay } from "../local-days";
import { sub, hourName } from "./helpers";
import { scopeChart, tabLabel, worksIn } from "./media";
import { CoverageList, finishedNoun, finishedTitle, FinishedUnits, FinishedYears, progressGap, ProgressList, progressTitle, reflectionColor, scopedMedia, ThreadList, TopWorks, Voices, whereItCameFrom, type ScopeContext } from "./media-panels";
import styles from "./dashboard.module.css";

/** Everything a widget draws from: the library's statistics, and the tab and period chosen. */
export interface WidgetContext extends ScopeContext {
  readonly statistics: LibraryStatistics;
  readonly width: DashboardWidth;
  readonly tall: boolean;
  /** How the widget's chart draws, for widgets that offer `charts`. */
  readonly chart: DashboardChart;
}

export const CHART_LABELS: Readonly<Record<DashboardChart, string>> = { columns: "Columns", area: "Area" };

export interface WidgetDefinition {
  readonly title: string;
  /** One line for the list of widgets to add. */
  readonly description: string;
  /** Keep the panel's own height instead of matching its row, e.g. a quote beside a list. */
  readonly natural?: boolean;
  /**
   * The media it counts, when not every medium: the reading charts count
   * books, so they show only where a tab holds nothing else.
   */
  readonly counts?: readonly StatisticsMedium[];
  /** The ways its chart can draw, offered while customising; the first is the default. */
  readonly charts?: readonly DashboardChart[];
  /** Nothing to show for this library: hidden on the page, a placeholder while customising. */
  readonly render: (context: WidgetContext) => ReactNode | null;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const WEEKDAY_NAMES = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"] as const;
const LENGTHS = ["≤100", "101–300", "301–600", "600+"] as const;
const LENGTH_NAMES = ["Up to 100", "101 to 300", "301 to 600", "Over 600"] as const;

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function weekdayBars(days: LibraryStatistics["days"]): Bar[] {
  const totals = [0, 0, 0, 0, 0, 0, 0];
  for (const { day, highlights } of days) totals[(parseDay(day).getDay() + 6) % 7]! += highlights;
  const max = Math.max(...totals);
  return totals.map((value, index) => ({ label: WEEKDAYS[index]!, detail: WEEKDAY_NAMES[index]!, value, highlight: max > 0 && value === max }));
}

/** How long a book has gone without a passage before it counts as set aside. */
const QUIET_DAYS = 30;

function daysSince(day: string): number {
  return Math.round((parseDay(today()).getTime() - parseDay(day).getTime()) / 86_400_000);
}

/** "today", "yesterday", "5 days ago", "3 months ago", "2 years ago". */
function ago(day: string): string {
  const days = daysSince(day);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (days < 30) return format.format(-days, "day");
  if (days < 365) return format.format(-Math.round(days / 30.4), "month");
  return format.format(-Math.round(days / 365.25), "year");
}

function timeOfDay(hour: number): string {
  if (hour < 5) return "late at night";
  if (hour < 12) return "in the morning";
  if (hour < 17) return "in the afternoon";
  if (hour < 21) return "in the evening";
  return "at night";
}

/** A short list of passages, each opening its place on the book's page. */
function Passages({ passages, label }: { readonly passages: readonly LibraryPassageStatistic[]; readonly label: (passage: LibraryPassageStatistic) => string }) {
  return (
    <ul className={styles.passages}>
      {passages.map((passage) => (
        <li key={passage.highlightId}>
          <blockquote>{passage.text}</blockquote>
          <span className="ui-sub"><a href={href.book(passage.bookId, passage.highlightId)}>{passage.title}</a> · {label(passage)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Books being read or set aside, with when each last had a passage. */
function Progress({ books, quote }: { readonly books: readonly LibraryProgressStatistic[]; readonly quote: boolean }) {
  return (
    <ul className={styles.progress}>
      {books.map((book) => (
        <li key={book.bookId}>
          <div>
            <a href={book.latest ? href.book(book.bookId, book.latest.highlightId) : href.book(book.bookId)}>{book.title}</a>
            {book.status === "paused" && <span className={styles.badge}>paused</span>}
          </div>
          <span className="ui-sub">
            {book.authors.length > 0 && <>{book.authors.join(", ")} · </>}
            {book.lastDay ? `last passage ${ago(book.lastDay)}` : "no passages yet"}
            {book.highlights > 0 && <> · {countOf(book.highlights, "passage")}</>}
          </span>
          {quote && book.latest && <blockquote>{book.latest.text}</blockquote>}
        </li>
      ))}
    </ul>
  );
}


/** The reading charts count books only. */
const BOOKS: readonly StatisticsMedium[] = ["book"];

/** "Books with writing"; "Works with writing" across media. */
function worksTitle({ scope }: ScopeContext): string {
  return scope === "all" ? "Works with writing" : `${tabLabel(scope)} with writing`;
}

/** A panel in the tab's colour: one medium's charts take its colour, All media the theme's. */
function TabPanel({ context, title, actions, children }: { readonly context: ScopeContext; readonly title: ReactNode; readonly actions?: ReactNode; readonly children: ReactNode }) {
  return <Panel title={title} actions={actions} padded style={scopeChart(context.scope)}>{children}</Panel>;
}

export const WIDGETS: Readonly<Record<DashboardWidgetId, WidgetDefinition>> = {
  quotes: {
    title: "Quotes",
    description: "How many quotes you kept, and from which work most",
    render: ({ slice }) => {
      const top = [...slice.topWorks].sort((a, b) => b.quotes - a.quotes)[0];
      return <StatTile icon="passages" label="Quotes" value={slice.quotes.toLocaleString()} sub={top && top.quotes > 0 ? `top: ${top.title}` : undefined} />;
    },
  },
  reflections: {
    title: "Reflections",
    description: "How many reflections you wrote, and how many quotes have one",
    render: ({ slice }) => (
      <StatTile icon="note" label="Reflections" value={slice.reflections.toLocaleString()}
        sub={slice.quotes > 0 ? `on ${Math.round((slice.quotesWithReflection / slice.quotes) * 100)}% of quotes` : undefined} />
    ),
  },
  works: {
    title: "Works with writing",
    description: "How many works you kept something from",
    render: (context) => {
      const tabs = new Set(context.slice.worksByMedium.map(({ medium }) => statisticsMediumOf(medium)));
      // "across 3 media", or a tab's kinds of work when it has more than one: "2 shows · 9 episodes".
      const detail = context.scope === "all"
        ? (tabs.size > 1 ? `across ${tabs.size} media` : undefined)
        : (context.slice.worksByMedium.length > 1 ? worksIn(context.slice.worksByMedium) : undefined);
      return <StatTile icon="library" label={worksTitle(context)} value={context.slice.works.toLocaleString()} sub={detail} />;
    },
  },
  finished: {
    title: "Finished",
    description: "Works finished, each medium in its own unit",
    render: ({ slice, scope, period }) => {
      if (slice.finished.length === 0) {
        return <StatTile icon="check" label="Finished" value="–" sub={scope === "all" ? "nothing here finishes" : statisticsPolicy(scope).unfinished} />;
      }
      // This year counts only known finish dates; all time counts everything marked finished.
      const when = period === "year" ? "this year" : "all time";
      // Only the media with something finished are named; "0 games finished" says nothing.
      const done = slice.finished.filter(({ count }) => count > 0);
      if (done.length === 0) return <StatTile icon="check" label="Finished" value="None yet" size={15} sub={when} />;
      if (done.length === 1) {
        const [{ medium, count }] = done as [typeof done[number]];
        const finished = statisticsPolicy(medium).finished!;
        return <StatTile icon="check" label="Finished" value={count.toLocaleString()} sub={`${count === 1 ? finished.one : finished.other} ${when}`} />;
      }
      return <StatTile icon="check" label="Finished" value={<FinishedUnits finished={done} />} size={15} sub={when} />;
    },
  },
  "active-days": {
    title: "Active days",
    description: "Days you kept a quote or wrote a reflection",
    render: ({ slice }) => <StatTile icon="calendar" label="Active days" value={slice.activeDays.toLocaleString()} sub={slice.spanDays > 0 ? `of ${countOf(slice.spanDays, "day")}` : undefined} />,
  },
  "longest-run": {
    title: "Longest run",
    description: "Most days in a row with something kept",
    render: ({ slice }) => <StatTile icon="streak" label="Longest run" value={`${slice.longestRun}d`} sub="days in a row" />,
  },
  "busiest-day": {
    title: "Busiest day",
    description: "The day you kept the most",
    render: ({ slice }) => slice.busiest
      ? <StatTile icon="statistics" label="Busiest day" value={slice.busiest.count.toLocaleString()} sub={formatDay(slice.busiest.day, { month: "short", day: "numeric", year: "numeric" })} />
      : null,
  },
  activity: {
    title: "Activity",
    description: "A calendar of quotes and reflections per day",
    render: (context) => {
      const { slice, scope, width } = context;
      if (slice.days.length === 0) return null;
      // On All media each day's hover card names the medium most of it came from.
      const days = slice.days.map(({ day, count, medium }) => ({ day, value: count, ...(scope === "all" ? { detail: `mostly ${tabLabel(medium).toLowerCase()}` } : {}) }));
      return (
        <TabPanel context={context} title="Activity" actions={sub("quotes and reflections per day")}>
          {width === "full" ? (
            <div className={styles.activity}>
              <FillHeatmap title="Quotes and reflections per day over the last year" unit="quote or reflection" units="quotes and reflections" days={days} through={today()} weeks={53} />
              {/* The calendar's three headlines, read out beside it. */}
              <dl className={styles.readout}>
                <div><dt>active days</dt><dd>{slice.activeDays.toLocaleString()}</dd></div>
                <div><dt>longest run</dt><dd>{`${slice.longestRun}d`}</dd></div>
                {slice.busiest && <div><dt>busiest day</dt><dd>{formatDay(slice.busiest.day, { month: "short", day: "numeric" })}</dd></div>}
              </dl>
            </div>
          ) : <FillHeatmap title="Quotes and reflections per day" unit="quote or reflection" units="quotes and reflections" days={days} cell={18} />}
        </TabPanel>
      );
    },
  },
  months: {
    title: "Where it came from",
    description: "Quotes and reflections each month this year, or each year, by medium",
    charts: ["columns", "area"],
    render: (context) => {
      const { busiest, body } = whereItCameFrom(context, context.chart);
      const by = context.period === "year" ? "month" : "year";
      return (
        <TabPanel context={context} title={context.scope === "all" ? "Where it came from" : `Writing by ${by}`} actions={busiest ? sub(`${busiest} was busiest`) : undefined}>
          {body}
        </TabPanel>
      );
    },
  },
  "top-works": {
    title: "Most quoted works",
    description: "The works you kept the most from",
    render: (context) => {
      // On All media each work keeps its medium's colour, so the key shows the solid-and-tint pair in a neutral ink.
      const key = context.scope === "all" ? "var(--ui-dim)" : "var(--ui-chart)";
      return (
        <TabPanel context={context} title={context.scope === "all" ? "Most quoted works" : `Most quoted ${tabLabel(context.scope).toLowerCase()}`} actions={<span className="ui-sub"><Dot color={key} /> quotes · <Dot color={reflectionColor(key)} /> reflections</span>}>
          {context.slice.topWorks.length === 0 ? <p className="ui-sub">Nothing kept yet.</p> : <TopWorks context={context} tall={context.tall} />}
        </TabPanel>
      );
    },
  },
  voices: {
    title: "Voices you quote",
    description: "The authors, directors, artists and studios behind your quotes",
    render: (context) => context.slice.voices.length === 0 ? null : (
      <TabPanel context={context} title="Voices you quote" actions={sub("by quotes")}>
        <Voices context={context} tall={context.tall} />
      </TabPanel>
    ),
  },
  progress: {
    title: "Series, shows and albums",
    description: "Books finished in each series, episodes watched in each show, and songs quoted in each album",
    natural: true,
    render: (context) => {
      const title = progressTitle(context);
      const gap = progressGap(context);
      if (!title || (context.slice.progress.length === 0 && !gap)) return null;
      return (
        <TabPanel context={context} title={title}>
          {context.slice.progress.length > 0 && <ProgressList context={context} tall={context.tall} />}
          {gap && <p className={`ui-sub ${styles.note}`}>Shows&apos; episodes and albums&apos; songs are counted in the desktop app.</p>}
        </TabPanel>
      );
    },
  },
  threads: {
    title: "Across media",
    description: "Threads whose quotes come from more than one medium",
    natural: true,
    render: (context) => context.slice.threads.length === 0 ? null : (
      <TabPanel context={context} title="Across media" actions={sub("threads")}>
        <ThreadList context={context} tall={context.tall} />
      </TabPanel>
    ),
  },
  "finished-years": {
    title: "Finished each year",
    description: "Works finished by the year you finished them, each medium in its own unit",
    render: (context) => {
      const title = finishedTitle(context);
      if (!title) return null;
      const finishDates = context.slice.coverage.find(({ key }) => key === "finish-dates");
      const undated = finishDates ? finishDates.of - finishDates.have : 0;
      const dated = context.slice.finishedByYear.some(({ counts }) => counts.some(({ count }) => count > 0));
      return (
        <TabPanel context={context} title={title} actions={sub(context.scope === "all" ? "each medium in its own unit" : "by finish date")}>
          {dated ? <FinishedYears context={context} /> : <p className="ui-sub">Nothing finished has a finish date yet.</p>}
          {undated > 0 && <p className={`ui-sub ${styles.note}`}>{countOf(undated, finishedNoun(context.scope))} {undated === 1 ? "has" : "have"} no finish date. Add one from its page.</p>}
        </TabPanel>
      );
    },
  },
  daily: {
    title: "Today's quote",
    description: "One quote picked for you each day",
    natural: true,
    render: (context) => {
      if (context.media.scopes.all?.all.quotes === 0) return null;
      // A tab with everything the library holds keeps the library's own daily pick; a medium's tab picks from its own quotes.
      if (context.scope === "all" || scopedMedia(context).length === context.media.media.length) return <DailyHighlight />;
      const quote = context.media.scopes[context.scope]?.all.today;
      if (!quote) return null;
      return (
        <TabPanel context={context} title="Today's quote" actions={sub(tabLabel(context.scope))}>
          <blockquote className={styles.today}>{quote.text}</blockquote>
          <span className="ui-sub"><a href={href.page({ id: quote.bookId, medium: quote.medium }, { highlightId: quote.highlightId })}>{quote.title}</a> · {formatDay(quote.day, { month: "short", day: "numeric", year: "numeric" })}</span>
        </TabPanel>
      );
    },
  },
  coverage: {
    title: "What these numbers use",
    description: "How much of your library has the dates and details each chart counts",
    render: (context) => (
      <Panel title="What these numbers use" actions={sub("only dates you or your files gave")} padded>
        <CoverageList context={context} />
      </Panel>
    ),
  },
  weekdays: {
    title: "By weekday",
    description: "Which days of the week you read most",
    counts: BOOKS,
    render: ({ statistics }) => {
      const weekdays = weekdayBars(statistics.days);
      const leading = weekdays.findIndex(({ highlight }) => highlight);
      return (
        <Panel title="By weekday" actions={leading >= 0 ? sub(`${WEEKDAY_NAMES[leading]} lead`) : undefined} padded>
          <Bars title="Passages by weekday" bars={weekdays} height={130} unit="passage" share />
        </Panel>
      );
    },
  },
  lengths: {
    title: "Passage length",
    description: "How long the passages you keep are",
    counts: BOOKS,
    render: ({ statistics }) => {
      const max = Math.max(...statistics.lengths);
      return (
        <Panel title="Passage length" actions={sub(`average ${statistics.averageLength.toLocaleString()} characters`)} padded>
          <Bars title="Passages by length in characters" height={90} unit="passage" share bars={statistics.lengths.map((value, index) => ({ label: LENGTHS[index]!, detail: `${LENGTH_NAMES[index]!} characters`, value, highlight: value === max && value > 0 }))} />
        </Panel>
      );
    },
  },
  "on-this-day": {
    title: "On this day",
    description: "Passages you highlighted on this date in earlier years",
    natural: true,
    counts: BOOKS,
    render: ({ statistics, tall }) => {
      if (statistics.coverage.highlightsDated === 0) return null;
      const date = formatDay(today(), { month: "long", day: "numeric" });
      return (
        <Panel title="On this day" actions={sub(date)} padded>
          {statistics.onThisDay.length === 0
            ? <p className="ui-sub">Nothing you highlighted on {date} in earlier years. Another day may bring something back.</p>
            : <Passages passages={statistics.onThisDay.slice(0, tall ? 6 : 3)} label={({ day }) => `${day.slice(0, 4)}, ${ago(day)}`} />}
        </Panel>
      );
    },
  },
  "reading-now": {
    title: "Currently reading",
    description: "The books you are reading and their latest passage",
    natural: true,
    counts: BOOKS,
    render: ({ statistics, tall, width }) => {
      const reading = statistics.inProgress.filter(({ status }) => status === "reading");
      if (reading.length === 0) return null;
      const shown = reading.slice(0, tall ? 8 : 4);
      return (
        <Panel title="Currently reading" actions={sub(countOf(reading.length, "book"))} padded>
          <Progress books={shown} quote={tall || width === "full" || width === "two-thirds"} />
        </Panel>
      );
    },
  },
  hours: {
    title: "Time of day",
    description: "The hours you highlight in",
    counts: BOOKS,
    render: ({ statistics }) => {
      const total = statistics.hours.reduce((sum, value) => sum + value, 0);
      if (total === 0) return null;
      const max = Math.max(...statistics.hours);
      const peak = statistics.hours.indexOf(max);
      const bars = statistics.hours.map((value, hour) => ({ label: hour % 6 === 0 ? String(hour) : "", detail: hourName(hour), value, highlight: value === max }));
      return (
        <Panel title="Time of day" actions={sub(`mostly ${timeOfDay(peak)}`)} padded>
          <Bars title="Passages by the hour you highlighted them" bars={bars} height={110} gap={2} showValues={false} unit="passage" share />
          {total < statistics.totals.highlights && (
            <p className={`ui-sub ${styles.note}`}>{total.toLocaleString()} of {countOf(statistics.totals.highlights, "passage")} have a highlight time.</p>
          )}
        </Panel>
      );
    },
  },
  recent: {
    title: "Recently kept",
    description: "The last passages you highlighted",
    natural: true,
    counts: BOOKS,
    render: ({ statistics, tall }) => statistics.recent.length === 0 ? null : (
      <Panel title="Recently kept" actions={<a className="ui-sub" href={href.highlights()}>All highlights</a>} padded>
        <Passages passages={statistics.recent.slice(0, tall ? 8 : 4)} label={({ day }) => ago(day)} />
      </Panel>
    ),
  },
  "pick-up": {
    title: "Pick back up",
    description: "Paused books, and books you have not highlighted in a month",
    natural: true,
    counts: BOOKS,
    render: ({ statistics, tall }) => {
      if (statistics.inProgress.length === 0) return null;
      const waiting = statistics.inProgress
        .filter((book) => book.status === "paused" || !book.lastDay || daysSince(book.lastDay) >= QUIET_DAYS)
        .sort((a, b) => (a.lastDay ?? "").localeCompare(b.lastDay ?? "") || a.title.localeCompare(b.title));
      return (
        <Panel title="Pick back up" actions={waiting.length > 0 ? sub(countOf(waiting.length, "book")) : undefined} padded>
          {waiting.length === 0
            ? <p className="ui-sub">Nothing waiting: every book you are reading has a passage from the last month.</p>
            : <Progress books={waiting.slice(0, tall ? 8 : 4)} quote={false} />}
        </Panel>
      );
    },
  },
};
