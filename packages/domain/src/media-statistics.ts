import {
  STATISTICS_MEDIA,
  WORK_MEDIA,
  type BookId,
  type HighlightId,
  type LibraryExportDocument,
  type MediaStatistics,
  type MediumCount,
  type ReadingStatus,
  type ReadingStatusEvent,
  type ScopeStatistics,
  type StatisticsCharacter,
  type StatisticsCoverage,
  type StatisticsGap,
  type StatisticsInProgress,
  type StatisticsMedium,
  type StatisticsPeriod,
  type StatisticsPerson,
  type StatisticsProgress,
  type StatisticsQuote,
  type StatisticsScope,
  type StatisticsThread,
  type StatisticsVoice,
  type StatisticsWork,
  type WorkCredit,
  type WorkMedium,
  type WorkStatisticsPolicy,
} from "@leaflogue/contracts";
import { knownFinishedYear } from "./widgets";
import { getWorkAdapter, listWorkAdapters } from "./works";
import { dayKey, excerpt } from "./text";

/*
 * Statistics for every medium, worked out from the same snapshot the exports
 * use, so nothing new is stored or tracked. Each tab (all media, or one) and
 * period (this year, or all time) is a slice of one flattened list of works
 * and their writing.
 */

/** Ranked lists keep this many; the panels show fewer unless made tall. */
const TOP = 10;
const PROGRESS = 8;
const THREADS = 6;
/** Quotes listed by "on this day" and "recently kept". */
const QUOTES = 8;
/** How long a work has gone without a quote before it waits to be picked back up. */
const QUIET_DAYS = 30;
/** The activity calendar shows at most 53 weeks. */
const CALENDAR_DAYS = 53 * 7;
const DAY = 86_400_000;

// --- Media and their policies ------------------------------------------

/** Each Statistics tab's policy, in tab order, from the adapters that define one. */
export function listStatisticsPolicies(): readonly WorkStatisticsPolicy[] {
  const policies = listWorkAdapters().flatMap((adapter) => (adapter.statistics ? [adapter.statistics] : []));
  return STATISTICS_MEDIA.map((medium) => policies.find((policy) => policy.medium === medium)!);
}

export function statisticsPolicy(medium: StatisticsMedium): WorkStatisticsPolicy {
  return listStatisticsPolicies().find((policy) => policy.medium === medium)!;
}

/**
 * The tab a work counts under. Works inside another take their parent's tab
 * (an episode counts under shows, a song under music), read from the adapter
 * that contains them, so a new medium needs only its adapter.
 */
export function statisticsMediumOf(medium: WorkMedium): StatisticsMedium {
  const own = getWorkAdapter(medium).statistics;
  if (own) return own.medium;
  const parent = listWorkAdapters().find((adapter) => adapter.childMedium === medium);
  if (!parent?.statistics) throw new Error(`No statistics tab counts ${medium}`);
  return parent.statistics.medium;
}

/** The media a tab covers: one, or every medium the library has. */
export function scopeMedia(scope: StatisticsScope, present: readonly StatisticsMedium[]): readonly StatisticsMedium[] {
  return scope === "all" ? present : [scope];
}

/**
 * FNV-1a: a small, stable spread of a seed over `count` choices, so a day
 * and tab give the same quote all day on every device.
 */
export function dailyIndex(seed: string, count: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) hash = Math.imul(hash ^ seed.charCodeAt(index), 0x01000193) >>> 0;
  return count > 0 ? hash % count : 0;
}

/**
 * Today's quote among some works, as one work and the quote's place in it
 * (oldest first), so a host reads one work's quotes instead of scanning them
 * all. Works go in id order, so every host lands on the same quote.
 */
export function dailyWorkPick(seed: string, works: readonly { readonly id: string; readonly highlightCount: number }[]): { readonly workId: string; readonly offset: number } | undefined {
  const quoted = works.filter(({ highlightCount }) => highlightCount > 0).sort((first, second) => first.id.localeCompare(second.id));
  let offset = dailyIndex(seed, quoted.reduce((sum, { highlightCount }) => sum + highlightCount, 0));
  for (const work of quoted) {
    if (offset < work.highlightCount) return { workId: work.id, offset };
    offset -= work.highlightCount;
  }
  return undefined;
}

// --- Flattening the library --------------------------------------------

interface Entry {
  readonly kind: "quote" | "reflection";
  readonly id: string;
  readonly at: number;
  readonly day: string;
  readonly year: number;
  /** 0 for Monday, and the local hour, read once here rather than for every tab. */
  readonly weekday: number;
  readonly hour: number;
  /** Quotes only: whether a reflection is attached. */
  readonly reflected?: boolean;
  /** Quotes only: the device recorded when it was highlighted. */
  readonly deviceDated?: boolean;
  readonly text?: string;
  /** Quotes only: the character or speaker named on it. */
  readonly speaker?: string;
}

interface Row {
  readonly id: BookId;
  readonly medium: WorkMedium;
  readonly tab: StatisticsMedium;
  readonly title: string;
  readonly creators: readonly string[];
  readonly credits: readonly WorkCredit[];
  readonly coverUrl?: string;
  /** Only works whose medium has statuses; songs have none. */
  readonly status?: ReadingStatus;
  readonly finishedYear?: number;
  readonly archived: boolean;
  readonly series?: string;
  readonly releaseYear?: number;
  /** Films, episodes and songs: the running time. */
  readonly seconds?: number;
  /** Games: the platforms it is kept on. */
  readonly platforms: readonly string[];
  /** Shows marked as anime. */
  readonly anime: boolean;
  readonly entries: readonly Entry[];
}

