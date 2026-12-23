import type { ReactNode } from "react";
import { isCustomWidgetSlot, type DashboardChart, type DashboardItemId, type DashboardWidgetId, type DashboardWidth, type LibraryStatistics, type StatisticsInProgress, type StatisticsMedium, type StatisticsPeriod, type StatisticsQuote, type StatisticsScope } from "@leaflogue/contracts";
import { statisticsMediumOf, statisticsPolicy, statusLabelFor } from "@leaflogue/domain";
import { Bars, Dot, FillHeatmap, Panel, Ranked, StatTile } from "@leaflogue/ui";
import { href } from "../../router";
import { DailyHighlight } from "../DailyHighlight";
import { countOf } from "../shared";
import { formatDay, parseDay } from "../local-days";
import { sub, hourName } from "./helpers";
import { showsOn, type CustomWidgets } from "./layout";
import { mediumColor, scopeChart, statisticsTabs, tabLabel, worksIn } from "./media";
import { Characters, CoverageList, Decades, finishedNoun, finishedTitle, FinishedUnits, FinishedYears, Formats, People, progressGap, ProgressList, progressTitle, reflectionColor, scopedMedia, Standing, ThreadList, TopWorks, Voices, whereItCameFrom, type ScopeContext } from "./media-panels";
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
  /**
   * The media it counts, when not every medium: platforms belong to games, so
   * they show on the Games tab and on All media, but not under Films.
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

/** The parts of a day, by the hour each ends before. */
const DAY_PARTS: readonly (readonly [until: number, name: string])[] = [[5, "late at night"], [12, "in the morning"], [17, "in the afternoon"], [21, "in the evening"], [24, "at night"]];

/** The part of the day with the most quotes: all its hours together, so one busy hour does not outweigh a whole evening. */
function busiestPart(hours: readonly number[]): string {
  const parts = DAY_PARTS.map(([until, name], index) => ({ name, count: hours.slice(DAY_PARTS[index - 1]?.[0] ?? 0, until).reduce((sum, value) => sum + value, 0) }));
  return parts.reduce((best, part) => (part.count > best.count ? part : best)).name;
}

/** "42h", "3h 20m" under ten hours, "45m" under one. */
function runningTime(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  return hours >= 10 || minutes % 60 === 0 ? `${Math.round(minutes / 60).toLocaleString()}h` : `${hours}h ${minutes % 60}m`;
}

/** Where a quote is kept: its place on its work's page. */
const quoteHref = (quote: StatisticsQuote) => href.page({ id: quote.bookId, medium: quote.medium }, { highlightId: quote.highlightId });

