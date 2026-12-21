import { z } from "zod";
import {
  MAX_ASSISTANT_PROPOSALS, MAX_TAG_NAME_LENGTH, MAX_THREAD_NAME_LENGTH, STATISTICS_MEDIA, WORK_MEDIA,
  type AppStateSnapshot, type AssistantAccess, type AssistantProposal, type Book, type BookId, type HighlightId, type HighlightListEntry,
  type LibraryRepository, type MediaStatistics, type Note, type QuoteLocation, type ReadingStatus, type StatisticsMedium, type StatisticsPeriod,
  type ThreadId, type Work, type WorkId, type WorkMedium, type WorkRepository,
} from "@leaflogue/contracts";
import { describeQuoteLocation, getWorkAdapter, statisticsPolicy, statusLabelFor, workLabel } from "@leaflogue/domain";
import type { CitedQuote } from "./cite-quotes";
import type { NamedCard } from "./card-names";
export { citeQuotes, type CitedQuote } from "./cite-quotes";
export { linkCards, type NamedCard } from "./card-names";

/**
 * Every tool an agent can use on the library, defined once. The desktop's
 * local MCP server and in-app Assistant run these, and any host that can
 * read a library through the repository contract can too, so they cannot
 * drift apart. Read tools only read. Session tools exist only inside the
 * app's own Assistant: one tells it what the reader is looking at, and the
 * propose_* tools suggest a change the reader then confirms. None of them
 * writes.
 */