function entry(kind: Entry["kind"], id: string, at: number, extra: Partial<Entry> = {}): Entry {
  const when = new Date(at);
  return { kind, id, at, day: dayKey(when), year: when.getFullYear(), weekday: (when.getDay() + 6) % 7, hour: when.getHours(), ...extra };
}

/**
 * A work's quotes and reflections, each on the day it was kept: a quote when
 * highlighted if its device said so, else when saved; an imported reflection
 * with its quote, since its own time is when the file was read.
 */
function writing(highlights: LibraryExportDocument["books"][number]["highlights"], standaloneNotes: LibraryExportDocument["books"][number]["standaloneNotes"]): Entry[] {
  const entries: Entry[] = [];
  for (const highlight of highlights) {
    const at = highlight.sourceCreatedAt ?? highlight.createdAt;
    const { location } = highlight;
    const speaker = (location?.kind === "time" ? location.speaker : location?.kind === "scene" ? location.character : undefined)?.trim();
    entries.push(entry("quote", highlight.id, at, { reflected: highlight.notes.length > 0, deviceDated: highlight.sourceCreatedAt !== undefined, text: highlight.text, ...(speaker ? { speaker } : {}) }));
    for (const note of highlight.notes) entries.push(entry("reflection", note.id, note.origin === "import" ? at : note.createdAt));
  }
  for (const note of standaloneNotes) entries.push(entry("reflection", note.id, note.createdAt));
  return entries;
}

function eventsByWork(events: readonly ReadingStatusEvent[]): ReadonlyMap<BookId, ReadingStatusEvent[]> {
  const byWork = new Map<BookId, ReadingStatusEvent[]>();
  for (const event of events) {
    const list = byWork.get(event.bookId) ?? [];
    list.push(event);
    byWork.set(event.bookId, list);
  }
  return byWork;
}

/** Every book and work as one list, archived ones too: their writing is part of the reader's history. */
function rows(document: LibraryExportDocument): Row[] {
  const events = eventsByWork(document.readingStatusEvents);
  const finishedYear = (id: BookId, status: ReadingStatus | undefined, completedOn: string | undefined) =>
    status === "finished" ? knownFinishedYear(events.get(id) ?? [], id, completedOn) : undefined;
  const books = document.books.map(({ book, highlights, standaloneNotes }): Row => {
    const year = finishedYear(book.id, book.status, book.completedOn);
    return {
      id: book.id, medium: "book", tab: "book", title: book.title, creators: book.authors, credits: [],
      ...(book.coverUrl ? { coverUrl: book.coverUrl } : {}),
      status: book.status, ...(year !== undefined ? { finishedYear: year } : {}), archived: book.archived,
      ...(book.series?.trim() ? { series: book.series.trim() } : {}),
      platforms: [], anime: false,
      entries: writing(highlights, standaloneNotes),
    };
  });
  const works = document.works.map(({ work, highlights, standaloneNotes }): Row => {
    const status = "status" in work ? work.status : undefined;
    const year = finishedYear(work.id, status, "completedOn" in work ? work.completedOn : undefined);
    const details = work.details as { readonly credits?: readonly WorkCredit[]; readonly durationSeconds?: number; readonly platforms?: readonly string[]; readonly format?: string };
    return {
      id: work.id, medium: work.medium, tab: statisticsMediumOf(work.medium), title: work.title, creators: work.authors, credits: details.credits ?? [],
      ...(work.coverUrl ? { coverUrl: work.coverUrl } : {}),
      ...(status ? { status } : {}), ...(year !== undefined ? { finishedYear: year } : {}), archived: work.archived,
      ...(work.releaseYear !== undefined ? { releaseYear: work.releaseYear } : {}), ...(details.durationSeconds ? { seconds: details.durationSeconds } : {}),
      platforms: details.platforms ?? [], anime: details.format === "anime",
      entries: writing(highlights, standaloneNotes),
    };
  });
  return [...books, ...works];
}

/**
 * The medium whose finishes a tab counts: its policy's `finishedUnit` (a
 * show's episodes), else the medium that owns the tab. Undefined where
 * nothing finishes, such as music.
 */
export function finishedMediumOf(tab: StatisticsMedium): WorkMedium | undefined {
  const policy = statisticsPolicy(tab);
  if (!policy.finished) return undefined;
  return policy.finishedUnit ?? listWorkAdapters().find((adapter) => adapter.statistics?.medium === tab)!.medium;
}

/** Whether a work's finish counts: it is of the unit its tab counts, so a show counts its episodes, not itself. */
function finishes(row: Row): boolean {
  if (!finishingUnits.has(row.tab)) finishingUnits.set(row.tab, finishedMediumOf(row.tab));
  return finishingUnits.get(row.tab) === row.medium;
}
/** Each tab's finishing medium, looked up once: the adapters never change, and every work asks on every tab. */
const finishingUnits = new Map<StatisticsMedium, WorkMedium | undefined>();

// --- One tab in one period ----------------------------------------------