/** A short list of quotes, each opening its place on its work's page. */
function Quotes({ quotes, label }: { readonly quotes: readonly StatisticsQuote[]; readonly label: (quote: StatisticsQuote) => string }) {
  return (
    <ul className={styles.passages}>
      {quotes.map((quote) => (
        <li key={quote.highlightId}>
          <blockquote>{quote.text}</blockquote>
          <span className="ui-sub"><a href={quoteHref(quote)}>{quote.title}</a> · {label(quote)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Works under way or set aside, with when each last had a quote. */
function InProgress({ works, quote, context }: { readonly works: readonly StatisticsInProgress[]; readonly quote: boolean; readonly context: ScopeContext }) {
  // Without links, a show's quotes may sit on episodes that can't be matched to it, so it is not said to have none.
  const unsure = ({ medium }: StatisticsInProgress) => context.media.gaps.includes("work-links") && (medium === "show" || medium === "album");
  return (
    <ul className={styles.progress}>
      {works.map((work) => (
        <li key={work.workId}>
          <div>
            <a href={work.latest?.bookId === work.workId ? quoteHref(work.latest) : href.page({ id: work.workId, medium: work.medium })}>{work.title}</a>
          </div>
          <span className="ui-sub">
            {[
              work.creators.join(", "),
              work.status === "paused" ? statusLabelFor(work.medium, "paused")?.toLowerCase() : "",
              work.lastDay ? `last quote ${ago(work.lastDay)}` : unsure(work) ? "" : "no quotes yet",
              work.quotes > 0 ? countOf(work.quotes, "quote") : "",
            ].filter(Boolean).join(" · ")}
          </span>
          {quote && work.latest && <blockquote>{work.latest.text}</blockquote>}
        </li>
      ))}
    </ul>
  );
}

const IN_PROGRESS_TITLES: Readonly<Record<StatisticsScope, string>> = {
  all: "In progress", book: "Currently reading", film: "Watching now", show: "Watching now", music: "Listening now", game: "Playing now",
};

/** "book", "show", or "work" where a tab mixes kinds. */
const workNoun = (scope: StatisticsScope) => scope === "all" || scope === "music" ? "work" : tabLabel(scope).toLowerCase().replace(/s$/u, "");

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
      const { summary, body } = whereItCameFrom(context, context.chart);
      const by = context.period === "year" ? "month" : "year";
      return (
        <TabPanel context={context} title={context.scope === "all" ? "Where it came from" : `Writing by ${by}`} actions={summary ? sub(summary) : undefined}>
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
    render: (context) => {
      const title = progressTitle(context);
      const gap = progressGap(context);
      if (!title || (context.slice.progress.length === 0 && !gap)) return null;
      return (
        <TabPanel context={context} title={title} actions={sub("quotes and reflections")}>
          {context.slice.progress.length > 0 && <ProgressList context={context} tall={context.tall} />}
          {gap && <p className={`ui-sub ${styles.note}`}>Shows&apos; episodes and albums&apos; songs are counted in the desktop app.</p>}
        </TabPanel>
      );
    },
  },
  threads: {
    title: "Across media",
    description: "Threads whose quotes come from more than one medium",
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
    description: "Which days of the week you keep the most quotes",
    render: (context) => {
      const { weekdays } = context.slice;
      if (context.slice.quotes === 0) return null;
      const max = Math.max(...weekdays);
      return (
        <TabPanel context={context} title="By weekday" actions={sub(`${WEEKDAY_NAMES[weekdays.indexOf(max)]!} lead`)}>
          <Bars title="Quotes by weekday" height={130} unit="quote" share bars={weekdays.map((value, index) => ({ label: WEEKDAYS[index]!, detail: WEEKDAY_NAMES[index]!, value, highlight: value === max }))} />
        </TabPanel>
      );
    },
  },
  lengths: {
    title: "Quote length",
    description: "How long the quotes you keep are",
    render: (context) => {
      const { lengths, averageLength, quotes } = context.slice;
      if (quotes === 0) return null;
      const max = Math.max(...lengths);
      return (
        <TabPanel context={context} title="Quote length" actions={sub(`average ${averageLength.toLocaleString()} characters`)}>
          <Bars title="Quotes by length in characters" height={90} unit="quote" share bars={lengths.map((value, index) => ({ label: LENGTHS[index]!, detail: `${LENGTH_NAMES[index]!} characters`, value, highlight: value === max }))} />
        </TabPanel>
      );
    },
  },
  "on-this-day": {
    title: "On this day",
    description: "Quotes you kept on this date in earlier years",
    render: (context) => {
      const { onThisDay, recent } = context.slice;
      if (recent.length === 0) return null;
      const date = formatDay(today(), { month: "long", day: "numeric" });
      return (
        <TabPanel context={context} title="On this day" actions={sub(date)}>
          {onThisDay.length === 0
            ? <p className="ui-sub">Nothing you kept on {date} in earlier years. Another day may bring something back.</p>
            : <Quotes quotes={onThisDay.slice(0, context.tall ? 6 : 3)} label={({ day }) => `${day.slice(0, 4)}, ${ago(day)}`} />}
        </TabPanel>
      );
    },
  },
  "reading-now": {
    title: "In progress",
    description: "What you are reading, watching, playing or listening to, with the latest quote",
    render: (context) => {
      const { tall, width, scope, slice: { underWay } } = context;
      if (underWay.count === 0) return null;
      return (
        <TabPanel context={context} title={IN_PROGRESS_TITLES[scope]} actions={sub(countOf(underWay.count, workNoun(scope)))}>
          <InProgress works={underWay.works.slice(0, tall ? 8 : 4)} quote={tall || width === "full" || width === "two-thirds"} context={context} />
        </TabPanel>
      );
    },
  },
  hours: {
    title: "Time of day",
    description: "The hours you keep quotes in",
    render: (context) => {
      const { hours, quotes } = context.slice;
      const total = hours.reduce((sum, value) => sum + value, 0);
      if (total === 0) return null;
      const max = Math.max(...hours);
      const bars = hours.map((value, hour) => ({ label: hour % 6 === 0 ? String(hour) : "", detail: hourName(hour), value, highlight: value === max }));
      return (
        <TabPanel context={context} title="Time of day" actions={sub(`mostly ${busiestPart(hours)}`)}>
          <Bars title="Quotes by the hour you kept them" bars={bars} height={110} gap={2} showValues={false} unit="quote" share />
          {total < quotes && (
            <p className={`ui-sub ${styles.note}`}>{total.toLocaleString()} of {countOf(quotes, "quote")} {total === 1 ? "has" : "have"} a time.</p>
          )}
        </TabPanel>
      );
    },
  },
  recent: {
    title: "Recently kept",
    description: "The last quotes you kept",
    render: (context) => context.slice.recent.length === 0 ? null : (
      <TabPanel context={context} title="Recently kept" actions={<a className="ui-sub" href={href.highlights()}>All highlights</a>}>
        <Quotes quotes={context.slice.recent.slice(0, context.tall ? 8 : 4)} label={({ day }) => ago(day)} />
      </TabPanel>
    ),
  },
  "pick-up": {
    title: "Pick back up",
    description: "What you set aside, or have not kept a quote from in a month",
    render: (context) => {
      const { underWay, waiting } = context.slice;
      if (underWay.count === 0 && waiting.count === 0) return null;
      return (
        <TabPanel context={context} title="Pick back up" actions={waiting.count > 0 ? sub(countOf(waiting.count, workNoun(context.scope))) : undefined}>
          {waiting.count === 0
            ? <p className="ui-sub">Nothing waiting: everything in progress has a quote from the last month.</p>
            : <InProgress works={waiting.works.slice(0, context.tall ? 8 : 4)} quote={false} context={context} />}
        </TabPanel>
      );
    },
  },
  standing: {
    title: "Where things stand",
    description: "How much is waiting, under way, on hold and finished, in each medium's own words",
    render: (context) => context.slice.standing.length === 0 ? null : (
      <TabPanel context={context} title="Where things stand" actions={sub("right now")}>
        <Standing context={context} />
      </TabPanel>
    ),
  },
  "screen-time": {
    title: "Time watched",
    description: "The running time of the films and episodes you watched",
    counts: ["film", "show"],
    render: ({ slice: { watched }, period }) => watched.seconds === 0 ? null : (
      <StatTile icon="film" label="Time watched" value={runningTime(watched.seconds)}
        sub={watched.timed < watched.of ? `from ${watched.timed.toLocaleString()} of ${watched.of.toLocaleString()} watched` : period === "year" ? "this year" : "all time"} />
    ),
  },
  decades: {
    title: "By decade",
    description: "When the films, shows, albums and games in your library came out",
    counts: ["film", "show", "music", "game"],
    render: (context) => context.slice.decades.length === 0 ? null : (
      <TabPanel context={context} title="By decade" actions={sub("by release year")}>
        <Decades context={context} />
      </TabPanel>
    ),
  },
  characters: {
    title: "Characters you quote",
    description: "Who says the quotes you kept from films, shows and games",
    counts: ["film", "show", "game"],
    render: (context) => context.slice.characters.length === 0 ? null : (
      <TabPanel context={context} title="Characters you quote" actions={sub("by quotes")}>
        <Characters context={context} tall={context.tall} />
      </TabPanel>
    ),
  },
  cast: {
    title: "Familiar faces",
    description: "Cast and voice cast in two or more of your films, shows and games",
    counts: ["film", "show", "game"],
    render: (context) => context.slice.cast.length === 0 ? null : (
      <TabPanel context={context} title="Familiar faces" actions={sub("by works")}>
        <People people={context.slice.cast} context={context} tall={context.tall} />
      </TabPanel>
    ),
  },
  crew: {
    title: "Behind the scenes",
    description: "Composers, producers, publishers and others credited on two or more of your works",
    counts: ["film", "show", "music", "game"],
    render: (context) => context.slice.crew.length === 0 ? null : (
      <TabPanel context={context} title="Behind the scenes" actions={sub("by works")}>
        <People people={context.slice.crew} context={context} tall={context.tall} />
      </TabPanel>
    ),
  },
  anime: {
    title: "Anime and other shows",
    description: "Your anime beside your other shows: episodes watched and quotes kept",
    counts: ["show"],
    render: (context) => context.slice.formats.length === 0 ? null : (
      <TabPanel context={context} title="Anime and other shows">
        <Formats context={context} />
      </TabPanel>
    ),
  },
  platforms: {
    title: "Platforms",
    description: "What you play your games on",
    counts: ["game"],
    render: (context) => context.slice.platforms.length === 0 ? null : (
      <TabPanel context={context} title="Platforms" actions={sub("by games")}>
        <Ranked entries={context.slice.platforms.slice(0, context.tall ? 10 : 5).map(({ name, works }) => ({ key: name, label: name, value: works, color: mediumColor("game") }))} />
      </TabPanel>
    ),
  },
};

/** Any widget's title, built in or the reader's own. */
export function widgetTitle(widget: DashboardItemId, custom: CustomWidgets): string {
  return isCustomWidgetSlot(widget) ? custom.get(widget)?.title ?? "Widget" : WIDGETS[widget].title;
}

/** The tabs a built-in widget has something to show on in one period, in tab order. */
export function tabsShowing(widget: DashboardWidgetId, statistics: LibraryStatistics, period: StatisticsPeriod): StatisticsScope[] {
  const { media, scopes } = statistics.media;
  const { counts, render } = WIDGETS[widget];
  return statisticsTabs(media).filter((scope) => {
    const slice = scopes[scope]?.[period];
    return slice && showsOn(counts, scope, media)
      && render({ statistics, media: statistics.media, scope, period, slice, width: "third", tall: false, chart: "columns" }) !== null;
  });
}
