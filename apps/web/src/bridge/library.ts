import type {
  AnnotationDeletionReceipt,
  Book,
  BookArchiveChange,
  BookId,
  BookReadingStatusChange,
  HighlightId,
  HighlightMutationResult,
  LeaflogueBridge,
  MergeBooksReceipt,
  Note,
  NoteId,
  ReadingStatusEvent,
  ReflectionListEntry,
  ReflectionQuery,
} from "@leaflogue/contracts";
import { WORK_MEDIA } from "@leaflogue/contracts";
import { assembleContents, findLibraryDuplicates, libraryStatistics, type LibraryOverview } from "@leaflogue/domain";
import { BackendError } from "../transport/transport";
import { allPages, newId, type LibraryClient, type Page } from "./client";
import { HighlightPages } from "./highlights";
import { librarySnapshot } from "./snapshot";
import { passageHighlight, passageNotes, toBook, toHighlight, type WireBook, type WireHighlightRow, type WireNoteRow, type WirePassage, type WireShelfBook } from "./wire";

type Library = LeaflogueBridge["library"];

const READING_PAGE = 100;
/** How long one answer serves statistics and duplicates while nothing changes here. */
const OVERVIEW_FRESH_MS = 60_000;
/** `browse:reflections` pages hold at most this many. */
const REFLECTION_PAGE = 50;
const HISTORY_LIMIT = 100;

interface ImportedVersion {
  readonly text: string;
  readonly note?: string;
  readonly location?: string;
  readonly edited: boolean;
}

interface HistoryEntry {
  readonly id: ReadingStatusEvent["id"];
  readonly status: ReadingStatusEvent["status"];
  readonly source: ReadingStatusEvent["source"];
  readonly changedAt: number;
  readonly completedOn?: string;
}

/** Every passage and note row of one work, deleted ones included, read page by page. */
export function readAnnotationRows(client: LibraryClient, id: BookId): Promise<[WireHighlightRow[], WireNoteRow[]]> {
  const pages = <Row>(name: string) =>
    allPages((cursor) => client.query<Page<Row>>(name, { bookId: id, paginationOpts: { numItems: READING_PAGE, cursor } }));
  // `reading:*` rather than `browse:highlights`, which leaves out an archived work's passages.
  return Promise.all([pages<WireHighlightRow>("reading:listHighlights"), pages<WireNoteRow>("reading:listNotes")]);
}

const gone = () => new BackendError("That passage is no longer in your library.", "LEAFLOGUE_NOT_FOUND");

