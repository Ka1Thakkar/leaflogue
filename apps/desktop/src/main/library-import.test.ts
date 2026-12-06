import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { BookId, ImportBookSelection, LibraryExportDocument, WorkId } from "@leaflogue/contracts";
import { parseLeaflogueJson } from "@leaflogue/importers";
import { LocalLibrary, validateLibraryBackup } from "@leaflogue/storage";
import { createLibraryExport } from "./library-export";

/** A library with every medium, link, position, status, collection, tag and thread a reader can make. */
function fullLibrary(path = ":memory:"): LocalLibrary {
  const library = new LocalLibrary(path);
  const book = library.createBook({ title: "The Remains of the Day", authors: ["Kazuo Ishiguro"] });
  const bookQuote = library.createHighlight({ bookId: book.id, text: "What is the point of worrying oneself too much", sourceLocation: "Page 244", colour: "blue", noteMarkdown: "First thought" });
  library.createNote({ bookId: book.id, highlightId: bookQuote.id, markdown: "Second thought" });
  library.createNote({ bookId: book.id, markdown: "On dignity", origin: "ai" });
  const finished = library.setWorkReadingStatus({ id: book.id, status: "reading", expectedRevision: library.getWork(book.id)!.revision });
  library.setWorkReadingStatus({ id: book.id, status: "finished", expectedRevision: finished.work.revision });

  const film = library.createWork({ medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], releaseYear: 2023,
    details: { durationSeconds: 7440, credits: [{ role: "Cast", name: "Koji Yakusho", character: "Hirayama" }] } });
  const filmQuote = library.createHighlight({ bookId: film.id, text: "Next time is next time.", location: { version: 1, kind: "time", at: 5400, speaker: "Hirayama" } });
  const filmNote = library.createNote({ bookId: film.id, markdown: "About care." });
  library.pinQuote({ workId: film.id, highlightId: filmQuote.id, expectedRevision: library.getWork(film.id)!.revision });
  library.setWorkReadingStatus({ id: film.id, status: "finished", expectedRevision: library.getWork(film.id)!.revision });
  library.createWorkLink({ kind: "adaptation", fromWorkId: book.id, toWorkId: film.id });

  const show = library.createWork({ medium: "show", title: "Mushishi", releaseYear: 2005, details: { format: "anime", credits: [{ role: "Studio", name: "Artland" }] } });
  const episode = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "The Green Seat" }, season: 1, number: 1 });
  library.createHighlight({ bookId: episode.work.id, text: "A quiet line", location: { version: 1, kind: "scene", scene: "Opening" } });

  const album = library.createWork({ medium: "album", title: "Blue", authors: ["Joni Mitchell"], details: { credits: [{ role: "Producer", name: "Joni Mitchell" }] } });
  library.createContainedWork({ parentId: album.id, work: { medium: "recording", title: "River" }, disc: 1, position: 7 });
  library.createContainedWork({ parentId: album.id, work: { medium: "recording", title: "A Case of You" }, disc: 1, position: 8 });

  const game = library.createWork({ medium: "game", title: "Outer Wilds", details: { platforms: ["PC"] } });
  library.setBookArchived({ id: game.id, archived: true, expectedRevision: library.getWork(game.id)!.revision });

  const collection = library.createCollection({ name: "Keepers" });
  library.setBookCollectionMembership({ bookId: book.id, collectionId: collection.id, included: true });
  library.setBookCollectionMembership({ bookId: film.id as BookId, collectionId: collection.id, included: true });
  const tag = library.createTag({ name: "Revisit", color: "ochre" });
  library.setBookTagMembership({ bookId: film.id as BookId, tagId: tag.id, included: true });
  library.setHighlightTagMembership({ bookId: book.id, highlightId: bookQuote.id, tagId: tag.id, included: true });
  const thread = library.createThread({ name: "Service", description: "Work done with care" });
  const tagged = library.getBookContents(book.id)!.highlights[0]!;
  library.setHighlightThreadMembership({ bookId: book.id, highlightId: bookQuote.id, threadIds: [thread.id], expectedHighlightRevision: tagged.revision });
  library.setNoteMembership({ workId: film.id, noteId: filmNote.id, expectedRevision: filmNote.revision, tagIds: [tag.id], threadIds: [thread.id] });
  library.createThread({ name: "Empty for now" });
  library.setDailyMedia(["book", "film"], library.getDailyMedia().revision);
  return library;
}

function exported(library: LocalLibrary): LibraryExportDocument {
  return createLibraryExport(library);
}

/** The export without the moment it was made, which is all two exports of one library may differ by. */
function contentsOf(library: LocalLibrary): Omit<LibraryExportDocument, "exportedAt"> {
  return Object.fromEntries(Object.entries(exported(library)).filter(([key]) => key !== "exportedAt")) as Omit<LibraryExportDocument, "exportedAt">;
}

/**
 * The export with everything that legitimately differs between two libraries
 * removed: edit times and revision counters, and the daily picks, which are
 * per-library and not imported. Lists are sorted so order can't hide a loss.
 */
