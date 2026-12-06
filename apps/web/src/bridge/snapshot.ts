import type {
  BookContents,
  Highlight,
  LibraryExportDocument,
  Note,
  NoteMembership,
  ReadingStatusEvent,
  TagId,
  Thread,
  ThreadHighlightMembership,
  ThreadId,
  WorkContents,
  WorkLink,
  WorkMedium,
} from "@leaflogue/contracts";
import { WORK_MEDIA } from "@leaflogue/contracts";
import { allPages, type LibraryClient } from "./client";
import { toBook, toHighlight, toThread, toWork, type WireBook, type WireHighlightRow, type WireNoteRow, type WireThread } from "./wire";

/**
 * The whole library read through `browse:exportPage`, for duplicate
 * suggestions and statistics, which the desktop computes from the same
 * document its export writes. Only what those two read is filled in: books
 * and other works with their passages and notes, reading-status events,
 * threads and the quotes in them. Deleted rows are left out; archived ones
 * stay, as on the desktop. With Convex it also holds work links, reflection
 * memberships and the daily-media setting; apps/server holds none of them,
 * so they are not read there.
 */

const EXPORT_PAGE = 500;

interface ExportPage<Record> {
  readonly records: readonly Record[];
  readonly isDone: boolean;
  readonly continueCursor: string;
}

type Deletable<T> = T & { readonly deletedAt?: number };

async function exportTable<Record>(client: LibraryClient, table: string): Promise<Record[]> {
  return allPages(async (cursor) => {
    const result = await client.query<ExportPage<Record>>("browse:exportPage", { table, paginationOpts: { numItems: EXPORT_PAGE, cursor } });
    return { page: result.records, isDone: result.isDone, continueCursor: result.continueCursor };
  });
}

function byTime<T extends { readonly createdAt: number; readonly id: string }>(a: T, b: T): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function plainNote(note: WireNoteRow): Note {
  return {
    id: note.id,
    bookId: note.bookId,
    ...(note.highlightId ? { highlightId: note.highlightId } : {}),
    markdown: note.markdown,
    origin: note.origin,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    revision: note.revision,
  };
}

/** Group a book's live passages and notes the way the desktop orders them. */
export function assembleContents(book: WireBook, highlightRows: readonly WireHighlightRow[], noteRows: readonly WireNoteRow[]): BookContents {
  const notes = noteRows.filter((note) => note.deletedAt === undefined).map(plainNote).sort(byTime);
  const byHighlight = new Map<string, Note[]>();
  const standaloneNotes: Note[] = [];
  for (const note of notes) {
    if (note.highlightId) byHighlight.set(note.highlightId, [...(byHighlight.get(note.highlightId) ?? []), note]);
    else standaloneNotes.push(note);
  }
  const highlights: Highlight[] = highlightRows
    .filter((row) => !row.archived && row.deletedAt === undefined)
    .sort((a, b) => (a.sourceCreatedAt ?? a.createdAt) - (b.sourceCreatedAt ?? b.createdAt) || byTime(a, b))
    .map((row) => toHighlight(row, byHighlight.get(row.id) ?? []));
  return { book: toBook(book, highlights.length), highlights, standaloneNotes };
}

/** The same, for a work of any medium. */
export function assembleWorkContents(work: WireBook, highlightRows: readonly WireHighlightRow[], noteRows: readonly WireNoteRow[]): WorkContents {
  const { highlights, standaloneNotes } = assembleContents(work, highlightRows, noteRows);
  return { work: toWork(work, highlights.length), highlights, standaloneNotes };
}

/** Reflections with a tag or a thread, each once, as the desktop's export lists them. */
function noteMemberships(notes: readonly WireNoteRow[], tagRows: readonly { noteId: string; tagId: TagId }[], threadRows: readonly { noteId: string; threadId: ThreadId }[]): NoteMembership[] {
  const tags = Map.groupBy(tagRows, (row) => row.noteId);
  const threads = Map.groupBy(threadRows, (row) => row.noteId);
  return notes.filter((note) => note.deletedAt === undefined && !note.highlightId && (tags.has(note.id) || threads.has(note.id)))
    .map((note) => ({
      workId: note.bookId, noteId: note.id, revision: note.revision,
      tagIds: (tags.get(note.id) ?? []).map(({ tagId }) => tagId).sort(),
      threadIds: (threads.get(note.id) ?? []).map(({ threadId }) => threadId).sort(),
    }));
}

export async function librarySnapshot(client: LibraryClient, everyMedium = false): Promise<LibraryExportDocument> {
  const multimedia = <Record>(table: string) => everyMedium ? exportTable<Record>(client, table) : Promise.resolve([] as Record[]);
  const [books, highlights, notes, events, threads, threadHighlights, links, noteTags, threadNotes, settings] = await Promise.all([
    exportTable<Deletable<WireBook>>(client, "books"),
    exportTable<WireHighlightRow>(client, "highlights"),
    exportTable<WireNoteRow>(client, "notes"),
    exportTable<Omit<ReadingStatusEvent, "bookRevision"> & { readonly bookRevision?: number }>(client, "readingStatusEvents"),
    exportTable<Deletable<Omit<WireThread, "passageCount">>>(client, "threads"),
    exportTable<Deletable<ThreadHighlightMembership>>(client, "threadHighlights"),
    multimedia<Deletable<WorkLink>>("workLinks"),
    multimedia<{ noteId: string; tagId: TagId }>("noteTags"),
    multimedia<{ noteId: string; threadId: ThreadId }>("threadNotes"),
    multimedia<{ key: string; value: readonly WorkMedium[] }>("librarySettings"),
  ]);
  const highlightsByBook = Map.groupBy(highlights, (row) => row.bookId);
  const notesByBook = Map.groupBy(notes, (row) => row.bookId);
  const live = books.filter((book) => book.deletedAt === undefined);
  const liveIds = new Set(live.map(({ id }) => id));
  const rowsOf = (book: WireBook) => [book, highlightsByBook.get(book.id) ?? [], notesByBook.get(book.id) ?? []] as const;
  // As in the desktop's export, `books` holds books and `works` every other medium.
  const isBook = (book: WireBook) => (book.medium ?? "book") === "book";
  return {
    format: "leaflogue-library",
    formatVersion: 5,
    exportedAt: new Date().toISOString(),
    works: live.filter((book) => !isBook(book)).map((book) => assembleWorkContents(...rowsOf(book))),
    // A link counts while both its works are live, as on the desktop.
    workLinks: links.filter((link) => link.deletedAt === undefined && liveIds.has(link.fromWorkId) && liveIds.has(link.toWorkId))
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out: only live links are kept.
      .map(({ deletedAt, ...link }) => link as WorkLink),
    noteMemberships: noteMemberships(notes, noteTags, threadNotes),
    dailyMedia: { media: settings.find(({ key }) => key === "daily.media")?.value ?? WORK_MEDIA },
    books: live.filter(isBook).map((book) => assembleContents(...rowsOf(book))),
    collections: [],
    tags: [],
    organizations: [],
    readingStatusEvents: events.map((event) => ({ ...event, bookRevision: event.bookRevision ?? 0 })),
    // Statistics count threads; how many passages each holds is not exported.
    threads: threads.filter((thread) => thread.deletedAt === undefined).map((thread): Thread => toThread({ ...thread, passageCount: 0 })),
    // Statistics look for threads whose quotes span media.
    threadHighlightMemberships: threadHighlights.filter((row) => row.deletedAt === undefined)
      .map(({ threadId, highlightId, addedAt }) => ({ threadId, highlightId, addedAt })),
    dailySelections: [],
  };
}