interface Context {
  readonly now: Date;
  readonly today: string;
  readonly year: number;
  readonly present: readonly StatisticsMedium[];
  readonly gaps: readonly StatisticsGap[];
  /** Each show or album's live children, by parent. */
  readonly children: ReadonlyMap<BookId, readonly Row[]>;
  /** The show or album each episode or song sits in, by child. */
  readonly parents: ReadonlyMap<BookId, Row>;
  readonly threads: LibraryExportDocument["threads"];
  /** Each thread's works, from its quotes and reflections. */
  readonly threadWorks: ReadonlyMap<string, ReadonlySet<BookId>>;
  readonly byId: ReadonlyMap<BookId, Row>;
}

/** A tally as one count per medium, in tab order, zeros kept so stacked charts line up. */
function counts(media: readonly StatisticsMedium[], tally: ReadonlyMap<StatisticsMedium, number>): MediumCount[] {
  return media.map((medium) => ({ medium, count: tally.get(medium) ?? 0 }));
}

/** Count one more (or `by` more) under `key`. */
function add<K>(map: Map<K, number>, key: K, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

/** Calendar days from `first` to `last`, both included. */
function daysBetween(first: string, last: string): number {
  const parse = (day: string) => { const [y, m, d] = day.split("-").map(Number); return new Date(y!, m! - 1, d!).getTime(); };
  return Math.round((parse(last) - parse(first)) / DAY) + 1;
}

/** The longest stretch of consecutive days in a sorted list of days. */
function longestRun(days: readonly string[]): number {
  let longest = 0;
  let run = 0;
  for (let index = 0; index < days.length; index += 1) {
    run = index > 0 && daysBetween(days[index - 1]!, days[index]!) === 2 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** The medium most of a day's writing came from; ties go to the earlier tab. */
function mostly(tally: ReadonlyMap<StatisticsMedium, number>): StatisticsMedium {
  let best: StatisticsMedium = "book";
  let most = -1;
  for (const medium of STATISTICS_MEDIA) {
    const value = tally.get(medium) ?? 0;
    if (value > most) { best = medium; most = value; }
  }
  return best;
}

/**
 * Active days, the longest run and the busiest day in the period, and the
 * calendar's days with the medium most of each came from. Days after today
 * (a device clock running ahead) are left out rather than counted early.
 */
function activity(written: readonly { row: Row; entry: Entry }[], context: Context, period: StatisticsPeriod) {
  const perDay = new Map<string, Map<StatisticsMedium, number>>();
  for (const { row, entry: item } of written) {
    if (item.day > context.today) continue;
    const tally = perDay.get(item.day) ?? new Map<StatisticsMedium, number>();
    add(tally, row.tab);
    perDay.set(item.day, tally);
  }
  const sorted = [...perDay.keys()].sort();
  const total = (day: string) => [...perDay.get(day)!.values()].reduce((sum, value) => sum + value, 0);
  const firstDay = period === "year" ? `${context.year}-01-01` : sorted[0];
  const since = dayKey(context.now.getTime() - (CALENDAR_DAYS - 1) * DAY);
  const busiest = sorted.reduce<{ day: string; count: number } | undefined>((best, day) => (!best || total(day) > best.count ? { day, count: total(day) } : best), undefined);
  return {
    activeDays: sorted.length,
    spanDays: firstDay ? daysBetween(firstDay, context.today) : 0,
    longestRun: longestRun(sorted),
    ...(busiest ? { busiest } : {}),
    days: sorted.filter((day) => day >= since).map((day) => ({ day, count: total(day), medium: mostly(perDay.get(day)!) })),
  };
}

/** Writing per month of this year, or per year for all time, by medium. */
function buckets(written: readonly { row: Row; entry: Entry }[], media: readonly StatisticsMedium[], context: Context, period: StatisticsPeriod): ScopeStatistics["buckets"] {
  const keyOf = (item: Entry) => (period === "year" ? item.day.slice(0, 7) : String(item.year));
  const tallies = new Map<string, Map<StatisticsMedium, number>>();
  for (const { row, entry: item } of written) {
    const tally = tallies.get(keyOf(item)) ?? new Map<StatisticsMedium, number>();
    add(tally, row.tab);
    tallies.set(keyOf(item), tally);
  }
  const keys = period === "year"
    ? Array.from({ length: context.now.getMonth() + 1 }, (_, month) => `${context.year}-${String(month + 1).padStart(2, "0")}`)
    : (() => {
      // A reduce, not Math.min(...years): a spread over every quote can overflow the stack.
      const first = written.reduce((earliest, { entry: item }) => item.year <= context.year ? Math.min(earliest, item.year) : earliest, context.year);
      return Array.from({ length: context.year - first + 1 }, (_, index) => String(first + index));
    })();
  return keys.map((key) => ({ key, counts: counts(media, tallies.get(key) ?? new Map()) }));
}

/** The works with the most writing in the period; ties go alphabetically. */
function topWorks(written: readonly { row: Row; entry: Entry }[]): StatisticsWork[] {
  const tally = new Map<BookId, { row: Row; quotes: number; reflections: number }>();
  for (const { row, entry: item } of written) {
    const current = tally.get(row.id) ?? { row, quotes: 0, reflections: 0 };
    if (item.kind === "quote") current.quotes += 1; else current.reflections += 1;
    tally.set(row.id, current);
  }
  return [...tally.values()]
    .sort((a, b) => (b.quotes + b.reflections) - (a.quotes + a.reflections) || a.row.title.localeCompare(b.row.title))
    .slice(0, TOP)
    .map(({ row, quotes, reflections }) => ({
      workId: row.id, medium: row.medium, title: row.title, creators: row.creators, ...(row.coverUrl ? { coverUrl: row.coverUrl } : {}), quotes, reflections,
    }));
}

/**
 * The people behind the works quoted: each work's creators, in the role its
 * medium gives them, and its credits in the roles the medium counts as
 * voices. A person is counted once per work, whatever roles they hold.
 */
function voices(written: readonly { row: Row; entry: Entry }[]): StatisticsVoice[] {
  const quotes = new Map<BookId, { row: Row; count: number }>();
  for (const { row, entry: item } of written) {
    if (item.kind !== "quote") continue;
    const current = quotes.get(row.id) ?? { row, count: 0 };
    current.count += 1;
    quotes.set(row.id, current);
  }
  const people = new Map<string, { name: string; roles: string[]; media: Map<StatisticsMedium, number>; quotes: number }>();
  for (const { row, count } of quotes.values()) {
    const adapter = getWorkAdapter(row.medium);
    const roles = new Map<string, { name: string; roles: string[] }>();
    const credit = (name: string, role: string) => {
      const key = name.trim().toLocaleLowerCase();
      if (!key) return;
      const current = roles.get(key) ?? { name: name.trim(), roles: [] };
      if (!current.roles.includes(role)) current.roles.push(role);
      roles.set(key, current);
    };
    for (const name of row.creators) credit(name, adapter.creatorLabel);
    for (const { name, role } of row.credits) if (adapter.voiceRoles.includes(role)) credit(name, role);
    for (const [key, { name, roles: held }] of roles) {
      const person = people.get(key) ?? { name, roles: [] as string[], media: new Map<StatisticsMedium, number>(), quotes: 0 };
      for (const role of held) if (!person.roles.includes(role)) person.roles.push(role);
      add(person.media, row.tab, count);
      person.quotes += count;
      people.set(key, person);
    }
  }
  return [...people.values()]
    .sort((a, b) => b.quotes - a.quotes || a.name.localeCompare(b.name))
    .slice(0, TOP)
    .map(({ name, roles, media, quotes: count }) => ({
      name, roles, quotes: count,
      media: [...media].sort(([a, x], [b, y]) => y - x || STATISTICS_MEDIA.indexOf(a) - STATISTICS_MEDIA.indexOf(b)).map(([medium]) => medium),
    }));
}

/**
 * How far through each book series, show and album the library goes: books
 * finished of the series' books on the shelf, episodes watched of a show's
 * listed episodes, and songs with quotes of an album's (a song is replayed,
 * so it is never finished).
 */
function progress(scoped: readonly Row[], periodWriting: ReadonlyMap<BookId, number>, context: Context): StatisticsProgress[] {
  const items: StatisticsProgress[] = [];
  const series = new Map<string, Row[]>();
  for (const row of scoped) {
    if (row.medium !== "book" || row.archived || !row.series) continue;
    const books = series.get(row.series) ?? [];
    books.push(row);
    series.set(row.series, books);
  }
  for (const [title, books] of series) {
    items.push({
      kind: "series", title, medium: "book",
      done: books.filter(({ status }) => status === "finished").length, of: books.length,
      writing: books.reduce((sum, { id }) => sum + (periodWriting.get(id) ?? 0), 0),
    });
  }
  if (!context.gaps.includes("work-links")) {
    for (const row of scoped) {
      const kind = row.medium === "show" ? "show" : row.medium === "album" ? "album" : undefined;
      const children = context.children.get(row.id) ?? [];
      if (!kind || row.archived || children.length === 0) continue;
      items.push({
        kind, title: row.title, workId: row.id, medium: row.tab,
        done: children.filter((child) => kind === "show" ? child.status === "finished" : child.entries.some(({ kind: entryKind }) => entryKind === "quote")).length,
        of: children.length,
        writing: [row, ...children].reduce((sum, { id }) => sum + (periodWriting.get(id) ?? 0), 0),
      });
    }
  }
  return items.sort((a, b) => b.writing - a.writing || a.title.localeCompare(b.title)).slice(0, PROGRESS);
}

/** Threads whose writing comes from more than one medium, those touching this tab's media. */
function threads(media: readonly StatisticsMedium[], context: Context): StatisticsThread[] {
  const found: StatisticsThread[] = [];
  for (const thread of context.threads) {
    const works = [...context.threadWorks.get(thread.id) ?? []].flatMap((id) => context.byId.get(id) ?? []);
    const touched = STATISTICS_MEDIA.filter((medium) => works.some(({ tab }) => tab === medium));
    if (touched.length < 2 || !touched.some((medium) => media.includes(medium))) continue;
    found.push({
      threadId: thread.id, name: thread.name, media: touched,
      works: works
        .sort((a, b) => STATISTICS_MEDIA.indexOf(a.tab) - STATISTICS_MEDIA.indexOf(b.tab) || a.title.localeCompare(b.title))
        .map(({ id, title, medium }) => ({ workId: id, title, medium })),
    });
  }
  return found.sort((a, b) => b.media.length - a.media.length || b.works.length - a.works.length || a.name.localeCompare(b.name)).slice(0, THREADS);
}

/** Dated finishes per year by medium, without gaps, so a quiet year shows as one. */
function finishedByYear(finishable: readonly Row[], media: readonly StatisticsMedium[], context: Context, period: StatisticsPeriod): ScopeStatistics["finishedByYear"] {
  const years = new Map<number, Map<StatisticsMedium, number>>();
  for (const row of finishable) {
    if (row.finishedYear === undefined || row.finishedYear > context.year) continue;
    const tally = years.get(row.finishedYear) ?? new Map<StatisticsMedium, number>();
    add(tally, row.tab);
    years.set(row.finishedYear, tally);
  }
  // This year is shown beside the last, so a quiet January still has something to compare with.
  const first = period === "year" ? context.year - 1 : Math.min(context.year, ...years.keys());
  return Array.from({ length: context.year - first + 1 }, (_, index) => first + index)
    .map((year) => ({ year, counts: counts(media, years.get(year) ?? new Map()) }));
}

/** One of the tab's quotes for today, the same all day: spread by day and tab over every quote, oldest first. */
function todaysQuote(scoped: readonly Row[], scope: StatisticsScope, context: Context): ScopeStatistics["today"] {
  const quotes = scoped.flatMap((row) => row.entries.filter(({ kind }) => kind === "quote").map((item) => ({ row, item })))
    .sort((a, b) => a.item.at - b.item.at || a.item.id.localeCompare(b.item.id));
  const pick = quotes[dailyIndex(`${context.today}:${scope}`, quotes.length)];
  if (!pick) return undefined;
  return { highlightId: pick.item.id as HighlightId, bookId: pick.row.id, title: pick.row.title, text: excerpt(pick.item.text ?? ""), day: pick.item.day, medium: pick.row.medium };
}

/** How much of the tab carries the data each panel relies on, over all time. */
function coverage(scoped: readonly Row[], media: readonly StatisticsMedium[], context: Context): StatisticsCoverage[] {
  const live = scoped.filter(({ archived }) => !archived);
  const quotes = scoped.flatMap(({ medium, entries }) => entries.filter(({ kind }) => kind === "quote").map((item) => ({ medium, item })));
  const finished = scoped.filter((row) => finishes(row) && row.status === "finished");
  const rows: StatisticsCoverage[] = [
    // A book's quote may come from a device that did not say when; everything else was saved in Leaflogue.
    { key: "dates", have: quotes.filter(({ medium, item }) => medium !== "book" || item.deviceDated).length, of: quotes.length },
  ];
  if (media.some((medium) => statisticsPolicy(medium).finished)) {
    rows.push({ key: "finish-dates", have: finished.filter(({ finishedYear: year }) => year !== undefined).length, of: finished.length });
  }
  if (media.length === 1 && media[0] === "book") {
    const books = live.filter(({ medium }) => medium === "book");
    rows.push({ key: "series", have: books.filter(({ series }) => series).length, of: books.length });
  } else {
    rows.push({ key: "credits", have: live.filter(({ creators, credits }) => creators.length > 0 || credits.length > 0).length, of: live.length });
  }
  for (const [key, medium] of [["episodes", "show"], ["tracks", "album"]] as const) {
    const parents = live.filter((row) => row.medium === medium);
    if (parents.length > 0) rows.push({ key, have: parents.filter(({ id }) => (context.children.get(id) ?? []).length > 0).length, of: parents.length });
  }
  return rows;
}

// --- What the optional panels draw ---------------------------------------

type Written = readonly { readonly row: Row; readonly entry: Entry }[];

/** Whether a quote's time is when it was kept: a book's device may not have said, and an import's own time is when the file was read. */
const timed = ({ row, entry: item }: Written[number]) => row.medium !== "book" || item.deviceDated === true;

/** Quotes by weekday, hour and length. */
function habits(quotes: Written): Pick<ScopeStatistics, "weekdays" | "hours" | "lengths" | "averageLength"> {
  const weekdays = Array.from({ length: 7 }, () => 0);
  const hours = Array.from({ length: 24 }, () => 0);
  const lengths: [number, number, number, number] = [0, 0, 0, 0];
  let characters = 0;
  for (const quote of quotes) {
    weekdays[quote.entry.weekday]! += 1;
    if (timed(quote)) hours[quote.entry.hour]! += 1;
    const length = quote.entry.text?.length ?? 0;
    characters += length;
    lengths[length <= 100 ? 0 : length <= 300 ? 1 : length <= 600 ? 2 : 3] += 1;
  }
  return { weekdays, hours, lengths, averageLength: quotes.length ? Math.round(characters / quotes.length) : 0 };
}

const quoteOf = ({ row, entry: item }: Written[number]): StatisticsQuote => ({
  highlightId: item.id as HighlightId, bookId: row.id, title: row.title, text: excerpt(item.text ?? ""), day: item.day, medium: row.medium,
});
const newestFirst = (a: Written[number], b: Written[number]) => b.entry.at - a.entry.at || a.entry.id.localeCompare(b.entry.id);

/** Put a quote in its place among the newest few, so a library's thousands are never sorted for eight. */
function keepNewest(newest: Written[number][], quote: Written[number], limit: number): void {
  if (newest.length === limit && newestFirst(quote, newest[limit - 1]!) >= 0) return;
  const at = newest.findIndex((other) => newestFirst(quote, other) < 0);
  newest.splice(at < 0 ? newest.length : at, 0, quote);
  if (newest.length > limit) newest.pop();
}

/** The last quotes kept, and those kept on today's date in earlier years, from works on the shelf. */
function lookingBack(live: readonly Row[], context: Context): Pick<ScopeStatistics, "recent" | "onThisDay"> {
  const monthDay = context.today.slice(5);
  const recent: Written[number][] = [];
  const onThisDay: Written[number][] = [];
  for (const row of live) {
    for (const item of row.entries) {
      if (item.kind !== "quote") continue;
      const quote = { row, entry: item };
      keepNewest(recent, quote, QUOTES);
      if (item.year < context.year && item.day.endsWith(monthDay) && timed(quote)) keepNewest(onThisDay, quote, QUOTES);
    }
  }
  return { recent: recent.map(quoteOf), onThisDay: onThisDay.map(quoteOf) };
}

/**
 * Works under way, latest quote first, and those waiting to be picked back up,
 * longest first: set aside, or without a quote for a while. Each counts all of
 * them and lists only what a panel can show. A show's quotes are its episodes'
 * too, so without links a show or album is never called quiet.
 */
function inProgress(live: readonly Row[], context: Context): Pick<ScopeStatistics, "underWay" | "waiting"> {
  const works: { row: Row; status: "reading" | "paused"; quotes: number; latest: Written[number] | undefined }[] = [];
  for (const row of live) {
    if (row.status !== "reading" && row.status !== "paused") continue;
    const newest: Written[number][] = [];
    let quotes = 0;
    for (const source of [row, ...context.children.get(row.id) ?? []]) {
      for (const item of source.entries) {
        if (item.kind !== "quote") continue;
        quotes += 1;
        keepNewest(newest, { row: source, entry: item }, 1);
      }
    }
    works.push({ row, status: row.status, quotes, latest: newest[0] });
  }
  const day = ({ latest }: typeof works[number]) => latest?.entry.day ?? "";
  const byTitle = (a: typeof works[number], b: typeof works[number]) => a.row.title.localeCompare(b.row.title);
  const byLatest = (a: typeof works[number], b: typeof works[number]) => day(b).localeCompare(day(a)) || byTitle(a, b);
  const byLongestQuiet = (a: typeof works[number], b: typeof works[number]) => day(a).localeCompare(day(b)) || byTitle(a, b);
  const list = (found: typeof works) => ({
    count: found.length,
    works: found.slice(0, QUOTES).map(({ row, status, quotes, latest }): StatisticsInProgress => ({
      workId: row.id, medium: row.medium, title: row.title, creators: row.creators, status, quotes,
      ...(latest ? { lastDay: latest.entry.day, latest: quoteOf(latest) } : {}),
    })),
  });
  const quiet = ({ row, latest }: typeof works[number]) => {
    if (context.gaps.includes("work-links") && (row.medium === "show" || row.medium === "album")) return false;
    return !latest || daysBetween(latest.entry.day, context.today) > QUIET_DAYS;
  };
  return {
    underWay: list(works.filter(({ status }) => status === "reading").sort(byLatest)),
    waiting: list(works.filter((item) => item.status === "paused" || quiet(item)).sort(byLongestQuiet)),
  };
}

/** Whether a work stands on its own on the shelf, rather than inside a show or album. */
const ownsTab = (row: Row) => getWorkAdapter(row.medium).statistics !== undefined;

/** How many works sit at each status, in the order the medium lists its statuses. */
function standing(live: readonly Row[]): ScopeStatistics["standing"] {
  return WORK_MEDIA.flatMap((medium) => {
    const works = live.filter((row) => row.medium === medium && ownsTab(row));
    if (works.length === 0) return [];
    return [{ medium, counts: getWorkAdapter(medium).statuses.map(({ value }) => ({ status: value, count: works.filter(({ status }) => status === value).length })) }];
  });
}

/** Works by the decade they came out, with quiet decades between kept. */
function decades(live: readonly Row[], media: readonly StatisticsMedium[]): ScopeStatistics["decades"] {
  const tallies = new Map<number, Map<StatisticsMedium, number>>();
  for (const row of live) {
    if (!ownsTab(row) || row.releaseYear === undefined) continue;
    const decade = Math.floor(row.releaseYear / 10) * 10;
    const tally = tallies.get(decade) ?? new Map<StatisticsMedium, number>();
    add(tally, row.tab);
    tallies.set(decade, tally);
  }
  if (tallies.size === 0) return [];
  const [first, last] = [Math.min(...tallies.keys()), Math.max(...tallies.keys())];
  return Array.from({ length: (last - first) / 10 + 1 }, (_, index) => first + index * 10)
    .map((decade) => ({ decade, counts: counts(media, tallies.get(decade) ?? new Map()) }));
}

/** Who says the quotes, each within their own film, show or game: an episode's speaker belongs to its show. */
function characters(quotes: Written, context: Context): StatisticsCharacter[] {
  const found = new Map<string, { name: string; work: Row; quotes: number }>();
  for (const { row, entry: { speaker } } of quotes) {
    // A song's speaker is its singer, already counted among the voices.
    if (!speaker || row.tab === "music") continue;
    const work = context.parents.get(row.id) ?? row;
    const key = `${work.id}:${speaker.toLocaleLowerCase()}`;
    const current = found.get(key) ?? { name: speaker, work, quotes: 0 };
    current.quotes += 1;
    found.set(key, current);
  }
  return [...found.values()]
    .sort((a, b) => b.quotes - a.quotes || a.name.localeCompare(b.name))
    .slice(0, TOP)
    .map(({ name, work, quotes: count }) => ({ name, workId: work.id, medium: work.medium, title: work.title, quotes: count }));
}

const CAST_ROLES: ReadonlySet<string> = new Set(["Cast", "Voice cast", "Guest cast"]);

/**
 * People credited in two or more works, in the roles chosen by `picks`. A show's
 * episodes count as the one show, an album's songs as the one album; where
 * the host has no links to say which, they are left out. So are those of a
 * show or album the reader archived.
 */
function people(live: readonly Row[], context: Context, picks: (role: string, row: Row) => boolean): StatisticsPerson[] {
  const found = new Map<string, { name: string; roles: string[]; works: Map<BookId, StatisticsMedium> }>();
  for (const row of live) {
    if (context.gaps.includes("work-links") && !ownsTab(row)) continue;
    const work = context.parents.get(row.id) ?? row;
    if (work.archived) continue;
    for (const { name, role } of row.credits) {
      const key = name.trim().toLocaleLowerCase();
      if (!key || !picks(role, row)) continue;
      const person = found.get(key) ?? { name: name.trim(), roles: [], works: new Map<BookId, StatisticsMedium>() };
      if (!person.roles.includes(role)) person.roles.push(role);
      person.works.set(work.id, work.tab);
      found.set(key, person);
    }
  }
  return [...found.values()]
    .filter(({ works }) => works.size > 1)
    .sort((a, b) => b.works.size - a.works.size || a.name.localeCompare(b.name))
    .slice(0, TOP)
    .map(({ name, roles, works }) => {
      const media = new Map<StatisticsMedium, number>();
      for (const medium of works.values()) add(media, medium);
      return { name, roles, works: works.size, media: [...media].sort(([a, x], [b, y]) => y - x || STATISTICS_MEDIA.indexOf(a) - STATISTICS_MEDIA.indexOf(b)).map(([medium]) => medium) };
    });
}

function platforms(live: readonly Row[]): ScopeStatistics["platforms"] {
  const tally = new Map<string, { name: string; works: number }>();
  for (const row of live) {
    for (const [key, name] of new Map(row.platforms.map((platform) => [platform.trim().toLocaleLowerCase(), platform.trim()]))) {
      if (!key) continue;
      const current = tally.get(key) ?? { name, works: 0 };
      current.works += 1;
      tally.set(key, current);
    }
  }
  return [...tally.values()].sort((a, b) => b.works - a.works || a.name.localeCompare(b.name)).slice(0, TOP);
}

/** The running time of what was watched, never guessed for a film or episode without one. */
function watched(finishedInPeriod: readonly Row[]): ScopeStatistics["watched"] {
  const seen = finishedInPeriod.filter(({ medium }) => medium === "film" || medium === "episode");
  return { seconds: seen.reduce((sum, { seconds }) => sum + (seconds ?? 0), 0), timed: seen.filter(({ seconds }) => seconds).length, of: seen.length };
}

/**
 * Anime beside every other show: shows on the shelf, episodes watched, and
 * quotes, in the period. Empty without links, which say whose episodes are whose.
 */
function formats(live: readonly Row[], finishedInPeriod: readonly Row[], quotes: Written, context: Context): ScopeStatistics["formats"] {
  const shows = live.filter(({ medium }) => medium === "show");
  if (context.gaps.includes("work-links") || !shows.some(({ anime }) => anime)) return [];
  const isAnime = (row: Row) => (context.parents.get(row.id) ?? row).anime;
  return ([["anime", true], ["other", false]] as const).map(([format, wanted]) => ({
    format,
    shows: shows.filter(({ anime }) => anime === wanted).length,
    episodes: finishedInPeriod.filter((row) => row.medium === "episode" && isAnime(row) === wanted).length,
    quotes: quotes.filter(({ row }) => row.tab === "show" && isAnime(row) === wanted).length,
  }));
}

/** What a tab holds whatever the period, worked out once and shared by both. */
function standingStatistics(scoped: readonly Row[], live: readonly Row[], scope: StatisticsScope, media: readonly StatisticsMedium[], context: Context) {
  const today = todaysQuote(scoped, scope, context);
  return {
    ...(today ? { today } : {}),
    threads: threads(media, context),
    coverage: coverage(scoped, media, context),
    ...lookingBack(live, context),
    ...inProgress(live, context),
    standing: standing(live),
    decades: decades(live, media),
    cast: people(live, context, (role) => CAST_ROLES.has(role)),
    crew: people(live, context, (role, row) => !CAST_ROLES.has(role) && !getWorkAdapter(row.medium).voiceRoles.includes(role)),
    platforms: platforms(live),
  } satisfies Partial<ScopeStatistics>;
}

/** One tab in both periods: every figure, chart and list the stat sheet draws. */
function scopeStatistics(all: readonly Row[], scope: StatisticsScope, context: Context): { readonly [P in StatisticsPeriod]: ScopeStatistics } {
  const media = scopeMedia(scope, context.present);
  const scoped = all.filter(({ tab }) => media.includes(tab));
  const live = scoped.filter(({ archived }) => !archived);
  const always = standingStatistics(scoped, live, scope, media, context);
  const during = (period: StatisticsPeriod) => ({ ...always, ...periodStatistics(scoped, live, media, period, context) });
  return { year: during("year"), all: during("all") };
}

/** The part of a tab's statistics that follows the period. */
function periodStatistics(scoped: readonly Row[], live: readonly Row[], media: readonly StatisticsMedium[], period: StatisticsPeriod, context: Context): Omit<ScopeStatistics, keyof ReturnType<typeof standingStatistics>> {
  const inPeriod = (item: Entry) => period === "all" || item.year === context.year;
  const written = scoped.flatMap((row) => row.entries.filter(inPeriod).map((item) => ({ row, entry: item })));
  const quotes = written.filter(({ entry: item }) => item.kind === "quote");
  const periodWriting = new Map<BookId, number>();
  for (const { row } of written) add(periodWriting, row.id);

  const worksByMedium = new Map<WorkMedium, number>();
  for (const id of periodWriting.keys()) add(worksByMedium, context.byId.get(id)!.medium);
  const finishable = scoped.filter((row) => finishes(row) && row.status === "finished");
  const finishedInPeriod = finishable.filter((row) => period === "all" || row.finishedYear === context.year);
  const finished = new Map<StatisticsMedium, number>();
  for (const row of finishedInPeriod) add(finished, row.tab);
  const finishingMedia = media.filter((medium) => statisticsPolicy(medium).finished);

  return {
    quotes: quotes.length,
    reflections: written.length - quotes.length,
    quotesWithReflection: quotes.filter(({ entry: item }) => item.reflected).length,
    works: periodWriting.size,
    worksByMedium: WORK_MEDIA.filter((medium) => worksByMedium.has(medium)).map((medium) => ({ medium, count: worksByMedium.get(medium)! })),
    finished: counts(finishingMedia, finished),
    ...activity(written, context, period),
    buckets: buckets(written, media, context, period),
    topWorks: topWorks(written),
    voices: voices(written),
    progress: progress(scoped, periodWriting, context),
    finishedByYear: finishingMedia.length ? finishedByYear(finishable, finishingMedia, context, period) : [],
    ...habits(quotes),
    characters: characters(quotes, context),
    watched: watched(finishedInPeriod),
    formats: formats(live, finishedInPeriod, quotes, context),
  };
}

// --- The whole library --------------------------------------------------

/** Each thread's works: those of the quotes it holds and the reflections filed in it. */
function threadWorks(document: LibraryExportDocument, all: readonly Row[]): Map<string, Set<BookId>> {
  const ownerOf = new Map<string, BookId>();
  for (const row of all) for (const item of row.entries) ownerOf.set(item.id, row.id);
  const works = new Map<string, Set<BookId>>();
  const join = (threadId: string, workId: BookId | undefined) => {
    if (!workId) return;
    const set = works.get(threadId) ?? new Set<BookId>();
    set.add(workId);
    works.set(threadId, set);
  };
  for (const { threadId, highlightId } of document.threadHighlightMemberships) join(threadId, ownerOf.get(highlightId));
  for (const { workId, noteId, threadIds } of document.noteMemberships) for (const threadId of threadIds) join(threadId, ownerOf.has(noteId) ? workId : undefined);
  return works;
}

/** Each show or album's live works inside it, from its `contains` links. */
function childrenOf(document: LibraryExportDocument, byId: ReadonlyMap<BookId, Row>): Map<BookId, Row[]> {
  const children = new Map<BookId, Row[]>();
  for (const link of document.workLinks) {
    if (link.kind !== "contains") continue;
    const child = byId.get(link.toWorkId);
    if (!child || child.archived) continue;
    const list = children.get(link.fromWorkId) ?? [];
    list.push(child);
    children.set(link.fromWorkId, list);
  }
  return children;
}

export interface MediaStatisticsOptions {
  /** What the host cannot provide, so panels say so rather than show a wrong zero. */
  readonly gaps?: readonly StatisticsGap[];
}

/** Statistics for every tab the library has, in both periods. */
export function mediaStatistics(document: LibraryExportDocument, now = new Date(), options: MediaStatisticsOptions = {}): MediaStatistics {
  const all = rows(document);
  const byId = new Map(all.map((row) => [row.id, row]));
  const present = STATISTICS_MEDIA.filter((medium) => all.some(({ tab }) => tab === medium));
  const gaps = options.gaps ?? [];
  const children = childrenOf(document, byId);
  const context: Context = {
    now, today: dayKey(now.getTime()), year: now.getFullYear(), present, gaps,
    children, parents: new Map([...children].flatMap(([id, inside]) => { const parent = byId.get(id); return parent ? inside.map((child) => [child.id, parent] as const) : []; })), threads: document.threads, threadWorks: threadWorks(document, all), byId,
  };
  const scopes: { -readonly [S in StatisticsScope]?: { readonly [P in StatisticsPeriod]: ScopeStatistics } } = {};
  for (const scope of ["all", ...present] as const) scopes[scope] = scopeStatistics(all, scope, context);
  return { media: present, gaps, scopes };
}