function comparable(document: LibraryExportDocument): unknown {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).filter(([key]) => !["updatedAt", "revision", "bookRevision"].includes(key)).map(([key, inner]) => [key, strip(inner)]));
    }
    return value;
  };
  return strip(Object.fromEntries(Object.entries(document).filter(([key]) => key !== "exportedAt" && key !== "dailySelections")));
}

function importInto(library: LocalLibrary, source: string, sourceId: string, selections?: readonly ImportBookSelection[]) {
  const preview = parseLeaflogueJson(source);
  const bookSelections = selections ?? library.reviewImportBooks(preview.document, "portable")
    .filter((match) => match.confident && match.candidates.length === 1)
    .map((match) => ({ providerRecordId: match.providerRecordId, bookId: match.candidates[0]!.bookId }));
  return library.importDocument({ ...preview, bookSelections, provider: "portable", source: { id: sourceId, name: "Leaflogue export" }, fileName: "library.json" });
}

describe("Leaflogue export import", () => {
  it("brings every medium back without loss: details, links, positions, writing, history and organisation", () => {
    const original = fullLibrary();
    const restored = new LocalLibrary(":memory:");
    try {
      const file = JSON.stringify(exported(original));
      const receipt = importInto(restored, file, randomUUID());
      expect(receipt).toMatchObject({ booksCreated: 8, booksReused: 0, highlightsCreated: 3, notesCreated: 4, conflictsCreated: 0 });
      expect(comparable(exported(restored))).toEqual(comparable(exported(original)));

      const show = restored.listWorks({ medium: "show" }).items[0]!;
      expect(show.details).toEqual({ format: "anime", credits: [{ role: "Studio", name: "Artland" }] });
      const album = restored.listWorks({ medium: "album" }).items[0]!;
      expect(restored.listWorkLinks(album.id).items.map(({ disc, position }) => [disc, position]).sort()).toEqual([[1, 7], [1, 8]]);
      const film = restored.listWorks({ medium: "film" }).items[0]!;
      expect(film).toMatchObject({ pinnedHighlightId: restored.getWorkContents(film.id)!.highlights[0]!.id, status: "finished" });
    } finally {
      original.close();
      restored.close();
    }
  });

  it("changes nothing when the same file is imported again, with the same source or another", () => {
    const original = fullLibrary();
    const restored = new LocalLibrary(":memory:");
    try {
      const file = JSON.stringify(exported(original));
      const sourceId = randomUUID();
      importInto(restored, file, sourceId);
      const once = contentsOf(restored);
      const pending = restored.countPendingSyncChanges();
      for (const id of [sourceId, randomUUID()]) {
        expect(importInto(restored, file, id)).toMatchObject({ booksCreated: 0, booksReused: 8, highlightsCreated: 0, notesCreated: 0, annotationsUpdated: 0 });
      }
      expect(contentsOf(restored)).toEqual(once);
      expect(restored.countPendingSyncChanges()).toBe(pending);
    } finally {
      original.close();
      restored.close();
    }
  });

  it("recognises its own records when an export goes back into the library it came from", () => {
    const original = fullLibrary();
    try {
      const before = contentsOf(original);
      const file = JSON.stringify(exported(original));
      expect(original.reviewImportBooks(parseLeaflogueJson(file).document, "portable").every((match) => match.confident)).toBe(true);
      expect(importInto(original, file, randomUUID())).toMatchObject({ booksCreated: 0, highlightsCreated: 0, notesCreated: 0 });
      expect(contentsOf(original)).toEqual(before);
    } finally {
      original.close();
    }
  });

  it("keeps a work deleted here deleted, and adds what is new beside what the reader already has", () => {
    const original = fullLibrary();
    const restored = new LocalLibrary(":memory:");
    try {
      const file = JSON.stringify(exported(original));
      importInto(restored, file, randomUUID());
      const game = restored.listWorks({ medium: "game", includeArchived: true }).items[0]!;
      restored.deleteBook({ id: game.id, expectedRevision: game.revision });
      const film = restored.listWorks({ medium: "film" }).items[0]!;
      const note = restored.getWorkContents(film.id)!.standaloneNotes[0]!;
      restored.updateNote({ id: note.id, bookId: film.id, expectedRevision: note.revision, markdown: "Edited here" });

      const later = fullLibrary();
      const extra = later.createWork({ medium: "film", title: "Columbus", releaseYear: 2017 });
      const merged = { ...exported(original), works: [...exported(original).works, later.getWorkContents(extra.id)!] };
      later.close();
      expect(importInto(restored, JSON.stringify(merged), randomUUID())).toMatchObject({ booksCreated: 1 });
      expect(restored.listWorks({ medium: "game", includeArchived: true }).items).toEqual([]);
      expect(restored.getWorkContents(film.id)!.standaloneNotes[0]!.markdown).toBe("Edited here");
      expect(restored.listWorks({ medium: "film" }).items.map(({ title }) => title).sort()).toEqual(["Columbus", "Perfect Days"]);
    } finally {
      original.close();
      restored.close();
    }
  });

  it("still imports a book-only export from before films, shows, music and games", () => {
    const bookId = "5a540f21-7f61-44d7-89a5-f1b4643ce26c";
    const quoteId = "77a0ecda-8fa0-413c-9738-577e8b2ec5cf";
    const collectionId = "30000000-0000-4000-8000-000000000000";
    const at = Date.parse("2025-03-01T10:00:00.000Z");
    const version4 = {
      format: "leaflogue-library", formatVersion: 4, exportedAt: "2025-03-02T10:00:00.000Z",
      books: [{
        book: { id: bookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "finished", completedOn: "2025-02-28", archived: false, createdAt: at, updatedAt: at, revision: 3, highlightCount: 1 },
        highlights: [{ id: quoteId, bookId, text: "The Beauty of the House is immeasurable", sourceLocation: "Page 5", createdAt: at, updatedAt: at, revision: 1,
          notes: [{ id: "8ad86070-a9f3-4f58-a760-dcd21b02fc38", bookId, highlightId: quoteId, markdown: "Kindness", origin: "reader", createdAt: at, updatedAt: at, revision: 1 }] }],
        standaloneNotes: [],
      }],
      collections: [{ id: collectionId, name: "Keepers", bookCount: 1, createdAt: at, updatedAt: at, revision: 1 }],
      tags: [], threads: [], threadHighlightMemberships: [], dailySelections: [],
      organizations: [{ bookId, collectionIds: [collectionId], tagIds: [], highlightTags: [] }],
      readingStatusEvents: [{ id: "50000000-0000-4000-8000-000000000000", bookId, status: "finished", source: "kobo", changedAt: at, completedOn: "2025-02-28", bookRevision: 3 }],
    };
    const library = new LocalLibrary(":memory:");
    try {
      expect(importInto(library, JSON.stringify(version4), randomUUID())).toMatchObject({ booksCreated: 1, highlightsCreated: 1, notesCreated: 1 });
      const book = library.getBook(bookId as BookId)!;
      expect(book).toMatchObject({ title: "Piranesi", status: "finished", completedOn: "2025-02-28", createdAt: at });
      expect(library.getBookContents(book.id)!.highlights[0]).toMatchObject({ id: quoteId, sourceLocation: "Page 5", notes: [{ markdown: "Kindness", origin: "reader" }] });
      expect(library.getBookOrganization(book.id)!.collectionIds).toEqual([collectionId]);
      expect(library.listReadingStatusHistory(book.id)).toMatchObject([{ status: "finished", source: "kobo", completedOn: "2025-02-28" }]);
    } finally {
      library.close();
    }
  });

  it("reuses a library's own collection, tag or thread with the same name instead of adding a second one", () => {
    const original = fullLibrary();
    const restored = new LocalLibrary(":memory:");
    try {
      const keepers = restored.createCollection({ name: "keepers" });
      importInto(restored, JSON.stringify(exported(original)), randomUUID());
      expect(restored.listCollections().map(({ id, bookCount }) => [id, bookCount])).toEqual([[keepers.id, 2]]);
    } finally {
      original.close();
      restored.close();
    }
  });

  it("asks before importing into a different work of the same title", () => {
    const original = fullLibrary();
    const other = new LocalLibrary(":memory:");
    try {
      const mine = other.createWork({ medium: "film", title: "Perfect Days", releaseYear: 2023 }) as { id: WorkId };
      const matches = other.reviewImportBooks(parseLeaflogueJson(JSON.stringify(exported(original))).document, "portable");
      const film = matches.find((match) => match.candidates.some(({ bookId }) => bookId === mine.id));
      expect(film).toMatchObject({ confident: true, candidates: [{ title: "Perfect Days", releaseYear: 2023 }] });
    } finally {
      original.close();
      other.close();
    }
  });
});

describe("backup and restore", () => {
  it("restores every medium exactly, and a restored library offers all of it to sync again", async () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-backup-test-"));
    const original = fullLibrary(join(directory, "library.sqlite"));
    try {
      const backup = join(directory, "backup.sqlite");
      await original.backupTo(backup);
      validateLibraryBackup(backup);
      const restored = new LocalLibrary(backup);
      try {
        restored.resetSyncStateAfterRestore();
        const after = contentsOf(restored);
        expect(after).toEqual(contentsOf(original));
        expect(after.works.map(({ work }) => work.medium).sort()).toEqual(["album", "episode", "film", "game", "recording", "recording", "show"]);
        restored.syncLedgerFor({ typedQuoteLocations: true, workMetadata: true, workLinks: true, reflectionMembership: true, librarySettings: true })
          .bootstrapSync({ generation: 1, afterSequence: 0 });
        const queued = new Set<string>();
        for (const change of restored.listPendingSyncChanges(1_000)) queued.add(change.entityType);
        expect([...queued]).toEqual(expect.arrayContaining(["book", "highlight", "note", "work-link", "setting", "collection", "tag", "thread"]));
      } finally {
        restored.close();
      }
    } finally {
      original.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
