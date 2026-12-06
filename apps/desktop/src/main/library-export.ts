import type {
  BookContents,
  LibraryExportDocument,
  LibraryRepository,
  NoteMembership,
  Work,
  WorkContents,
  WorkId,
  WorkLink,
  WorkRepository,
} from "@leaflogue/contracts";
import { closeSync, fsyncSync, openSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

const MAX_EXPORT_BYTES = 256 * 1024 * 1024;
const PAGE = 200;

type ExportRepository = Pick<LibraryRepository,
  "getBookContents" | "getBookOrganization" | "iterateReadingStatusHistory" | "listBooks" | "listCollections" |
  "listDailySelections" | "listTags" | "listThreadHighlightMemberships" | "listThreads" | "readSnapshot"
> & Pick<WorkRepository, "getDailyMedia" | "getNoteMembership" | "getWorkContents" | "listWorkLinks" | "listLiveWorkLinks" | "listWorks">;

const CHANGED = "Library changed while it was being exported";

/** Every item of a paged list, page by page. */
function* allPages<T>(read: (offset: number) => { readonly items: readonly T[]; readonly hasMore: boolean }): Generator<T> {
  for (let offset = 0; ;) {
    const page = read(offset);
    yield* page.items;
    if (!page.hasMore || page.items.length === 0) return;
    offset += page.items.length;
  }
}

/** Everything in the library that isn't a book, archived works included. */
function listOtherWorks(repository: Pick<WorkRepository, "listWorks">): Work[] {
  return [...allPages((offset) => repository.listWorks({ includeArchived: true, limit: PAGE, offset }))].filter((work) => work.medium !== "book");
}

function workContents(repository: Pick<WorkRepository, "getWorkContents">, work: Work): WorkContents {
  const contents = repository.getWorkContents(work.id);
  if (!contents || contents.work.revision !== work.revision) throw new Error(CHANGED);
  return contents;
}

/** Each link once, though both of its works list it. */
function listAllWorkLinks(repository: Pick<WorkRepository, "listWorkLinks" | "listLiveWorkLinks">, ids: readonly WorkId[]): WorkLink[] {
  // Every listed work is live, so the links between live works are exactly the ones they list, read once.
  if (repository.listLiveWorkLinks) return [...repository.listLiveWorkLinks()];
  const links = new Map<string, WorkLink>();
  for (const id of ids) {
    for (const link of allPages((offset) => repository.listWorkLinks(id, { limit: PAGE, offset }))) links.set(link.id, link);
  }
  return [...links.values()];
}

/** A whole-work reflection's tags and threads, when it has any. */
function membershipOf(repository: Pick<WorkRepository, "getNoteMembership">, workId: WorkId, noteId: BookContents["standaloneNotes"][number]["id"]): NoteMembership | undefined {
  const membership = repository.getNoteMembership(workId, noteId);
  return membership && (membership.tagIds.length > 0 || membership.threadIds.length > 0) ? membership : undefined;
}

export function createLibraryExport(
  repository: ExportRepository,
  exportedAt = new Date(),
): LibraryExportDocument {
  return repository.readSnapshot(() => {
    const books = repository.listBooks({ includeArchived: true }).map((book) => {
      const contents = repository.getBookContents(book.id);
      if (!contents || contents.book.revision !== book.revision) throw new Error(CHANGED);
      return contents;
    });
    const otherWorks = listOtherWorks(repository);
    const works = otherWorks.map((work) => workContents(repository, work));
    const everything = [
      ...books.map(({ book, standaloneNotes }) => ({ id: book.id, standaloneNotes })),
      ...works.map(({ work, standaloneNotes }) => ({ id: work.id, standaloneNotes })),
    ];
    const organizations = everything.map(({ id }) => {
      const organization = repository.getBookOrganization(id);
      if (!organization) throw new Error(CHANGED);
      return organization;
    });

    const threads = repository.listThreads();
    const document: LibraryExportDocument = {
      format: "leaflogue-library",
      formatVersion: 5,
      exportedAt: exportedAt.toISOString(),
      books,
      works,
      collections: repository.listCollections(),
      tags: repository.listTags(),
      organizations,
      readingStatusEvents: everything.flatMap(({ id }) => [...repository.iterateReadingStatusHistory(id)]),
      threads,
      threadHighlightMemberships: repository.listThreadHighlightMemberships(),
      dailySelections: repository.listDailySelections(),
      workLinks: listAllWorkLinks(repository, everything.map(({ id }) => id)),
      noteMemberships: everything.flatMap(({ id, standaloneNotes }) => standaloneNotes.flatMap((note) => membershipOf(repository, id, note.id) ?? [])),
      dailyMedia: { media: repository.getDailyMedia().media },
    };
    assertBookRevisionsUnchanged(repository, books.map(({ book }) => book));
    assertWorkRevisionsUnchanged(repository, otherWorks);
    assertThreadRevisionsUnchanged(repository, threads);
    return document;
  });
}

export function countLibraryExport(document: LibraryExportDocument): {
  readonly booksExported: number;
  readonly worksExported: number;
  readonly highlightsExported: number;
  readonly notesExported: number;
} {
  const all = [...document.books, ...document.works];
  return {
    booksExported: document.books.length,
    worksExported: document.works.length,
    highlightsExported: all.reduce((total, contents) => total + contents.highlights.length, 0),
    notesExported: all.reduce((total, contents) =>
      total + contents.standaloneNotes.length + contents.highlights.reduce((sum, highlight) => sum + highlight.notes.length, 0), 0),
  };
}

export function assertSafeExportDestination(path: string, liveLibraryPath: string): void {
  const destination = canonicalPath(path);
  const livePath = canonicalPath(liveLibraryPath);
  if ([livePath, `${livePath}-wal`, `${livePath}-shm`].includes(destination)) {
    throw new Error("Choose a location outside Leaflogue's live library");
  }
}

function canonicalPath(path: string): string {
  const resolved = resolve(path);
  try {
    return realpathSync(resolved);
  } catch {
    return join(realpathSync(dirname(resolved)), basename(resolved));
  }
}

export function writeLibraryExport(
  path: string,
  repository: ExportRepository,
  exportedAt = new Date(),
  byteLimit = MAX_EXPORT_BYTES,
): ReturnType<typeof countLibraryExport> {
  return repository.readSnapshot(() => writeLibraryExportSnapshot(path, repository, exportedAt, byteLimit));
}

function writeLibraryExportSnapshot(
  path: string,
  repository: Omit<ExportRepository, "readSnapshot">,
  exportedAt: Date,
  byteLimit: number,
): ReturnType<typeof countLibraryExport> {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  let descriptor: number | undefined;
  let bytesWritten = 0;
  const counts = { booksExported: 0, worksExported: 0, highlightsExported: 0, notesExported: 0 };
  try {
    descriptor = openSync(temporaryPath, "wx", 0o600);
    const writeChunk = (chunk: string): void => {
      bytesWritten += Buffer.byteLength(chunk, "utf8");
      if (bytesWritten > byteLimit) throw new Error("Library export exceeds the 256 MiB limit");
      writeFileSync(descriptor!, chunk, "utf8");
    };
    /** One book or work, its quotes and reflections, streamed a piece at a time. */
    const writeContents = (head: string, contents: Omit<BookContents, "book">): void => {
      writeChunk(`{${head},"highlights":[`);
      contents.highlights.forEach((highlight, highlightIndex) => {
        if (highlightIndex > 0) writeChunk(",");
        const { notes, ...highlightFields } = highlight;
        writeChunk(`${JSON.stringify(highlightFields).slice(0, -1)},"notes":[`);
        notes.forEach((note, noteIndex) => {
          if (noteIndex > 0) writeChunk(",");
          writeChunk(JSON.stringify(note));
          counts.notesExported += 1;
        });
        writeChunk("]}");
        counts.highlightsExported += 1;
      });
      writeChunk(`],"standaloneNotes":[`);
      contents.standaloneNotes.forEach((note, noteIndex) => {
        if (noteIndex > 0) writeChunk(",");
        writeChunk(JSON.stringify(note));
        counts.notesExported += 1;
      });
      writeChunk("]}");
    };
    // Whole-work reflections, kept by id so their tags and threads can follow.
    const everything: { readonly id: WorkId; readonly noteIds: readonly BookContents["standaloneNotes"][number]["id"][] }[] = [];

    writeChunk(`{"format":"leaflogue-library","formatVersion":5,"exportedAt":${JSON.stringify(exportedAt.toISOString())},"books":[`);
    const books = repository.listBooks({ includeArchived: true });
    const threads = repository.listThreads();
    books.forEach((book, bookIndex) => {
      const contents = repository.getBookContents(book.id);
      if (!contents) throw new Error(CHANGED);
      if (bookIndex > 0) writeChunk(",");
      writeContents(`"book":${JSON.stringify(contents.book)}`, contents);
      everything.push({ id: book.id, noteIds: contents.standaloneNotes.map(({ id }) => id) });
      counts.booksExported += 1;
    });
    writeChunk(`],"works":[`);
    const otherWorks = listOtherWorks(repository);
    otherWorks.forEach((work, workIndex) => {
      const contents = workContents(repository, work);
      if (workIndex > 0) writeChunk(",");
      writeContents(`"work":${JSON.stringify(contents.work)}`, contents);
      everything.push({ id: work.id, noteIds: contents.standaloneNotes.map(({ id }) => id) });
      counts.worksExported += 1;
    });
    writeChunk(`],"collections":${JSON.stringify(repository.listCollections())},"tags":${JSON.stringify(repository.listTags())},"organizations":[`);
    everything.forEach(({ id }, index) => {
      const organization = repository.getBookOrganization(id);
      if (!organization) throw new Error(CHANGED);
      if (index > 0) writeChunk(",");
      writeChunk(JSON.stringify(organization));
    });
    writeChunk(`],"readingStatusEvents":[`);
    let statusEventIndex = 0;
    everything.forEach(({ id }) => {
      for (const event of repository.iterateReadingStatusHistory(id)) {
        if (statusEventIndex > 0) writeChunk(",");
        writeChunk(JSON.stringify(event));
        statusEventIndex += 1;
      }
    });
    assertBookRevisionsUnchanged(repository, books);
    assertWorkRevisionsUnchanged(repository, otherWorks);
    const noteMemberships = everything.flatMap(({ id, noteIds }) => noteIds.flatMap((noteId) => membershipOf(repository, id, noteId) ?? []));
    writeChunk(`],"threads":${JSON.stringify(threads)},"threadHighlightMemberships":${JSON.stringify(repository.listThreadHighlightMemberships())},"dailySelections":${JSON.stringify(repository.listDailySelections())}`);
    writeChunk(`,"workLinks":${JSON.stringify(listAllWorkLinks(repository, everything.map(({ id }) => id)))},"noteMemberships":${JSON.stringify(noteMemberships)},"dailyMedia":${JSON.stringify({ media: repository.getDailyMedia().media })}}\n`);
    assertThreadRevisionsUnchanged(repository, threads);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporaryPath, path);
    return counts;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temporaryPath, { force: true });
  }
}

function assertThreadRevisionsUnchanged(
  repository: Pick<LibraryRepository, "listThreads">,
  threads: ReturnType<LibraryRepository["listThreads"]>,
): void {
  const final = repository.listThreads();
  if (final.length !== threads.length || final.some((thread, index) =>
    thread.id !== threads[index]?.id || thread.revision !== threads[index]?.revision)) {
    throw new Error(CHANGED);
  }
}

function assertBookRevisionsUnchanged(
  repository: Pick<LibraryRepository, "getBookContents">,
  books: ReturnType<LibraryRepository["listBooks"]>,
): void {
  for (const book of books) {
    if (repository.getBookContents(book.id)?.book.revision !== book.revision) {
      throw new Error(CHANGED);
    }
  }
}

function assertWorkRevisionsUnchanged(repository: Pick<WorkRepository, "getWorkContents">, works: readonly Work[]): void {
  for (const work of works) if (repository.getWorkContents(work.id)?.work.revision !== work.revision) throw new Error(CHANGED);
}