type Awaitable<T> = T | PromiseLike<T>;
/** The same reads, each answered at once (a database on this computer) or later (a server). */
type Reads<T> = { readonly [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Awaitable<R> : never };

/** A quote as a suggestion needs it: where it is, and the revision it was read at. */
export interface ToolQuote {
  readonly id: HighlightId;
  readonly bookId: BookId;
  readonly bookTitle: string;
  readonly medium: WorkMedium;
  readonly text: string;
  readonly revision: number;
}

/** Two reads the repository contracts do not name yet: a page of a work's own notes, and one quote by id. */
interface ToolOnlyReads {
  listStandaloneNotes(id: BookId, page: { readonly limit: number; readonly offset: number }): readonly Note[];
  getQuote(id: HighlightId): ToolQuote | undefined;
}

/** What the tools read: the library and work repositories' reads, synchronous or not, and the Statistics page's figures where the host has them. */
export type ToolReader = Reads<
  Pick<LibraryRepository, "listBooks" | "getBook" | "listHighlights" | "listThreads" | "getThread" | "listTags">
  & Pick<WorkRepository, "listAllWorks" | "getWork" | "listWorkLinks">
  & ToolOnlyReads
> & {
  /** The Statistics page's own figures, where the host can work them out; without them there is nothing to count. */
  readonly mediaStatistics?: () => Awaitable<MediaStatistics>;
};

/** What an in-app Assistant turn carries beside the library: the reader's view, and a place for suggestions. */
export interface ToolSession {
  readonly appState?: AppStateSnapshot;
  /** Records a suggestion for the reader to confirm; returns its id, or throws when there are too many. */
  propose(proposal: AssistantProposal): string;
  /** Notes a tool call for the reader's view of the answer's steps. */
  step?(tool: string, title: string): void;
  /** Whether a book has a file to open in the reader, so its quotes can link there. */
  hasReaderFile?(bookId: string): boolean;
  /** Notes a quote a tool returned, so a reply that quotes it without its link can still cite it (citeQuotes). */
  cite?(quote: CitedQuote): void;
  /** Notes a work, thread or statistics a tool returned, so the reply can show it as [[Title]] (linkCards). */
  card?(card: NamedCard): void;
}

/**
 * The link the Assistant cites a quote with. The app draws the quote's source from
 * it, and opens the quote in the side reader when its book's file is attached.
 */
export const quoteLink = (bookId: string, highlightId: string, inReader: boolean) => `leaflogue://quote/${bookId}/${highlightId}${inReader ? "?reader" : ""}`;
/** The links the Assistant writes on a line of their own to show a work or a thread as a card. */
export const workCardLink = (workId: string) => `leaflogue://work/${workId}`;
export const threadCardLink = (threadId: string) => `leaflogue://thread/${threadId}`;
/** The link that shows a period's statistics as a card, drawn from the library's own figures. */
export const statsCardLink = (period: StatisticsPeriod, medium?: StatisticsMedium) => `leaflogue://stats/${period}${medium ? `/${medium}` : ""}`;
/**
 * Notes what a tool returned as a card the reply can name as [[Title]]; the
 * app puts the link in (linkCards), so the model never copies an id.
 */
const withCard = <T extends object>(item: T, session: ToolSession | undefined, card: NamedCard) => { session?.card?.(card); return item; };
const workCard = (item: Pick<Work, "id" | "title" | "medium">): NamedCard => ({ title: item.title, link: workCardLink(item.id), medium: item.medium, kind: workLabel(item) });

/** What a tool lets an agent do: read the library, see the reader's view, or suggest a change. */
export type ToolKind = "read" | "state" | "suggest";
/** The most quotes one thread suggestion carries. */
const MAX_THREAD_SUGGESTION_QUOTES = 20;
/** The switch, of the reader's three, that allows each kind of tool. */
const SWITCH: Readonly<Record<ToolKind, keyof ToolPermissions>> = { read: "library", state: "appState", suggest: "suggestions" };

export interface LibraryTool {
  readonly name: string;
  readonly description: string;
  readonly input: z.ZodRawShape;
  readonly kind: ToolKind;
  /** Checks `args` against `input` (applying its defaults) before running; rejects arguments that do not fit. */
  readonly run: (library: ToolReader, args: unknown, session: ToolSession | undefined) => Promise<unknown>;
}

/** What the reader allows an agent, from their settings, in the Assistant's own words. Nothing beyond it is ever offered. */
export type ToolPermissions = AssistantAccess;

/** The tools these permissions allow, in the list's order. */
export function allowedTools(permissions: ToolPermissions): readonly LibraryTool[] {
  return LIBRARY_TOOLS.filter((tool) => permissions[SWITCH[tool.kind]]);
}

function tool<S extends z.ZodRawShape>(definition: {
  readonly name: string; readonly description: string; readonly input: S; readonly kind?: ToolKind;
  readonly run: (library: ToolReader, args: z.infer<z.ZodObject<S>>, session: ToolSession | undefined) => unknown;
}): LibraryTool {
  const schema = z.object(definition.input);
  return { ...definition, kind: definition.kind ?? "read", run: async (library, args, session) => definition.run(library, schema.parse(args ?? {}), session) };
}

const pagination = { limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).max(100000).default(0) };
const uuid = z.string().uuid();
const search = z.string().trim().max(200).optional();
const medium = z.enum(WORK_MEDIA);
const readingStatus = z.enum(["unread", "reading", "finished", "paused"]);
const clip = (value: string | undefined, limit = 8000) => value === undefined ? undefined : value.length <= limit ? value : `${value.slice(0, limit)}… [truncated]`;
const excerptOf = (text: string) => text.length > 140 ? `${text.slice(0, 140).trimEnd()}…` : text;
const notes = (items: readonly Note[]) => items.slice(0, 20).map(note => ({ id: note.id, origin: note.origin, markdown: clip(note.markdown) }));
const book = (item: Book) => ({ id: item.id, title: clip(item.title, 1000), authors: item.authors.slice(0, 20).map(author => clip(author, 500)), isbn13: item.isbn13, status: item.status, description: clip(item.description), publisher: clip(item.publisher, 1000) });
/**
 * An imported location only when a person can read it: a Kindle location
 * ("Location 174-176"), a page or a chapter. A reader app's internal anchor
 * (Kobo's `span#kobo.174.3`, an EPUB CFI, a file path or an edition anchor)
 * means nothing to the reader, so the agent is never given one to quote.
 */