export function createLibrary(client: LibraryClient, everyMedium = false): { readonly library: Library; readonly statistics: LeaflogueBridge["statistics"] } {
  const highlightPages = new HighlightPages(client, everyMedium);
  // `browse:highlight` reads only books unless asked for every medium.
  const passage = (highlightId: HighlightId) => client.query<WirePassage | null>("browse:highlight", { highlightId, ...(everyMedium ? { medium: "any" } : {}) });
  const readingPages = <Row>(name: string, args: Record<string, unknown>) =>
    allPages((cursor) => client.query<Page<Row>>(name, { ...args, paginationOpts: { numItems: READING_PAGE, cursor } }));

  // apps/server works both out beside its database, by this reader's clock, and
  // sends only the answers. With Convex the whole library is read here.
  const readOverview = async (): Promise<LibraryOverview> => {
    if (!everyMedium) return client.query<LibraryOverview>("browse:overview", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    const document = await librarySnapshot(client);
    return { statistics: libraryStatistics(document), duplicates: findLibraryDuplicates(document) };
  };
  // Duplicates and statistics count the whole library. One answer serves every
  // page that asks until this page changes something, or for a minute, so
  // changes made on another device still show up.
  let reading: { readonly at: number; readonly writes: number; readonly overview: Promise<LibraryOverview> } | undefined;
  const overview = () => {
    const now = Date.now();
    if (reading && reading.writes === client.writes && now - reading.at < OVERVIEW_FRESH_MS) return reading.overview;
    const current = { at: now, writes: client.writes, overview: readOverview() };
    reading = current;
    current.overview.catch(() => { if (reading === current) reading = undefined; });
    return current.overview;
  };

  // Writing reads reflections in consecutive offset pages from offset 0, so
  // the pages read so far are kept and each call only reads further on.
  let reflections: { key: string; entries: ReflectionListEntry[]; cursor: string | null; isDone: boolean } | undefined;
  const listReflections = async (query: ReflectionQuery) => {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000 ||
        (query.medium !== undefined && query.medium !== "any" && !(WORK_MEDIA as readonly string[]).includes(query.medium))) {
      throw new BackendError("Reflection query is invalid", "LEAFLOGUE_REQUEST_INVALID");
    }
    const scope = { ...(query.medium !== undefined ? { medium: query.medium } : {}), ...(query.bookId !== undefined ? { bookId: query.bookId } : {}) };
    const key = JSON.stringify(scope);
    if (offset === 0 || reflections?.key !== key) reflections = { key, entries: [], cursor: null, isDone: false };
    const read = reflections;
    while (read.entries.length <= offset + limit && !read.isDone) {
      const page = await client.query<Page<ReflectionListEntry>>("browse:reflections", { ...scope, paginationOpts: { numItems: REFLECTION_PAGE, cursor: read.cursor } });
      read.entries.push(...page.page);
      read.cursor = page.continueCursor;
      read.isDone = page.isDone;
    }
    return { entries: read.entries.slice(offset, offset + limit), hasMore: read.entries.length > offset + limit };
  };

  const library: Library = {
    ...(everyMedium ? { listReflections } : {}),
    async listBooks(options) {
      if (!options?.includeArchived) return (await client.query<WireShelfBook[]>("browse:books")).map((book) => toBook(book));
      const books = await readingPages<WireBook>("reading:listBooks", { includeArchived: true });
      return books.filter((book) => book.deletedAt === undefined).map((book) => toBook(book));
    },

    async findDuplicates() {
      return (await overview()).duplicates;
    },

    createBook: (input) => client.mutation<Book>("runtime:createBook", { id: newId<BookId>(), ...input }),
    updateBookMetadata: (input) => client.mutation<Book>("runtime:updateBookMetadata", { ...input }),
    // Import sources live with the desktop that imported them.
    getMetadataSource: async () => undefined,

    async getBookContents(id) {
      const [book, [highlights, notes]] = await Promise.all([
        client.query<WireShelfBook | null>("browse:book", { bookId: id }),
        readAnnotationRows(client, id),
      ]);
      return book ? assembleContents(book, highlights, notes) : undefined;
    },

    listHighlights: (query) => highlightPages.list(query),

    async createHighlight(input) {
      const id = newId<HighlightId>();
      const noteMarkdown = input.noteMarkdown?.trim();
      const noteId = noteMarkdown ? newId<NoteId>() : undefined;
      const result = await client.mutation<HighlightMutationResult>("runtime:createHighlight", {
        id,
        bookId: input.bookId,
        text: input.text,
        ...(input.colour !== undefined ? { colour: input.colour } : {}),
        ...(input.sourceLocation !== undefined ? { sourceLocation: input.sourceLocation } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(noteMarkdown && noteId ? { noteId, noteMarkdown } : {}),
      });
      const note: Note | undefined = noteMarkdown && noteId ? {
        id: noteId,
        bookId: result.bookId,
        highlightId: result.id,
        markdown: noteMarkdown,
        origin: "reader",
        createdAt: result.createdAt,
        updatedAt: result.createdAt,
        revision: 1,
      } : undefined;
      return toHighlight(result, note ? [note] : []);
    },

    async updateHighlight(input) {
      const result = await client.mutation<HighlightMutationResult>("runtime:updateHighlight", { ...input });
      const current = await passage(result.id);
      return toHighlight(result, current ? passageNotes(current) : []);
    },

    createNote: (input) => client.mutation<Note>("runtime:createNote", { id: newId<NoteId>(), ...input }),
    updateNote: (input) => client.mutation<Note>("runtime:updateNote", { ...input }),
    deleteHighlight: (input) => client.mutation<AnnotationDeletionReceipt>("runtime:deleteHighlight", { ...input }),
    deleteNote: (input) => client.mutation<AnnotationDeletionReceipt>("runtime:deleteNote", { ...input }),

    async getHighlightSource(_bookId, highlightId) {
      const version = await client.query<ImportedVersion | null>("importRuntime:importedVersion", { highlightId });
      if (!version) return undefined;
      return {
        sourceName: "your last import",
        text: version.text,
        ...(version.location ? { location: version.location } : {}),
        ...(version.note ? { note: version.note } : {}),
        differs: version.edited,
        // The backend resets by passage alone; the revision check below guards it.
        resetToken: highlightId,
      };
    },

    async resetHighlightToSource(input) {
      const before = await passage(input.id);
      if (!before || before.bookId !== input.bookId) throw gone();
      if (before.revision !== input.expectedRevision) {
        throw new BackendError("This passage changed elsewhere. Reopen it and try again.", "LEAFLOGUE_CONFLICT");
      }
      await client.mutation<null>("importRuntime:resetToImported", { highlightId: input.id });
      const after = await passage(input.id);
      if (!after) throw gone();
      return passageHighlight(after);
    },

    deleteBook: async (input) => { await client.mutation("runtime:deleteBook", { ...input }); },
    setBookArchived: (input) => client.mutation<BookArchiveChange>("runtime:setBookArchived", { ...input }),

    async listReadingStatusHistory(id) {
      const entries = await client.query<HistoryEntry[]>("browse:readingHistory", { bookId: id });
      return {
        events: entries.map((entry) => ({
          id: entry.id,
          bookId: id,
          status: entry.status,
          source: entry.source,
          changedAt: entry.changedAt,
          ...(entry.completedOn ? { completedOn: entry.completedOn } : {}),
          // Not part of the history the backend returns; nothing shown depends on it.
          bookRevision: 0,
        })),
        hasMore: entries.length >= HISTORY_LIMIT,
      };
    },

    setBookReadingStatus: (input) => client.mutation<BookReadingStatusChange>("runtime:setBookReadingStatus", { ...input }),
    setBookCompletionDate: (input) => client.mutation<Book>("runtime:setBookCompletionDate", { ...input }),
    mergeBooks: (input) => client.mutation<MergeBooksReceipt>("runtime:mergeBooks", { ...input }),
  };
  return { library, statistics: { get: async () => (await overview()).statistics } };
}