export function readableSourceLocation(value: string | undefined): string | undefined {
  const location = value?.trim();
  if (!location || location.length > 200) return undefined;
  if (/^\d+(?:\s*[-–]\s*\d+)?$/u.test(location)) return `Location ${location}`;
  if (/^(?:epub|article|epubcfi)[:(]|[#\\/!{}<>=]|\.x?html?\b|\bkobo\b|^[\da-f-]{24,}$/iu.test(location)) return undefined;
  return location;
}
/**
 * Where a quote is, as the reader can use it. A film's, song's or game's
 * moment reads as it is. A book's imported position never travels; the app
 * finds a readable place from the quote's link instead.
 */
function citedPlace(item: { readonly bookId: string; readonly id: string; readonly medium?: WorkMedium; readonly location?: QuoteLocation; readonly sourceLocation?: string }, session: ToolSession | undefined) {
  const location = item.location ? describeQuoteLocation(item.location) : item.medium ? readableSourceLocation(item.sourceLocation) : undefined;
  const linked = !item.medium && Boolean(session?.hasReaderFile?.(item.bookId));
  return { ...(location ? { location: clip(location, 1000) } : {}), link: quoteLink(item.bookId, item.id, linked) };
}
/** A returned quote's citation, noted in the session for citeQuotes. */
function citationOf(item: { readonly bookId: string; readonly id: string; readonly text: string; readonly bookTitle: string; readonly authors: readonly string[]; readonly medium?: WorkMedium; readonly location?: QuoteLocation; readonly sourceLocation?: string }, session: ToolSession | undefined) {
  const title = clip(item.bookTitle, 1000);
  const authors = item.authors.slice(0, 20).map(author => clip(author, 500));
  const place = citedPlace(item, session);
  session?.cite?.({ text: item.text, title: title ?? "", authors: authors.filter((author): author is string => Boolean(author)), ...place });
  return { title, authors, ...place };
}
const passage = (item: HighlightListEntry, session?: ToolSession) => ({ id: item.id, bookId: item.bookId, medium: item.medium ?? "book", text: clip(item.text), notes: notes(item.notes), notesTruncated: item.notes.length > 20, citation: {
  ...citationOf(item, session),
  bookId: item.bookId, passageId: item.id,
  libraryRoute: `${item.medium ? "#/works" : "#/library"}/${item.bookId}?highlight=${item.id}`,
} });
/** A work as an agent needs it: what it is, who made it, and its own facts. */
const work = (item: Work) => ({
  id: item.id, medium: item.medium, kind: workLabel(item), title: clip(item.title, 1000),
  [getWorkAdapter(item.medium).creatorLabel.toLocaleLowerCase()]: item.authors.slice(0, 20).map(author => clip(author, 500)),
  ...(item.releaseYear ? { releaseYear: item.releaseYear } : {}),
  ...(item.status ? { status: statusLabelFor(item.medium, item.status) ?? item.status } : {}),
  description: clip(item.description), details: item.details, archived: item.archived,
});
/** A suggestion is only made inside the app, about something that is really there. */
function suggest(session: ToolSession | undefined, proposal: AssistantProposal) {
  if (!session) return { error: "Suggestions are only available inside Leaflogue." };
  // A refused suggestion (switched off, too many waiting) is an answer for the agent, not a failure to read.
  try { return { proposed: true, id: session.propose(proposal), note: "Shown to the reader to confirm. Nothing has changed yet; do not say it has." }; }
  catch (error) { return { error: error instanceof Error ? error.message : "That suggestion could not be made." }; }
}
const requireWork = async (library: ToolReader, id: string): Promise<Work | undefined> => await library.getWork(id as WorkId) ?? undefined;

export const LIBRARY_TOOLS: readonly LibraryTool[] = [
  tool({ name: "list_books", description: "List books in the local library; optionally filter title or author.", input: { ...pagination, query: search }, run: async (library, { limit, offset, query }, session) => {
    const matching = (await library.listBooks()).filter(item => !query || `${item.title} ${item.authors.join(" ")}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    return { books: matching.slice(offset, offset + limit).map(item => withCard(book(item), session, workCard({ ...item, medium: "book" }))), hasMore: matching.length > offset + limit, nextOffset: offset + limit };
  } }),
  tool({ name: "get_book", description: "Read a book's metadata and a bounded page of its standalone notes.", input: { bookId: uuid, ...pagination }, run: async (library, { bookId, offset, limit }, session) => {
    const item = await library.getBook(bookId as BookId);
    if (!item) return { notFound: true };
    const size = Math.min(limit, 20);
    const page = await library.listStandaloneNotes(bookId as BookId, { limit: size + 1, offset });
    return { book: withCard(book(item), session, workCard({ ...item, medium: "book" })), notes: notes(page.slice(0, size)), hasMore: page.length > size, nextOffset: offset + size };
  } }),
  tool({ name: "list_works", description: "List everything in the local library: books, films, shows, episodes, albums, songs and games. Optionally filter by medium, by status (unread, reading, finished or paused, in any medium's words) or by title and makers.", input: { ...pagination, query: search, medium: medium.optional(), status: readingStatus.optional() }, run: async (library, { limit, offset, query, medium: only, status }, session) => {
    const needle = query?.toLocaleLowerCase();
    const matching = (await library.listAllWorks(only ? { medium: only } : {})).filter(item => (!needle || `${item.title} ${item.authors.join(" ")}`.toLocaleLowerCase().includes(needle)) && (!status || item.status === status));
    return { works: matching.slice(offset, offset + limit).map(item => withCard(work(item), session, workCard(item))), hasMore: matching.length > offset + limit, nextOffset: offset + limit };
  } }),
  tool({ name: "get_work", description: "Read any work's details and credits, a bounded page of its standalone notes, and what it contains (a show's episodes, an album's songs) or is part of.", input: { workId: uuid, ...pagination }, run: async (library, { workId, offset, limit }, session) => {
    const item = await library.getWork(workId as WorkId);
    if (!item) return { notFound: true };
    const size = Math.min(limit, 20);
    const page = await library.listStandaloneNotes(workId as BookId, { limit: size + 1, offset });
    const links = (await library.listWorkLinks(workId as WorkId, { limit: 50, offset: 0 })).items.filter(link => link.kind === "contains");
    const titles = new Map(await Promise.all([...new Set(links.flatMap(link => [link.fromWorkId, link.toWorkId]))].map(async id => [id, (await library.getWork(id))?.title] as const)));
    return {
      work: withCard(work(item), session, workCard(item)), notes: notes(page.slice(0, size)), hasMore: page.length > size, nextOffset: offset + size,
      contains: links.filter(link => link.fromWorkId === item.id).map(link => ({ workId: link.toWorkId, title: clip(titles.get(link.toWorkId), 1000), season: link.season, number: link.number, disc: link.disc, position: link.position })),
      partOf: links.filter(link => link.toWorkId === item.id).map(link => ({ workId: link.fromWorkId, title: clip(titles.get(link.fromWorkId), 1000) })),
    };
  } }),
  tool({ name: "search_passages", description: "Search saved quotes and notes from every medium (or one). Returns source quotations, separate annotations, and citation details. Omit query to browse.", input: { query: search, bookId: uuid.optional(), medium: medium.optional(), ...pagination }, run: async (library, { query, bookId, medium: only, offset, limit }, session) => {
    const page = await library.listHighlights({ ...(query ? { search: query, sort: "relevance" as const } : {}), ...(bookId ? { bookId: bookId as BookId } : { medium: only ?? "any" }), offset, limit });
    return { passages: page.entries.map((entry) => passage(entry, session)), hasMore: page.hasMore, nextOffset: offset + limit };
  } }),
  tool({ name: "list_threads", description: "List thematic threads connecting saved passages.", input: pagination, run: async (library, { offset, limit }, session) => {
    const threads = await library.listThreads();
    return { threads: threads.slice(offset, offset + limit).map(item => withCard({ id: item.id, name: clip(item.name, 1000), description: clip(item.description), passageCount: item.passageCount }, session, { title: item.name, link: threadCardLink(item.id), kind: "thread" })), hasMore: threads.length > offset + limit, nextOffset: offset + limit };
  } }),
  tool({ name: "get_thread", description: "Read a bounded page of passages in a thematic thread with source citations and separate notes.", input: { threadId: uuid, ...pagination }, run: async (library, { threadId, offset, limit }, session) => {
    const detail = await library.getThread(threadId as ThreadId);
    return detail ? { thread: withCard({ id: detail.thread.id, name: clip(detail.thread.name, 1000), description: clip(detail.thread.description) }, session, { title: detail.thread.name, link: threadCardLink(detail.thread.id), kind: "thread" }), passages: detail.passages.slice(offset, offset + limit).map(item => ({ id: item.highlightId, bookId: item.bookId, text: clip(item.text), notes: notes(item.notes), notesTruncated: item.notes.length > 20, citation: { ...citationOf({ bookId: item.bookId, id: item.highlightId, text: item.text, bookTitle: item.bookTitle, authors: item.authors, ...(item.sourceLocation ? { sourceLocation: item.sourceLocation } : {}) }, session), bookId: item.bookId, passageId: item.highlightId } })), hasMore: detail.passages.length > offset + limit, nextOffset: offset + limit } : { notFound: true };
  } }),
  tool({ name: "get_statistics", description: "Count the reader's library this year or all time, across every medium or for one: quotes and reflections kept, works finished by medium in each medium's unit, and the most quoted works and creators. These are the Statistics page's own figures. This year counts only works with a known finish date in this year; all time counts every finished work.", input: { period: z.enum(["year", "all"]).default("year"), medium: z.enum(STATISTICS_MEDIA).optional() }, run: async (library, { period, medium: only }, session) => {
    const statistics = await library.mediaStatistics?.();
    if (!statistics) return { unavailable: "Statistics can't be worked out here." };
    const slice = statistics.scopes[only ?? "all"]?.[period];
    const card = (figures: object) => withCard({ period, ...(only ? { medium: only } : {}), ...(period === "year" ? { year: new Date().getFullYear() } : {}), ...figures }, session, { title: "Statistics", link: statsCardLink(period, only) });
    if (!slice) return card({ empty: true, note: only ? `There are no ${statisticsPolicy(only).label.toLocaleLowerCase()} in the library.` : "The library is empty." });
    const undated = slice.coverage.find(({ key }) => key === "finish-dates");
    return card({
      quotes: slice.quotes, reflections: slice.reflections, worksWithWriting: slice.works,
      finished: {
        total: slice.finished.reduce((sum, { count }) => sum + count, 0),
        byMedium: slice.finished.map(({ medium: tab, count }) => ({ medium: tab, count, unit: statisticsPolicy(tab).finished?.other })),
        // Finished works without a date count for all time but not for this year; say so rather than guess.
        ...(period === "year" && undated && undated.of > undated.have ? { withoutFinishDate: undated.of - undated.have } : {}),
      },
      mostQuotedWorks: slice.topWorks.slice(0, 5).map(item => withCard({ id: item.workId, title: clip(item.title, 1000), medium: item.medium, quotes: item.quotes, reflections: item.reflections }, session, workCard({ id: item.workId, title: item.title, medium: item.medium }))),
      mostQuotedCreators: slice.voices.slice(0, 5).map(voice => ({ name: clip(voice.name, 500), quotes: voice.quotes })),
    });
  } }),

  // The app's own Assistant only.
  tool({ name: "get_app_state", kind: "state", description: "What the reader is looking at right now: the page, the work open on it, the quote in hand, the reader's place in a book, and the page's filters. Ids only; read details with the other tools.", input: {}, run: (_library, _args, session) =>
    session?.appState ?? { page: "unknown" } }),
  tool({ name: "propose_keep_quote", kind: "suggest", description: "Suggest keeping a quote from a work, optionally with the reader's reflection. Use only for words the reader asked to keep. The reader confirms before anything is saved.", input: { workId: uuid, text: z.string().trim().min(1).max(20_000), reflection: z.string().trim().max(20_000).optional() }, run: async (library, { workId, text, reflection }, session) => {
    const target = await requireWork(library, workId);
    if (!target || target.archived) return { notFound: true };
    return suggest(session, { kind: "keep_quote", workId: target.id, workTitle: target.title, text, ...(reflection ? { reflection } : {}) });
  } }),
  tool({ name: "propose_add_to_thread", kind: "suggest", description: "Suggest adding saved quotes to a thematic thread, an existing one by id or a new one by name. Put every quote you suggest for the thread in one call, so the reader confirms them together. The reader confirms first.", input: { highlightIds: z.array(uuid).min(1).max(MAX_THREAD_SUGGESTION_QUOTES), threadId: uuid.optional(), threadName: z.string().trim().min(1).max(MAX_THREAD_NAME_LENGTH) }, run: async (library, { highlightIds, threadId, threadName }, session) => {
    const found = await Promise.all([...new Set(highlightIds)].map(async id => await library.getQuote(id as HighlightId)));
    const quotes = found.flatMap(quote => quote ? [{ bookId: quote.bookId, highlightId: quote.id, highlightRevision: quote.revision, excerpt: excerptOf(quote.text) }] : []);
    const [first, ...also] = quotes;
    if (!first) return { notFound: true };
    const threads = await library.listThreads();
    const existing = threadId ? threads.find(item => item.id === threadId) : threads.find(item => item.name.toLocaleLowerCase() === threadName.toLocaleLowerCase());
    return suggest(session, { kind: "add_to_thread", ...first, ...(existing ? { threadId: existing.id, threadName: existing.name } : { threadName }), ...(also.length ? { also } : {}) });
  } }),
  tool({ name: "propose_tag_quote", kind: "suggest", description: "Suggest tagging a saved quote, with an existing tag or a new one. The reader confirms first.", input: { highlightId: uuid, tagName: z.string().trim().min(1).max(MAX_TAG_NAME_LENGTH) }, run: async (library, { highlightId, tagName }, session) => {
    const quote = await library.getQuote(highlightId as HighlightId);
    if (!quote) return { notFound: true };
    const existing = (await library.listTags()).find(item => item.name.toLocaleLowerCase() === tagName.toLocaleLowerCase());
    return suggest(session, { kind: "tag_quote", bookId: quote.bookId, highlightId: quote.id, highlightRevision: quote.revision, excerpt: excerptOf(quote.text), tagName: existing?.name ?? tagName });
  } }),
  tool({ name: "propose_set_status", kind: "suggest", description: "Suggest changing a work's status, such as reading, finished or unread (watched, played, listened in the work's own words). The reader confirms first.", input: { workId: uuid, status: readingStatus }, run: async (library, { workId, status }, session) => {
    const target = await requireWork(library, workId);
    if (!target || target.archived) return { notFound: true };
    if (!getWorkAdapter(target.medium).statuses.some(option => option.value === status)) return { error: `A ${workLabel(target).toLocaleLowerCase()} has no such status.` };
    return suggest(session, { kind: "set_status", workId: target.id, workTitle: target.title, medium: target.medium, status: status as ReadingStatus });
  } }),
  tool({ name: "propose_open", kind: "suggest", description: "Suggest opening a work's page, optionally at one of its quotes, for the reader to choose.", input: { workId: uuid, highlightId: uuid.optional() }, run: async (library, { workId, highlightId }, session) => {
    const target = await requireWork(library, workId);
    if (!target) return { notFound: true };
    const quote = highlightId ? await library.getQuote(highlightId as HighlightId) : undefined;
    return suggest(session, { kind: "open", workId: target.id, workTitle: target.title, medium: target.medium, ...(quote && quote.bookId === target.id ? { highlightId: quote.id } : {}) });
  } }),
];

/** The most quotes one answer remembers for citing; a turn's look-ups return far fewer. */
export const MAX_CITED_QUOTES = 500;

/** The most works, threads and statistics one answer can name; a turn's look-ups return far fewer. */
export const MAX_NAMED_CARDS = 500;

/** Collects one turn's suggestions, at most a handful, and the quotes and cards its tools returned. */
export function proposalCollector(appState?: AppStateSnapshot): ToolSession & {
  readonly cards: () => readonly { readonly id: string; readonly proposal: AssistantProposal }[];
  readonly quotes: () => readonly CitedQuote[];
  readonly named: () => readonly NamedCard[];
} {
  const cards: { id: string; proposal: AssistantProposal }[] = [];
  const quotes = new Map<string, CitedQuote>();
  const named = new Map<string, NamedCard>();
  return {
    ...(appState ? { appState } : {}),
    propose(proposal) {
      if (cards.length >= MAX_ASSISTANT_PROPOSALS) throw new Error("Too many suggestions in one answer");
      const id = `proposal-${cards.length + 1}`;
      cards.push({ id, proposal });
      return id;
    },
    cite(quote) { if (quotes.size < MAX_CITED_QUOTES) quotes.set(quote.link, quote); },
    // Statistics share a title, so the latest one asked for goes last.
    card(card) { if (named.size < MAX_NAMED_CARDS || named.has(card.link)) { named.delete(card.link); named.set(card.link, card); } },
    cards: () => cards,
    quotes: () => [...quotes.values()],
    named: () => [...named.values()],
  };
}

const quoted = (value: unknown) => typeof value === "string" && value.trim() ? `“${value.trim().length > 60 ? `${value.trim().slice(0, 60).trimEnd()}…` : value.trim()}”` : undefined;
/** A name for a step is only for show: a read that fails leaves it unnamed. */
async function nameOf(read: () => Awaitable<string | undefined>): Promise<string | undefined> {
  try { return await read(); } catch { return undefined; }
}
const titleOf = (library: ToolReader | undefined, id: unknown) =>
  library && typeof id === "string" ? nameOf(async () => (await library.getWork(id as WorkId))?.title) : undefined;
const pluralOf = (medium: unknown) => {
  try { return typeof medium === "string" ? getWorkAdapter(medium).plural.toLocaleLowerCase() : undefined; } catch { return undefined; }
};

/**
 * One tool call as the reader reads it in the Assistant's steps: what it
 * looked for and in what, by name where the library knows it. Never the
 * tool's raw arguments, which hold ids.
 */
export async function describeToolCall(library: ToolReader | undefined, name: string, args: unknown): Promise<string> {
  const input = typeof args === "object" && args !== null ? args as Record<string, unknown> : {};
  const query = quoted(input.query);
  const work = await titleOf(library, input.workId ?? input.bookId);
  switch (name) {
    case "list_books": return query ? `Searched your books for ${query}` : "Listed your books";
    case "list_works": {
      const kind = pluralOf(input.medium) ?? "library";
      return query ? `Searched your ${kind} for ${query}` : `Listed your ${kind}`;
    }
    case "get_book":
    case "get_work": return work ? `Read about ${work}` : "Read a work's details";
    case "search_passages": {
      const where = work ? ` in ${work}` : pluralOf(input.medium) ? ` from your ${pluralOf(input.medium)}` : "";
      return query ? `Searched quotes${where} for ${query}` : `Browsed quotes${where}`;
    }
    case "list_threads": return "Listed your threads";
    case "get_thread": {
      const id = input.threadId;
      const thread = library && typeof id === "string" ? await nameOf(async () => (await library.getThread(id as ThreadId))?.thread.name) : undefined;
      return thread ? `Read the thread ${quoted(thread)}` : "Read a thread";
    }
    case "get_statistics": {
      const tab = typeof input.medium === "string" && (STATISTICS_MEDIA as readonly string[]).includes(input.medium) ? statisticsPolicy(input.medium as StatisticsMedium).label.toLocaleLowerCase() : undefined;
      return `Counted your ${tab ?? "library"}${input.period === "all" ? ", all time" : " this year"}`;
    }
    case "get_app_state": return "Checked what you have open";
    case "propose_keep_quote": return work ? `Suggested keeping a quote from ${work}` : "Suggested keeping a quote";
    case "propose_add_to_thread": {
      const count = Array.isArray(input.highlightIds) ? new Set(input.highlightIds).size : 1;
      const what = count > 1 ? `${count} quotes` : "a quote";
      return quoted(input.threadName) ? `Suggested adding ${what} to ${quoted(input.threadName)}` : `Suggested adding ${what} to a thread`;
    }
    case "propose_tag_quote": return quoted(input.tagName) ? `Suggested tagging a quote ${quoted(input.tagName)}` : "Suggested a tag";
    case "propose_set_status": return work ? `Suggested a new status for ${work}` : "Suggested a new status";
    case "propose_open": return work ? `Suggested opening ${work}` : "Suggested opening a work";
    default: return "Used a library tool";
  }
}
