import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { LocalLibrary, applyMigrations, latestSchemaVersion, migrations } from "./index";

describe("local works", () => {
  it("creates and reads a film without exposing it through book-only reads", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: " Arrival ", authors: ["Denis Villeneuve"], releaseYear: 2016 });
    expect(library.getWork(film.id)).toEqual(film);
    expect(film).toMatchObject({ medium: "film", title: "Arrival", status: "unread", revision: 1 });
    expect(library.getBook(film.id)).toBeUndefined();
    expect(library.listBooks()).toEqual([]);
    expect(library.listWorks({ medium: "film" }).items).toEqual([film]);
  });

  it("lists a film's own quotes, naming its medium, while the shared list stays with books", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const book = library.createBook({ title: "Story of Your Life", authors: ["Ted Chiang"] });
    library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation." });
    library.createHighlight({ bookId: book.id, text: "What made it possible for me to exercise freedom?" });
    expect(library.listHighlights({ bookId: film.id }).entries.map(({ text, medium }) => [text, medium]))
      .toEqual([["Language is the foundation of civilisation.", "film"]]);
    const shared = library.listHighlights({}).entries;
    expect(shared.map(({ bookTitle }) => bookTitle)).toEqual(["Story of Your Life"]);
    expect("medium" in shared[0]!).toBe(false);
  });

  it("lists quotes from every medium, or from one, when asked", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const album = library.createWork({ medium: "album", title: "Kid A" });
    const book = library.createBook({ title: "Story of Your Life", authors: [] });
    library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation." });
    library.createHighlight({ bookId: album.id, text: "Everything in its right place." });
    library.createHighlight({ bookId: book.id, text: "What made it possible?" });
    const titles = (medium: Parameters<typeof library.listHighlights>[0]["medium"]) =>
      library.listHighlights({ medium }).entries.map(({ bookTitle }) => bookTitle).sort();
    expect(titles("any")).toEqual(["Arrival", "Kid A", "Story of Your Life"]);
    expect(titles("album")).toEqual(["Kid A"]);
    expect(titles("book")).toEqual(["Story of Your Life"]);
    expect(() => library.listHighlights({ medium: "podcast" as never })).toThrow("Highlight medium is invalid");
  });

  it("lists reflections on whole works across the library, newest first, by medium or work", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival", authors: ["Denis Villeneuve"] });
    const book = library.createBook({ title: "Story of Your Life", authors: ["Ted Chiang"] });
    const quote = library.createHighlight({ bookId: book.id, text: "What made it possible?" });
    library.createNote({ bookId: book.id, highlightId: quote.id, markdown: "On a passage, so not here." });
    const older = library.createNote({ bookId: book.id, markdown: "The daughter's chapters hit harder on paper." });
    const newer = library.createNote({ bookId: film.id, markdown: "Second watch, knowing the ending." });
    const shown = (query: Parameters<typeof library.listReflections>[0]) => library.listReflections(query).entries.map(({ id }) => id).sort();
    expect(shown({ medium: "any" })).toEqual([older.id, newer.id].sort());
    expect(library.listReflections({ medium: "film" }).entries).toEqual([expect.objectContaining({ id: newer.id, bookTitle: "Arrival", authors: ["Denis Villeneuve"], medium: "film" })]);
    expect(shown({ medium: "any", bookId: book.id })).toEqual([older.id]);
    expect("medium" in library.listReflections({ medium: "book" }).entries[0]!).toBe(false);
    expect(library.listReflections({ medium: "any", limit: 1 }).hasMore).toBe(true);
    expect(() => library.listReflections({ limit: 101 })).toThrow("Reflection query is invalid");
  });

  it("finds a quote by its id alone, with its work, and not once it is deleted", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const quote = library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation." });
    expect(library.getQuote(quote.id)).toEqual({ id: quote.id, bookId: film.id, bookTitle: "Arrival", medium: "film", text: "Language is the foundation of civilisation.", revision: quote.revision });
    library.deleteHighlight({ id: quote.id, bookId: film.id, expectedRevision: quote.revision });
    expect(library.getQuote(quote.id)).toBeUndefined();
  });

  it("lists each quote with the moment or scene it was marked at", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const location = { version: 1, kind: "time", at: 3735, speaker: "Louise" } as const;
    library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilisation.", location });
    library.createHighlight({ bookId: film.id, text: "Unmarked." });
    const marks = Object.fromEntries(library.listHighlights({ bookId: film.id }).entries.map((quote) => [quote.text, quote.location]));
    expect(marks).toEqual({ "Language is the foundation of civilisation.": location, "Unmarked.": undefined });
  });
});

it("stores symmetric links once and enforces episode containment without merging writing", () => {
  using library = new LocalLibrary(":memory:");
  const show = library.createWork({ medium: "show", title: "Show" });
  const another = library.createWork({ medium: "show", title: "Another show" });
  const episode = library.createWork({ medium: "episode", title: "Pilot" });
  const link = library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 });
  expect(library.listWorkLinks(episode.id).items).toEqual([link]);
  expect(() => library.createWorkLink({ kind: "contains", fromWorkId: another.id, toWorkId: episode.id })).toThrow("one show");
  const related = library.createWorkLink({ kind: "same-story", fromWorkId: show.id, toWorkId: another.id });
  expect(related.fromWorkId < related.toWorkId).toBe(true);
  expect(() => library.createWorkLink({ kind: "same-story", fromWorkId: another.id, toWorkId: show.id })).toThrow("already linked");
  library.deleteWorkLink({ id: link.id, expectedRevision: link.revision });
  expect(library.listWorkLinks(episode.id).items).toEqual([]);
  expect(library.getWork(episode.id)).toMatchObject({ title: "Pilot", medium: "episode" });

  // A recording, unlike an episode, can appear on several albums.
  const song = library.createWork({ medium: "recording", title: "Song" });
  const album = library.createWork({ medium: "album", title: "Album" });
  const compilation = library.createWork({ medium: "album", title: "Compilation" });
  library.createWorkLink({ kind: "contains", fromWorkId: album.id, toWorkId: song.id });
  expect(library.createWorkLink({ kind: "contains", fromWorkId: compilation.id, toWorkId: song.id })).toMatchObject({ fromWorkId: compilation.id });
});

it("adds an episode to its show in one step, or not at all", () => {
  using library = new LocalLibrary(":memory:");
  const show = library.createWork({ medium: "show", title: "Mushishi" });
  const { work, link } = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "The Green Seat" }, season: 1, number: 1 });
  expect(work).toMatchObject({ medium: "episode", title: "The Green Seat" });
  expect(link).toMatchObject({ kind: "contains", fromWorkId: show.id, toWorkId: work.id, season: 1, number: 1 });
  expect(library.listWorkLinks(show.id).items).toEqual([link]);
  // A film holds no episodes: the link is refused, and so is the episode it would have made.
  const film = library.createWork({ medium: "film", title: "Perfect Days" });
  expect(() => library.createContainedWork({ parentId: film.id, work: { medium: "episode", title: "Orphan" }, season: 1, number: 1 })).toThrow();
  expect(library.listWorks({ medium: "episode" }).items.map(({ title }) => title)).toEqual(["The Green Seat"]);
});

it("refuses a second live book with the same ISBN-13, however it is created", () => {
  using library = new LocalLibrary(":memory:");
  library.createBook({ title: "Piranesi", isbn13: "9781635575637" });
  expect(() => library.createBook({ title: "Piranesi again", isbn13: "9781635575637" })).toThrow("already has that ISBN-13");
  expect(() => library.createWork({ medium: "book", title: "Piranesi again", isbn13: "9781635575637" })).toThrow("already has that ISBN-13");
  expect(library.listBooks().map(({ title }) => title)).toEqual(["Piranesi"]);
});

it("keeps other media's quotes out of the book passages list, as the web server does", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createBook({ title: "Piranesi" });
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const passage = library.createHighlight({ bookId: book.id, text: "The Beauty of the House is immeasurable." });
  library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilization." });
  expect(library.listHighlights({}).entries.map(({ id }) => id)).toEqual([passage.id]);
  expect(library.listHighlights({ search: "civilization" }).entries).toEqual([]);
});

it("uses the existing quote and reflection pipeline on films", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const quote = library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilization." });
  const reflection = library.createNote({ bookId: film.id, markdown: "A reflection about time." });
  const contents = library.getWorkContents(film.id)!;
  expect(contents.work.medium).toBe("film");
  expect(contents.highlights).toEqual([quote]);
  expect(contents.standaloneNotes).toEqual([reflection]);
  expect(library.getBookContents(film.id)).toBeUndefined();
});

it("pins one of a work's own live quotes to the top of the work, and shows nothing once it is gone", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const other = library.createWork({ medium: "film", title: "Past Lives" });
  const quote = library.createHighlight({ bookId: film.id, text: "Despite knowing the journey, I embrace it." });
  const elsewhere = library.createHighlight({ bookId: other.id, text: "In-yun." });

  const before = library.getWork(film.id)!.revision;
  const pinned = library.pinQuote({ workId: film.id, highlightId: quote.id, expectedRevision: before });
  expect(pinned).toMatchObject({ pinnedHighlightId: quote.id, revision: before + 1 });
  expect(library.getWork(film.id)?.pinnedHighlightId).toBe(quote.id);
  expect(() => library.pinQuote({ workId: film.id, highlightId: elsewhere.id, expectedRevision: pinned.revision })).toThrow("That quote is not in this work");
  expect(() => library.pinQuote({ workId: film.id, highlightId: quote.id, expectedRevision: before })).toThrow("changed elsewhere");

  library.deleteHighlight({ id: quote.id, bookId: film.id, expectedRevision: quote.revision });
  expect(library.getWork(film.id)?.pinnedHighlightId).toBeUndefined();

  const unpinned = library.pinQuote({ workId: film.id, highlightId: null, expectedRevision: library.getWork(film.id)!.revision });
  expect(unpinned.pinnedHighlightId).toBeUndefined();
});

it("adds a standalone reflection to tags and threads with optimistic revisions", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const note = library.createNote({ bookId: film.id, markdown: "Time and language." });
  const tag = library.createTag({ name: "Language" });
  const thread = library.createThread({ name: "Time" });
  const saved = library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision,
    tagIds: [tag.id], threadIds: [thread.id] });
  expect(saved).toMatchObject({ noteId: note.id, revision: note.revision + 1, tagIds: [tag.id], threadIds: [thread.id] });
  expect(library.getNoteMembership(film.id, note.id)).toEqual(saved);
  expect(() => library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [], threadIds: [] }))
    .toThrow("changed elsewhere");
  expect(library.getWorkContents(film.id)!.standaloneNotes[0]!.markdown).toBe("Time and language.");
});

it("round-trips typed quote locations without replacing legacy book anchors", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const quote = library.createHighlight({ bookId: film.id, text: "A line", location: { kind: "time", version: 1, at: 12.5, speaker: " Louise " } });
  expect(quote.location).toEqual({ kind: "time", version: 1, at: 12.5, speaker: "Louise" });
  const edited = library.updateHighlight({ bookId: film.id, id: quote.id, expectedRevision: quote.revision, text: "Edited line" });
  expect(edited.location).toEqual(quote.location);
  expect(() => library.createHighlight({ bookId: film.id, text: "Bad location", location: { kind: "page", version: 1, page: 2 } }))
    .toThrow("location");
  expect(library.getWorkContents(film.id)!.highlights).toHaveLength(1);
  const book = library.createBook({ title: "Book" });
  expect(library.createHighlight({ bookId: book.id, text: "Book line", sourceLocation: "Chapter 2 · 42%" }).sourceLocation).toBe("Chapter 2 · 42%");
});

it("edits work metadata and status through the shared revision rules", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const edited = library.updateWorkMetadata({ id: film.id, medium: "film", title: "Arrival (2016)", expectedRevision: film.revision });
  expect(edited).toMatchObject({ title: "Arrival (2016)", revision: 2 });
  const changed = library.setWorkReadingStatus({ id: film.id, expectedRevision: edited.revision, status: "finished" });
  expect(changed.work).toMatchObject({ status: "finished", revision: 3 });
  expect(library.listReadingStatusHistory(film.id)[0]!.status).toBe("finished");
  expect(() => library.setWorkReadingStatus({ id: film.id, expectedRevision: changed.work.revision, status: "reading" })).toThrow("status");
  expect(() => library.updateWorkMetadata({ medium: "film", title: "Stale", id: film.id, expectedRevision: film.revision })).toThrow("changed elsewhere");
});

it("does not re-normalize existing book metadata to edit its writing", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createBook({ title: "A".repeat(1001) });
  expect(library.getWork(book.id)!.title).toBe(book.title);
  expect(library.createHighlight({ bookId: book.id, text: "A retained passage" }).text).toBe("A retained passage");
});

it("tombstones links when an archived work is permanently deleted", () => {
  using library = new LocalLibrary(":memory:");
  library.bootstrapSync({ generation: 1, afterSequence: 0 });
  const book = library.createBook({ title: "Book" });
  const film = library.createWork({ medium: "film", title: "Film" });
  const link = library.createWorkLink({ kind: "adaptation", fromWorkId: film.id, toWorkId: book.id });
  const archived = library.setBookArchived({ id: film.id, archived: true, expectedRevision: film.revision });
  library.deleteBook({ id: film.id, expectedRevision: archived.revision });
  expect(library.getWork(film.id)).toBeUndefined();
  expect(library.listWorkLinks(book.id).items).toEqual([]);
  expect(library.listPendingSyncChanges().filter(({ entityId }) => entityId === link.id).at(-1)!.operation).toBe("tombstone");
});

it("deletes a show's episodes with it, but keeps an album's songs", () => {
  using library = new LocalLibrary(":memory:");
  library.bootstrapSync({ generation: 1, afterSequence: 0 });
  const show = library.createWork({ medium: "show", title: "Mushishi" });
  const { work: episode } = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "The Green Seat" }, season: 1, number: 1 });
  const album = library.createWork({ medium: "album", title: "Kid A" });
  const { work: song } = library.createContainedWork({ parentId: album.id, work: { medium: "recording", title: "Idioteque" }, disc: 1, position: 8 });
  for (const work of [show, album]) {
    const archived = library.setBookArchived({ id: work.id, archived: true, expectedRevision: library.getWork(work.id)!.revision });
    library.deleteBook({ id: work.id, expectedRevision: archived.revision });
  }
  expect(library.getWork(episode.id)).toBeUndefined();
  expect(library.listPendingSyncChanges().some(({ entityId, operation }) => entityId === episode.id && operation === "tombstone")).toBe(true);
  expect(library.getWork(song.id)?.title).toBe("Idioteque");
});

it("gives a film's daily pick its medium and the moment it was marked", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  library.createHighlight({ bookId: film.id, text: "A line", location: { kind: "time", version: 1, at: 12.5 } });
  library.setDailyMedia(["film"], 0);
  const daily = library.ensureDailyHighlight({ timezone: "UTC" });
  expect(daily?.passage).toMatchObject({ medium: "film", location: { kind: "time", version: 1, at: 12.5 } });
});

it("lists every work, and every live contains link, in one read each", () => {
  using library = new LocalLibrary(":memory:");
  const show = library.createWork({ medium: "show", title: "Mushishi" });
  const { work: episode, link } = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "The Green Seat" }, season: 1, number: 1 });
  const film = library.createWork({ medium: "film", title: "Arrival" });
  library.createWorkLink({ fromWorkId: film.id, toWorkId: show.id, kind: "same-story" });
  library.setBookArchived({ id: film.id, archived: true, expectedRevision: library.getWork(film.id)!.revision });

  expect(library.listAllWorks().map(({ id }) => id).sort()).toEqual([show.id, episode.id].sort());
  expect(library.listAllWorks({ includeArchived: true })).toHaveLength(3);
  expect(library.listAllWorks({ medium: "episode" }).map(({ id }) => id)).toEqual([episode.id]);
  expect(library.listContainsLinks().map(({ id }) => id)).toEqual([link.id]);
  expect(library.getWorks([film.id, episode.id]).map(({ id }) => id).sort()).toEqual([film.id, episode.id].sort());
});

it("keeps multimedia queued instead of projecting it into the old book-only protocol", () => {
  using library = new LocalLibrary(":memory:");
  library.createWork({ medium: "film", title: "Arrival" });
  library.setDailyMedia(["film"], 0);
  const pending = library.countPendingSyncChanges();
  // Refused before anything is queued, so the library can still connect after the upgrade.
  expect(() => library.syncLedgerFor({ workMetadata: true }).bootstrapSync({ generation: 1, afterSequence: 0 })).toThrow("Multimedia sync requires");
  const state = library.getSyncState();
  expect(() => library.bootstrapSync({ generation: 1, afterSequence: 0 })).toThrow("Multimedia sync requires");
  expect(library.getSyncState()).toEqual(state);
  expect(() => library.resolvePendingSyncChanges(100)).toThrow("Multimedia sync requires");
  expect(library.countPendingSyncChanges()).toBe(pending);
});

describe("work metadata sync (provider confirmed)", () => {
  const capable = { typedQuoteLocations: true, workMetadata: true } as const;
  const remoteDevice = "d0000000-0000-4000-8000-0000000000aa";
  const cursor = (afterSequence: number) => ({ generation: 1, afterSequence });
  const filmRoot = (id: string, deviceRevision: number, work: unknown) => ({
    entityType: "book", operation: "upsert", deviceId: remoteDevice, deviceRevision, collectionIds: [], tagIds: [],
    book: { id, title: "Arrival", authors: ["Denis Villeneuve"], status: "finished", completedOn: "2026-11-18", archived: false,
      createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 },
    ...(work === undefined ? {} : { work }),
  }) as never;

  it("sends a film's medium, release year and details instead of holding it back", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival", releaseYear: 2016, details: { durationSeconds: 6_960 } });
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const root = ledger.resolvePendingSyncChanges(100).changes.find(({ change }) => change.entityType === "book")?.change;
    expect(root).toMatchObject({ operation: "upsert", book: { id: film.id, title: "Arrival" },
      work: { medium: "film", releaseYear: 2016, details: { durationSeconds: 6_960 } } });
    expect(() => library.resolvePendingSyncChanges(100)).toThrow("Multimedia sync requires");
  });

  it("sends and applies a film quote's time location, checked against the film's medium", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const at = { version: 1, kind: "time", at: 754, speaker: "Louise" } as const;
    const quote = library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilization.", location: at });
    const sent = ledger.resolvePendingSyncChanges(100).changes.find(({ change }) => change.entityType === "highlight")?.change;
    expect(sent).toMatchObject({ highlight: { id: quote.id, location: at } });

    const incoming = { ...sent!, deviceId: remoteDevice, deviceRevision: 9,
      highlight: { ...(sent as { highlight: object }).highlight, location: { version: 1, kind: "time", at: 800 } } } as never;
    expect(ledger.applyIncomingSyncedChange({ change: incoming, sequence: 1, expectedCursor: cursor(0), nextCursor: cursor(1) })).toBe("applied");
    expect(library.getWorkContents(film.id)?.highlights).toEqual([expect.objectContaining({ id: quote.id, location: { version: 1, kind: "time", at: 800 } })]);
  });

  it("sends a pinned quote with its work, and shows another device's pin once that quote arrives", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const quote = library.createHighlight({ bookId: film.id, text: "Despite knowing the journey, I embrace it." });
    library.pinQuote({ workId: film.id, highlightId: quote.id, expectedRevision: library.getWork(film.id)!.revision });
    const root = ledger.resolvePendingSyncChanges(100).changes.find(({ change }) => change.entityType === "book")?.change;
    expect(root).toMatchObject({ work: { medium: "film", pinnedHighlightId: quote.id } });

    using replica = new LocalLibrary(":memory:");
    const replicaLedger = replica.syncLedgerFor(capable);
    replicaLedger.bootstrapSync(cursor(0));
    const id = "f0000000-0000-4000-8000-0000000000bb";
    const pin = "a0000000-0000-4000-8000-0000000000bb";
    expect(replicaLedger.applyIncomingSyncedChange({ change: filmRoot(id, 1, { medium: "film", details: {}, pinnedHighlightId: pin }), sequence: 1, expectedCursor: cursor(0), nextCursor: cursor(1) }))
      .toBe("applied");
    expect(replica.getWork(id as never)?.pinnedHighlightId).toBeUndefined();
    const highlight = { entityType: "highlight", operation: "upsert", deviceId: remoteDevice, deviceRevision: 2, tagIds: [],
      highlight: { id: pin, bookId: id, text: "Despite knowing the journey, I embrace it.", archived: false, createdAt: 2, updatedAt: 2, revision: 1 } } as never;
    expect(replicaLedger.applyIncomingSyncedChange({ change: highlight, sequence: 2, expectedCursor: cursor(1), nextCursor: cursor(2) })).toBe("applied");
    expect(replica.getWork(id as never)?.pinnedHighlightId).toBe(pin);
  });

  it("applies an incoming film, and refuses it on a ledger whose provider cannot store work metadata", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const id = "f0000000-0000-4000-8000-0000000000aa";
    const film = { medium: "film", releaseYear: 2016, details: { durationSeconds: 6_960 } };
    expect(ledger.applyIncomingSyncedChange({ change: filmRoot(id, 1, film), sequence: 1, expectedCursor: cursor(0), nextCursor: cursor(1) }))
      .toBe("applied");
    expect(library.getWork(id as never)).toMatchObject({ medium: "film", title: "Arrival", releaseYear: 2016,
      details: { durationSeconds: 6_960 }, status: "finished" });
    expect(library.getBook(id as never)).toBeUndefined();

    using older = new LocalLibrary(":memory:");
    const legacy = older.syncLedgerFor({ typedQuoteLocations: true });
    legacy.bootstrapSync(cursor(0));
    expect(() => legacy.applyIncomingSyncedChange({ change: filmRoot(id, 1, film), sequence: 1, expectedCursor: cursor(0), nextCursor: cursor(1) }))
      .toThrow(/coordinated backend and client upgrade/);
  });

  it("applies another device's medium change, clearing what the new medium cannot hold without losing local edits", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor({ ...capable, workLinks: true });
    ledger.bootstrapSync(cursor(0));
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const quote = library.createHighlight({ bookId: film.id, text: "A line", location: { version: 1, kind: "time", at: 754 } });
    const edited = library.updateHighlight({ id: quote.id, bookId: film.id, expectedRevision: quote.revision, text: "A line, edited offline" });
    const show = library.createWork({ medium: "show", title: "Severance" });
    const episode = library.createWork({ medium: "episode", title: "Pilot" });
    library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id });

    // The film becomes a book: a time location means nothing in a book.
    expect(ledger.applyIncomingSyncedChange({ change: filmRoot(film.id, 9, undefined), sequence: 1,
      expectedCursor: cursor(0), nextCursor: cursor(1) })).toBe("applied");
    expect(library.getWork(film.id)).toMatchObject({ medium: "book" });
    const [kept] = library.getWorkContents(film.id)!.highlights;
    expect(kept).toMatchObject({ id: quote.id, text: "A line, edited offline", revision: edited.revision });
    expect(kept).not.toHaveProperty("location");
    const outgoing = ledger.resolvePendingSyncChanges(100).changes.find(({ change }) => change.entityType === "highlight")?.change;
    expect(outgoing).toMatchObject({ highlight: { id: quote.id, text: "A line, edited offline" } });

    // The show becomes a film, which cannot contain an episode.
    expect(ledger.applyIncomingSyncedChange({ change: filmRoot(show.id, 9, { medium: "film", details: {} }), sequence: 2,
      expectedCursor: cursor(1), nextCursor: cursor(2) })).toBe("applied");
    expect(library.listWorkLinks(episode.id).items).toEqual([]);
  });
});

describe("library setting sync (provider confirmed)", () => {
  const capable = { librarySettings: true } as const;
  const cursor = (afterSequence: number) => ({ generation: 1, afterSequence });

  it("sends the daily-media choice as one library setting every device shares", () => {
    using library = new LocalLibrary(":memory:");
    const chosen = library.setDailyMedia(["film", "book"], 0);
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const sent = ledger.resolvePendingSyncChanges(100).changes.map(({ change }) => change);
    expect(sent).toEqual([expect.objectContaining({ entityType: "setting", operation: "upsert", deviceRevision: chosen.revision,
      setting: expect.objectContaining({ key: "daily.media", value: ["book", "film"], revision: chosen.revision }) })]);
    expect(() => library.syncLedgerFor({}).resolvePendingSyncChanges(100)).toThrow("Multimedia sync requires");
  });

  it("adopts another device's daily-media choice and refuses settings it does not know", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const setting = (key: string, id: string, value: unknown) => ({ entityType: "setting", operation: "upsert",
      deviceId: "d0000000-0000-4000-8000-0000000000aa", deviceRevision: 3,
      setting: { id, key, value, createdAt: 1, updatedAt: 1, revision: 3 } }) as never;
    const id = "785ca8aa-f932-4861-8c2f-5c600575e904";
    expect(ledger.applyIncomingSyncedChange({ change: setting("daily.media", id, ["film"]), sequence: 1,
      expectedCursor: cursor(0), nextCursor: cursor(1) })).toBe("applied");
    expect(library.getDailyMedia()).toEqual({ media: ["film"], revision: 3 });

    expect(() => ledger.applyIncomingSyncedChange({ change: setting("ai.key", id, "secret"), sequence: 2,
      expectedCursor: cursor(1), nextCursor: cursor(2) })).toThrow("invalid");
    expect(() => ledger.applyIncomingSyncedChange({ change: setting("daily.media", "a0000000-0000-4000-8000-000000000001", ["book"]),
      sequence: 2, expectedCursor: cursor(1), nextCursor: cursor(2) })).toThrow("invalid");
    expect(library.getDailyMedia().media).toEqual(["film"]);
  });
});

describe("reflection membership sync (provider confirmed)", () => {
  const capable = { typedQuoteLocations: true, workMetadata: true, workLinks: true, reflectionMembership: true } as const;
  const cursor = (afterSequence: number) => ({ generation: 1, afterSequence });

  it("sends a reflection's tags and threads with its writing", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const note = library.createNote({ bookId: film.id, markdown: "Language shapes time." });
    const tag = library.createTag({ name: "Language" });
    const thread = library.createThread({ name: "Time" });
    library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [tag.id], threadIds: [thread.id] });
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const sent = ledger.resolvePendingSyncChanges(100).changes.map(({ change }) => change);
    expect(sent.find(({ entityType }) => entityType === "note")).toMatchObject({ operation: "upsert",
      note: { id: note.id, markdown: "Language shapes time." }, tagIds: [tag.id], threadIds: [thread.id] });
    expect(() => library.syncLedgerFor({ ...capable, reflectionMembership: false }).resolvePendingSyncChanges(100))
      .toThrow("Multimedia sync requires");
  });

  it("applies an incoming reflection's tags and threads, and keeps them when a payload carries none", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const tag = library.createTag({ name: "Language" });
    const thread = library.createThread({ name: "Time" });
    const noteId = "a0000000-0000-4000-8000-0000000000b1";
    const reflection = (deviceRevision: number, membership: object) => ({
      entityType: "note", operation: "upsert", deviceId: "d0000000-0000-4000-8000-0000000000aa", deviceRevision,
      note: { id: noteId, bookId: film.id, markdown: "Language shapes time.", origin: "reader", createdAt: 1, updatedAt: 1, revision: deviceRevision },
      ...membership,
    }) as never;
    expect(ledger.applyIncomingSyncedChange({ change: reflection(1, { tagIds: [tag.id], threadIds: [thread.id] }),
      sequence: 1, expectedCursor: cursor(0), nextCursor: cursor(1) })).toBe("applied");
    expect(library.getNoteMembership(film.id, noteId as never)).toMatchObject({ tagIds: [tag.id], threadIds: [thread.id] });

    expect(ledger.applyIncomingSyncedChange({ change: reflection(2, {}), sequence: 2, expectedCursor: cursor(1), nextCursor: cursor(2) }))
      .toBe("applied");
    expect(library.getNoteMembership(film.id, noteId as never)).toMatchObject({ tagIds: [tag.id], threadIds: [thread.id] });

    expect(ledger.applyIncomingSyncedChange({ change: reflection(3, { tagIds: [], threadIds: [] }), sequence: 3,
      expectedCursor: cursor(2), nextCursor: cursor(3) })).toBe("applied");
    expect(library.getNoteMembership(film.id, noteId as never)).toMatchObject({ tagIds: [], threadIds: [] });
  });

  it("edits a received reflection or link with a revision above the sender's, so the edit cannot tie and lose", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(capable);
    ledger.bootstrapSync(cursor(0));
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const story = library.createWork({ medium: "book", title: "Story of Your Life" });
    const tag = library.createTag({ name: "Language" });
    const noteId = "a0000000-0000-4000-8000-0000000000b2";
    const linkId = "a0000000-0000-4000-8000-0000000000b3";
    const sender = "d0000000-0000-4000-8000-0000000000aa";
    ledger.applyIncomingSyncedChange({ sequence: 1, expectedCursor: cursor(0), nextCursor: cursor(1), change: {
      entityType: "note", operation: "upsert", deviceId: sender, deviceRevision: 5, tagIds: [], threadIds: [],
      note: { id: noteId, bookId: film.id, markdown: "Received", origin: "reader", createdAt: 1, updatedAt: 1, revision: 5 } } as never });
    ledger.applyIncomingSyncedChange({ sequence: 2, expectedCursor: cursor(1), nextCursor: cursor(2), change: {
      entityType: "work-link", operation: "upsert", deviceId: sender, deviceRevision: 4,
      link: { id: linkId, kind: "adaptation", fromWorkId: story.id, toWorkId: film.id, createdAt: 1, updatedAt: 1, revision: 4 } } as never });

    const note = library.getNoteMembership(film.id, noteId as never)!;
    library.setNoteMembership({ workId: film.id, noteId: noteId as never, expectedRevision: note.revision, tagIds: [tag.id], threadIds: [] });
    const link = library.listWorkLinks(film.id).items[0]!;
    library.deleteWorkLink({ id: link.id, expectedRevision: link.revision });
    const sent = ledger.resolvePendingSyncChanges(100).changes.map(({ change }) => change);
    expect(sent.find(({ entityType }) => entityType === "note")?.deviceRevision).toBeGreaterThan(5);
    expect(sent.find(({ entityType }) => entityType === "work-link")?.deviceRevision).toBeGreaterThan(4);
  });
});

describe("work link sync (provider confirmed)", () => {
  const linked = { typedQuoteLocations: true, workMetadata: true, workLinks: true } as const;
  const remoteDevice = "d0000000-0000-4000-8000-0000000000aa";
  const cursor = (afterSequence: number) => ({ generation: 1, afterSequence });
  const remoteLink = (link: Record<string, unknown>, deviceRevision = 1) => ({
    entityType: "work-link", operation: "upsert", deviceId: remoteDevice, deviceRevision,
    link: { createdAt: 1, updatedAt: 1, revision: deviceRevision, ...link },
  }) as never;
  const connect = (library: LocalLibrary) => {
    const ledger = library.syncLedgerFor(linked);
    ledger.bootstrapSync(cursor(0));
    let sequence = 0;
    const apply = (change: never) => {
      const outcome = ledger.applyIncomingSyncedChange({ change, sequence: sequence + 1, expectedCursor: cursor(sequence), nextCursor: cursor(sequence + 1) });
      sequence += 1;
      return outcome;
    };
    return { ledger, apply };
  };

  it("sends a link after both works it joins, and its deletion as a tombstone", () => {
    using library = new LocalLibrary(":memory:");
    const story = library.createWork({ medium: "book", title: "Story of Your Life" });
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const link = library.createWorkLink({ kind: "adaptation", fromWorkId: story.id, toWorkId: film.id });
    const ledger = library.syncLedgerFor(linked);
    ledger.bootstrapSync(cursor(0));
    const sent = ledger.resolvePendingSyncChanges(100).changes.map(({ change }) => change);
    expect(sent.map(({ entityType }) => entityType)).toEqual(["book", "book", "work-link"]);
    expect(sent.at(-1)).toMatchObject({ operation: "upsert", deviceRevision: 1,
      link: { id: link.id, kind: "adaptation", fromWorkId: story.id, toWorkId: film.id, revision: 1 } });
    expect(() => library.syncLedgerFor({ ...linked, workLinks: false }).resolvePendingSyncChanges(100)).toThrow("Multimedia sync requires");

    library.deleteWorkLink({ id: link.id, expectedRevision: link.revision });
    expect(ledger.resolvePendingSyncChanges(100).changes.at(-1)?.change).toEqual({ entityType: "work-link", operation: "tombstone",
      deviceId: library.getSyncState().deviceId, deviceRevision: 2, entityId: link.id });
  });

  it("brings an unsent work ahead of a link that joins it", () => {
    using library = new LocalLibrary(":memory:");
    const ledger = library.syncLedgerFor(linked);
    ledger.bootstrapSync(cursor(0));
    const show = library.createWork({ medium: "show", title: "Severance" });
    const episode = library.createWork({ medium: "episode", title: "Good News About Hell" });
    const pending = ledger.resolvePendingSyncChanges(100);
    const entries = pending.changes.flatMap((change) => change.entries);
    ledger.acknowledgeSyncChanges(entries, { operationIds: entries.map((entry) => `${entry.deviceId}:${entry.sequence}`) });
    library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 });
    library.updateWorkMetadata({ id: episode.id, expectedRevision: episode.revision, medium: "episode", title: "Good News About Hell (Pilot)" });
    // The page holds only the link; the episode's newer state is outside it and must travel first.
    const batch = ledger.resolvePendingSyncChanges(1);
    expect(batch.changes.map(({ change }) => change.entityType)).toEqual(["book", "work-link"]);
    expect(batch.changes[0]?.change).toMatchObject({ book: { id: episode.id, title: "Good News About Hell (Pilot)" } });
  });

  it("applies an incoming link, waits for works it has not seen, and drops one whose work was deleted", () => {
    using library = new LocalLibrary(":memory:");
    const { apply } = connect(library);
    const show = library.createWork({ medium: "show", title: "Severance" });
    const episode = library.createWork({ medium: "episode", title: "Pilot" });
    const id = "a0000000-0000-4000-8000-0000000000a1";
    expect(apply(remoteLink({ id, kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 }))).toBe("applied");
    expect(library.listWorkLinks(show.id).items).toEqual([expect.objectContaining({ id, kind: "contains", season: 1, number: 1 })]);

    const unseen = "b0000000-0000-4000-8000-0000000000b1";
    expect(() => apply(remoteLink({ id: "a0000000-0000-4000-8000-0000000000a2", kind: "sequel", fromWorkId: show.id, toWorkId: unseen })))
      .toThrow(/parent no longer exists/);
    expect(library.getSyncState().remoteCursor).toEqual(cursor(1));

    const film = library.createWork({ medium: "film", title: "Arrival" });
    const archived = library.setBookArchived({ id: film.id, archived: true, expectedRevision: film.revision });
    library.deleteBook({ id: film.id, expectedRevision: archived.revision });
    expect(apply(remoteLink({ id: "a0000000-0000-4000-8000-0000000000a3", kind: "same-story",
      fromWorkId: show.id < film.id ? show.id : film.id, toWorkId: show.id < film.id ? film.id : show.id }))).toBe("superseded");
    expect(library.listWorkLinks(show.id).items).toHaveLength(1);
  });

  it("keeps the earlier of two links made offline for the same works, whichever arrives first", () => {
    using library = new LocalLibrary(":memory:");
    const { ledger, apply } = connect(library);
    const story = library.createWork({ medium: "book", title: "Story of Your Life" });
    const film = library.createWork({ medium: "film", title: "Arrival" });
    const local = library.createWorkLink({ kind: "adaptation", fromWorkId: story.id, toWorkId: film.id });
    const later = "c0000000-0000-4000-8000-0000000000c1";
    expect(apply(remoteLink({ id: later, kind: "adaptation", fromWorkId: story.id, toWorkId: film.id,
      createdAt: local.createdAt + 1, updatedAt: local.createdAt + 1 }))).toBe("applied");
    expect(library.listWorkLinks(story.id).items.map(({ id }) => id)).toEqual([local.id]);

    const earlier = "c0000000-0000-4000-8000-0000000000c2";
    expect(apply(remoteLink({ id: earlier, kind: "adaptation", fromWorkId: story.id, toWorkId: film.id }))).toBe("applied");
    expect(library.listWorkLinks(story.id).items.map(({ id }) => id)).toEqual([earlier]);
    const pending = ledger.resolvePendingSyncChanges(100);
    expect(pending.changes.some(({ change }) => change.entityType === "work-link")).toBe(false);
    expect(pending.superseded.some(({ entityId }) => entityId === local.id)).toBe(true);
  });

  it("keeps an episode in one show when two devices filed it under different shows", () => {
    using library = new LocalLibrary(":memory:");
    const { apply } = connect(library);
    const first = library.createWork({ medium: "show", title: "First" });
    const second = library.createWork({ medium: "show", title: "Second" });
    const episode = library.createWork({ medium: "episode", title: "Pilot" });
    const local = library.createWorkLink({ kind: "contains", fromWorkId: first.id, toWorkId: episode.id });
    const earlier = "e0000000-0000-4000-8000-0000000000e1";
    expect(apply(remoteLink({ id: earlier, kind: "contains", fromWorkId: second.id, toWorkId: episode.id }))).toBe("applied");
    expect(library.listWorkLinks(episode.id).items.map(({ id }) => id)).toEqual([earlier]);
    expect(library.listWorkLinks(first.id).items.map(({ id }) => id)).not.toContain(local.id);
  });
});

it("edits a link's occurrence with a stable identity and rejects stale edits", () => {
  using library = new LocalLibrary(":memory:");
  const album = library.createWork({ medium: "album", title: "Album" });
  const song = library.createWork({ medium: "recording", title: "Song" });
  const link = library.createWorkLink({ kind: "contains", fromWorkId: album.id, toWorkId: song.id, position: 1 });
  const edited = library.updateWorkLink({ ...link, expectedRevision: link.revision, position: 2 });
  expect(edited).toMatchObject({ id: link.id, position: 2, revision: 2 });
  expect(() => library.updateWorkLink({ ...link, expectedRevision: link.revision, position: 3 })).toThrow("changed elsewhere");
  expect(library.listWorkLinks(album.id).items).toEqual([edited]);
});

it("rolls back invalid membership changes and cleans up deleted containers", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const note = library.createNote({ bookId: film.id, markdown: "A reflection" });
  const tag = library.createTag({ name: "Tag" });
  const thread = library.createThread({ name: "Thread" });
  const otherNote = library.createNote({ bookId: film.id, markdown: "Other" });
  const saved = library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [tag.id], threadIds: [thread.id] });
  expect(library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: saved.revision, tagIds: [tag.id], threadIds: [thread.id] })).toEqual(saved);
  expect(() => library.setNoteMembership({ workId: film.id, noteId: otherNote.id, expectedRevision: otherNote.revision,
    tagIds: [tag.id], threadIds: ["00000000-0000-4000-8000-000000000001" as typeof thread.id] })).toThrow("no longer exists");
  expect(library.getNoteMembership(film.id, otherNote.id)).toMatchObject({ revision: otherNote.revision, tagIds: [], threadIds: [] });
  library.deleteTag({ id: tag.id, expectedRevision: library.listTags().find(({ id }) => id === tag.id)!.revision });
  library.deleteThread({ id: thread.id, expectedRevision: library.listThreads().find(({ id }) => id === thread.id)!.revision });
  expect(library.getNoteMembership(film.id, note.id)).toMatchObject({ revision: saved.revision + 2, tagIds: [], threadIds: [] });
});

it("rejects attaching a quote's own note as a standalone reflection", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const quote = library.createHighlight({ bookId: film.id, text: "A line", noteMarkdown: "An attached note" });
  const note = quote.notes[0]!;
  expect(() => library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [], threadIds: [] }))
    .toThrow("no longer exists");
});

it("keeps work metadata and writing across a durable reopen", () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-works-"));
  const path = join(directory, "library.sqlite");
  try {
    let id: import("@leaflogue/contracts").WorkId;
    {
      using library = new LocalLibrary(path);
      const work = library.createWork({ medium: "game", title: "Hades", details: { platforms: ["PC"] } });
      id = work.id;
      library.createHighlight({ bookId: id, text: "A line", location: { version: 1, kind: "scene", scene: "The House" } });
      library.createNote({ bookId: id, markdown: "A reflection" });
    }
    using reopened = new LocalLibrary(path);
    expect(reopened.getWork(id)!).toMatchObject({ medium: "game", details: { platforms: ["PC"] } });
    const contents = reopened.getWorkContents(id)!;
    expect(contents.highlights[0]!.location).toEqual({ version: 1, kind: "scene", scene: "The House" });
    expect(contents.standaloneNotes[0]!.markdown).toBe("A reflection");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it("bounds work pages and allows a recording on several albums", () => {
  using library = new LocalLibrary(":memory:");
  const first = library.createWork({ medium: "album", title: "First album" });
  const second = library.createWork({ medium: "album", title: "Second album" });
  const song = library.createWork({ medium: "recording", title: "Song" });
  library.createWorkLink({ kind: "contains", fromWorkId: first.id, toWorkId: song.id, disc: 1, position: 1 });
  library.createWorkLink({ kind: "contains", fromWorkId: second.id, toWorkId: song.id, position: 3 });
  expect(library.listWorkLinks(song.id).items).toHaveLength(2);
  expect(library.listWorks({ medium: "album", limit: 1 })).toMatchObject({ hasMore: true });
  expect(library.listWorks({ medium: "album", limit: 1, offset: 1 })).toMatchObject({ hasMore: false });
  expect(() => library.listWorks({ limit: 201 })).toThrow("page");
  expect(() => library.createWorkLink({ kind: "contains", fromWorkId: first.id, toWorkId: second.id })).toThrow("Containment");
});

it("deletes film writing and removes reflection membership without touching another work", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const other = library.createWork({ medium: "film", title: "Other film" });
  const quote = library.createHighlight({ bookId: film.id, text: "A quote" });
  const note = library.createNote({ bookId: film.id, markdown: "A reflection" });
  const thread = library.createThread({ name: "Thread" });
  const saved = library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [], threadIds: [thread.id] });
  const revision = library.listThreads()[0]!.revision;
  expect(() => library.deleteNote({ bookId: other.id, id: note.id, expectedRevision: saved.revision })).toThrow("no longer exists");
  expect(library.deleteNote({ bookId: film.id, id: note.id, expectedRevision: saved.revision }).complete).toBe(true);
  expect(library.listThreads()[0]!.revision).toBe(revision + 1);
  expect(library.getNoteMembership(film.id, note.id)).toBeUndefined();
  expect(library.deleteHighlight({ bookId: film.id, id: quote.id, expectedRevision: quote.revision }).complete).toBe(true);
  expect(library.getWorkContents(film.id)!.highlights).toEqual([]);
});

it("reuses collection and tag organization on every work", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Arrival" });
  const tag = library.createTag({ name: "Language" });
  const result = library.setBookTagMembership({ bookId: film.id, tagId: tag.id, included: true });
  expect(result.tagIds).toEqual([tag.id]);
  expect(library.getBookOrganization(film.id)).toEqual(result);
});

it("rejects writes under a remotely deleted parent before committing writing", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createBook({ title: "Book" });
  library.bootstrapSync({ generation: 1, afterSequence: 0 });
  library.applyIncomingSyncedChange({ change: { entityType: "book", operation: "tombstone", entityId: book.id,
    deviceId: "70000000-0000-4000-8000-000000000000", deviceRevision: 1 }, sequence: 1,
    expectedCursor: { generation: 1, afterSequence: 0 }, nextCursor: { generation: 1, afterSequence: 1 } });
  const pending = library.countPendingSyncChanges();
  expect(() => library.createHighlight({ bookId: book.id, text: "Must not be saved" })).toThrow("no longer exists");
  expect(() => library.createNote({ bookId: book.id, markdown: "Must not be saved" })).toThrow("no longer exists");
  expect(library.countPendingSyncChanges()).toBe(pending);
});

it("changes medium only after reviewing the current field and location removals", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createWork({ medium: "book", title: "Book", isbn13: "9781635575637" });
  const quote = library.createHighlight({ bookId: book.id, text: "Keep this writing", location: { version: 1, kind: "page", page: 4 } });
  const note = library.createNote({ bookId: book.id, markdown: "Keep this reflection" });
  const current = library.getWork(book.id)!;
  const preview = library.previewWorkMediumChange(book.id, "film");
  expect(preview.clearedFields).toContain("isbn13");
  expect(preview.clearedQuoteLocations).toEqual([quote.id]);
  expect(preview.requiresReaderDetach).toBe(true);
  const result = library.changeWorkMedium({ id: book.id, medium: "film", expectedRevision: current.revision, confirmationToken: preview.confirmationToken });
  expect(result.work).toMatchObject({ id: book.id, medium: "film", title: "Book" });
  expect(result.work.isbn13).toBeUndefined();
  expect(result.requiresReaderDetach).toBe(true);
  const contents = library.getWorkContents(book.id)!;
  expect(contents.highlights[0]!).toMatchObject({ id: quote.id, text: "Keep this writing" });
  expect(contents.highlights[0]!.location).toBeUndefined();
  expect(contents.standaloneNotes[0]!).toEqual(note);
});

it("clears a deleted quote's location on a medium change too, so it never holds one the new medium rejects", () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-medium-change-"));
  const path = join(directory, "library.sqlite");
  try {
    const work = (() => {
      using library = new LocalLibrary(path);
      const book = library.createWork({ medium: "book", title: "Book" });
      const gone = library.createHighlight({ bookId: book.id, text: "Deleted", location: { version: 1, kind: "page", page: 4 } });
      library.deleteHighlight({ id: gone.id, bookId: book.id, expectedRevision: gone.revision });
      const current = library.getWork(book.id)!;
      const preview = library.previewWorkMediumChange(book.id, "film");
      // Only quotes the reader can see are offered for review.
      expect(preview.clearedQuoteLocations).toEqual([]);
      library.changeWorkMedium({ id: book.id, medium: "film", expectedRevision: current.revision, confirmationToken: preview.confirmationToken });
      return { id: book.id, quote: gone.id };
    })();
    const database = new DatabaseSync(path, { readOnly: true });
    try {
      expect(database.prepare("SELECT location_json FROM highlights WHERE id = ?").get(work.quote)).toEqual({ location_json: null });
    } finally { database.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it("reads a show's episodes with their links in one call, leaving out related works", () => {
  using library = new LocalLibrary(":memory:");
  const show = library.createWork({ medium: "show", title: "Show" });
  const second = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "Second" }, season: 1, number: 2 });
  const first = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "First" }, season: 1, number: 1 });
  const film = library.createWork({ medium: "film", title: "Film" });
  library.createWorkLink({ kind: "adaptation", fromWorkId: show.id, toWorkId: film.id });
  expect(library.listContainedWorks(show.id).map(({ work, link }) => [work.title, link.id])).toEqual([["First", first.link.id], ["Second", second.link.id]]);
  expect(library.listContainedWorks(film.id)).toEqual([]);
});

it("rejects a stale medium-change review when another containment link was added", () => {
  using library = new LocalLibrary(":memory:");
  const show = library.createWork({ medium: "show", title: "Show" });
  const episode = library.createWork({ medium: "episode", title: "Pilot" });
  const preview = library.previewWorkMediumChange(show.id, "film");
  const link = library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id });
  expect(() => library.changeWorkMedium({ id: show.id, medium: "film", expectedRevision: show.revision, confirmationToken: preview.confirmationToken }))
    .toThrow("review");
  const fresh = library.previewWorkMediumChange(show.id, "film");
  expect(fresh.removedLinkIds).toEqual([link.id]);
  library.changeWorkMedium({ id: show.id, medium: "film", expectedRevision: show.revision, confirmationToken: fresh.confirmationToken });
  expect(library.listWorkLinks(episode.id).items).toEqual([]);
  expect(library.getWork(episode.id)).toMatchObject({ medium: "episode", title: "Pilot" });
});

it("keeps the credits whose roles the new medium uses, and lists the ones it drops before the change", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Spec Ops", details: { credits: [
    { role: "Director", name: "Cory Davis" }, { role: "Cast", name: "Nolan North", character: "Walker" },
  ] } });
  const preview = library.previewWorkMediumChange(film.id, "game");
  expect(preview.clearedFields).toEqual(["details.credits: Cast (1)"]);
  const changed = library.changeWorkMedium({ id: film.id, medium: "game", expectedRevision: film.revision, confirmationToken: preview.confirmationToken });
  expect(changed.work.details).toEqual({ credits: [{ role: "Director", name: "Cory Davis" }] });
});

it("applies the thread limit across quotes and reflections together", () => {
  using library = new LocalLibrary(":memory:");
  const film = library.createWork({ medium: "film", title: "Film" });
  const thread = library.createThread({ name: "Thread" });
  for (let index = 0; index < 500; index += 1) {
    const note = library.createNote({ bookId: film.id, markdown: `Reflection ${index}` });
    library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [], threadIds: [thread.id] });
  }
  const quote = library.createHighlight({ bookId: film.id, text: "One more entry" });
  expect(() => library.setHighlightThreadMembership({ bookId: film.id, highlightId: quote.id,
    expectedHighlightRevision: quote.revision, threadIds: [thread.id] })).toThrow("500 entries");
  expect(library.getHighlightThreadIds(film.id, quote.id)).toEqual([]);
});

it("retains status history through child media and records the new parent status", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createWork({ medium: "book", title: "Work" });
  const finished = library.setWorkReadingStatus({ id: book.id, expectedRevision: book.revision, status: "finished" }).work;
  const songPreview = library.previewWorkMediumChange(book.id, "recording");
  const song = library.changeWorkMedium({ id: book.id, medium: "recording", expectedRevision: finished.revision,
    confirmationToken: songPreview.confirmationToken }).work;
  expect(song.status).toBeUndefined();
  const bookPreview = library.previewWorkMediumChange(book.id, "book");
  const returned = library.changeWorkMedium({ id: book.id, medium: "book", expectedRevision: song.revision,
    confirmationToken: bookPreview.confirmationToken }).work;
  expect(returned.status).toBe("unread");
  const events = library.listReadingStatusHistory(book.id);
  expect(events.map(({ status }) => status)).toEqual(["unread", "finished"]);
});

it("keeps e-reader imports on books after a linked book changes medium", () => {
  using library = new LocalLibrary(":memory:");
  const source = { id: "00000000-0000-4000-8000-000000000001", name: "Synthetic source" };
  const document = { formatVersion: 1 as const, books: [{ providerRecordId: "source-book", title: "Book", authors: [] }],
    annotations: [{ providerRecordId: "source-line", bookProviderRecordId: "source-book", text: "Original source line" }] };
  library.importDocument({ source, provider: "portable", document, fileName: "synthetic.json", warnings: [] });
  const book = library.listBooks()[0]!;
  const quote = library.getBookContents(book.id)!.highlights[0]!;
  const preview = library.previewWorkMediumChange(book.id, "film");
  library.changeWorkMedium({ id: book.id, medium: "film", expectedRevision: preview.work.revision, confirmationToken: preview.confirmationToken });
  const next = { ...document, annotations: [{ ...document.annotations[0]!, text: "Updated source line" }] };
  const receipt = library.importDocument({ source, provider: "portable", document: next, fileName: "synthetic.json", warnings: [] });
  expect(receipt.booksCreated).toBe(1);
  expect(library.getWorkContents(book.id)!.highlights[0]!).toMatchObject({ id: quote.id, text: "Original source line" });
  const newBook = library.listBooks()[0]!;
  expect(newBook.id).not.toBe(book.id);
  expect(library.getBookContents(newBook.id)!.highlights[0]!.text).toBe("Updated source line");
  expect(library.getHighlightSource(book.id, quote.id)).toBeDefined();
  expect(library.listImportSources("portable")).toHaveLength(1);
});

it("migrates schema 22 import profiles without changing their active identity", () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-profile-migration-"));
  const path = join(directory, "library.sqlite");
  try {
    const older = new DatabaseSync(path);
    applyMigrations(older, migrations.slice(0, 22));
    older.prepare(`INSERT INTO import_sources (id, provider, external_identity, display_name, created_at, updated_at)
      VALUES (?, 'portable', ?, 'Retained source', 1, 1)`).run("00000000-0000-4000-8000-000000000001", "profile:old");
    older.close();
    using library = new LocalLibrary(path);
    expect(library.schemaVersion).toBe(latestSchemaVersion);
    expect(library.listImportSources("portable")).toMatchObject([{ id: "00000000-0000-4000-8000-000000000001", name: "Retained source" }]);
    const refused = new DatabaseSync(path, { readOnly: true });
    try { expect(() => applyMigrations(refused, migrations.slice(0, 22))).toThrow("newer than this Leaflogue build"); }
    finally { refused.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it("freezes only the converted book's provenance in a shared import source", () => {
  using library = new LocalLibrary(":memory:");
  const source = { id: "00000000-0000-4000-8000-000000000001", name: "Shared source" };
  const document = { formatVersion: 1 as const,
    books: [{ providerRecordId: "a", title: "First", authors: [] }, { providerRecordId: "b", title: "Second", authors: [] }],
    annotations: [{ providerRecordId: "line-a", bookProviderRecordId: "a", text: "First line" }, { providerRecordId: "line-b", bookProviderRecordId: "b", text: "Second line" }] };
  library.importDocument({ source, provider: "portable", document, fileName: "synthetic.json", warnings: [] });
  const first = library.listBooks().find(({ title }) => title === "First")!;
  const second = library.listBooks().find(({ title }) => title === "Second")!;
  const preview = library.previewWorkMediumChange(first.id, "film");
  expect(preview.detachedImportSourceIds).toEqual([source.id]);
  library.changeWorkMedium({ id: first.id, medium: "film", expectedRevision: preview.work.revision, confirmationToken: preview.confirmationToken });
  const receipt = library.importDocument({ source, provider: "portable", document: { ...document, annotations: document.annotations.map((line) => ({ ...line, text: `${line.text} updated` })) }, fileName: "synthetic.json", warnings: [] });
  expect(receipt).toMatchObject({ booksCreated: 1, booksReused: 1 });
  expect(library.getWorkContents(first.id)!.highlights[0]!.text).toBe("First line");
  expect(library.getBookContents(second.id)!.highlights[0]!.text).toBe("Second line updated");
});

it("requires a fresh medium review after a new import binding appears", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createWork({ medium: "book", title: "Book" });
  const preview = library.previewWorkMediumChange(book.id, "film");
  library.importDocument({ source: { id: "00000000-0000-4000-8000-000000000001", name: "New source" }, provider: "portable",
    document: { formatVersion: 1, books: [{ providerRecordId: "book", title: "Book", authors: [] }], annotations: [] },
    fileName: "synthetic.json", warnings: [], bookSelections: [{ providerRecordId: "book", bookId: book.id }] });
  expect(library.getWork(book.id)!.revision).toBe(book.revision);
  expect(() => library.changeWorkMedium({ id: book.id, medium: "film", expectedRevision: book.revision, confirmationToken: preview.confirmationToken }))
    .toThrow("review");
  expect(library.getWork(book.id)!.medium).toBe("book");
});

it.each(["source", "target"] as const)("rejects a non-book merge %s without moving writing", (side) => {
  using library = new LocalLibrary(":memory:");
  const book = library.createBook({ title: "Book" });
  const film = library.createWork({ medium: "film", title: "Film" });
  library.createHighlight({ bookId: book.id, text: "Page passage", location: { kind: "page", version: 1, page: 2 } });
  const source = side === "source" ? film : book;
  const target = side === "target" ? film : book;
  const before = [library.getWorkContents(book.id), library.getWorkContents(film.id)];
  const pending = library.countPendingSyncChanges();
  expect(() => library.mergeBooks({ sourceBookId: source.id, targetBookId: target.id,
    expectedSourceRevision: library.getWork(source.id)!.revision,
    expectedTargetRevision: library.getWork(target.id)!.revision })).toThrow(/book/i);
  expect([library.getWorkContents(book.id), library.getWorkContents(film.id)]).toEqual(before);
  expect(library.countPendingSyncChanges()).toBe(pending);
});

it("reviews and resets a typed location edit to an imported passage", () => {
  using library = new LocalLibrary(":memory:");
  library.importDocument({ source: { id: "00000000-0000-4000-8000-000000000001", name: "Source" }, provider: "portable",
    document: { formatVersion: 1, books: [{ providerRecordId: "book", title: "Book", authors: [] }],
      annotations: [{ providerRecordId: "line", bookProviderRecordId: "book", text: "Original", location: "Chapter 1" }] },
    fileName: "synthetic.json", warnings: [] });
  const book = library.listBooks()[0]!;
  const quote = library.getBookContents(book.id)!.highlights[0]!;
  const edited = library.updateHighlight({ bookId: book.id, id: quote.id, expectedRevision: quote.revision,
    text: quote.text, sourceLocation: quote.sourceLocation, location: { kind: "page", version: 1, page: 3 } });
  const original = library.getHighlightSource(book.id, quote.id)!;
  expect(original.differs).toBe(true);
  const reset = library.resetHighlightToSource({ bookId: book.id, id: quote.id,
    expectedRevision: edited.revision, resetToken: original.resetToken });
  expect(reset.location).toBeUndefined();
  expect(reset.sourceLocation).toBe("Chapter 1");
  expect(library.getHighlightSource(book.id, quote.id)!.differs).toBe(false);
});

it("restores the daily media preference after reopening and queues only changed sets", () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-daily-media-"));
  const path = join(directory, "library.sqlite");
  try {
    {
      using library = new LocalLibrary(path);
      library.bootstrapSync({ generation: 1, afterSequence: 0 });
      const initial = library.getDailyMedia();
      expect(initial.revision).toBe(0);
      expect(library.setDailyMedia([...initial.media].reverse(), 0)).toEqual(initial);
      expect(library.setDailyMedia(["game", "film"], 0)).toEqual({ media: ["film", "game"], revision: 1 });
    }
    using reopened = new LocalLibrary(path);
    expect(reopened.getDailyMedia()).toEqual({ media: ["film", "game"], revision: 1 });
    expect(() => reopened.setDailyMedia(["film", "film"], 1)).toThrow("invalid");
    expect(reopened.listPendingSyncChanges().filter(({ entityType }) => entityType === "setting")).toHaveLength(1);
    expect(reopened.setDailyMedia([], 1).media).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("episodes and their show", () => {
  /** A show with `count` episodes in season 1, through the same step a reader uses. */
  function showWith(library: LocalLibrary, count: number, status?: "unread" | "reading" | "finished" | "paused") {
    let show = library.createWork({ medium: "show", title: "Mushishi" });
    if (status && status !== "unread") show = library.setWorkReadingStatus({ id: show.id, expectedRevision: show.revision, status }).work;
    const episodes = Array.from({ length: count }, (_, index) =>
      library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: `Episode ${index + 1}` }, season: 1, number: index + 1 }).work);
    return { show, episodes };
  }
  const watch = (library: LocalLibrary, id: import("@leaflogue/contracts").WorkId, status: "unread" | "finished" = "finished") =>
    library.setWorkReadingStatus({ id, expectedRevision: library.getWork(id)!.revision, status });

  it("keeps each episode's own watched status and dated history", () => {
    using library = new LocalLibrary(":memory:");
    const { episodes: [pilot] } = showWith(library, 2);
    expect(pilot).toMatchObject({ status: "unread" });
    const change = watch(library, pilot!.id);
    expect(change.work).toMatchObject({ status: "finished", completedOn: new Date().toISOString().slice(0, 10) });
    expect(library.listReadingStatusHistory(pilot!.id)).toEqual([change.event]);
    expect(change.event).toMatchObject({ status: "finished", source: "reader" });
    expect(() => library.setWorkReadingStatus({ id: pilot!.id, expectedRevision: change.work.revision, status: "reading" })).toThrow("unsupported");
  });

  it("starts a show you want to watch with its first episode, and finishes it with the last", () => {
    using library = new LocalLibrary(":memory:");
    library.bootstrapSync({ generation: 1, afterSequence: 0 });
    const { show, episodes: [first, second] } = showWith(library, 2);
    const started = watch(library, first!.id);
    expect(started.parent?.work).toMatchObject({ id: show.id, status: "reading" });
    expect(started.parent?.event).toMatchObject({ status: "reading", source: "reader", changedAt: started.event!.changedAt });
    const finished = watch(library, second!.id);
    expect(finished.parent?.work).toMatchObject({ status: "finished", completedOn: finished.event!.completedOn });
    expect(library.listReadingStatusHistory(show.id).map(({ status }) => status)).toEqual(["finished", "reading"]);
    // The show's own change syncs with its history, like any status the reader sets.
    expect(library.listPendingSyncChanges().filter(({ entityId }) => entityId === show.id).length).toBeGreaterThan(0);
  });

  it("never moves a show back, and leaves a show on hold until every episode is watched", () => {
    using library = new LocalLibrary(":memory:");
    const watched = showWith(library, 2, "finished");
    watch(library, watched.episodes[0]!.id);
    expect(watch(library, watched.episodes[0]!.id, "unread").parent).toBeUndefined();
    expect(library.getWork(watched.show.id)).toMatchObject({ status: "finished" });

    const held = showWith(library, 2, "paused");
    expect(watch(library, held.episodes[0]!.id).parent).toBeUndefined();
    expect(library.getWork(held.show.id)).toMatchObject({ status: "paused" });
    expect(watch(library, held.episodes[1]!.id).parent?.work).toMatchObject({ status: "finished" });
  });

  it("leaves an archived show as it was, and does not wait for archived episodes", () => {
    using library = new LocalLibrary(":memory:");
    const { show, episodes: [first, second] } = showWith(library, 2);
    library.setBookArchived({ id: second!.id, archived: true, expectedRevision: second!.revision });
    expect(watch(library, first!.id).parent?.work).toMatchObject({ status: "finished" });

    const other = showWith(library, 1);
    library.setBookArchived({ id: other.show.id, archived: true, expectedRevision: other.show.revision });
    expect(watch(library, other.episodes[0]!.id).parent).toBeUndefined();
    expect(library.getWork(show.id)).toMatchObject({ status: "finished" });
  });

  it("adds a listing's episodes in their places once, however often it is added", () => {
    using library = new LocalLibrary(":memory:");
    const { show, episodes: [pilot] } = showWith(library, 1);
    const listing = [
      { season: 1, number: 1, title: "The Green Seat" },
      { season: 1, number: 2, title: "The Light of the Eyelid", airdate: "2005-10-29", durationSeconds: 1_500 },
      { season: 0, title: "Drops of Bells" },
    ];
    expect(library.addEpisodes({ showId: show.id, episodes: listing })).toEqual({ added: 2, kept: 1 });
    expect(library.addEpisodes({ showId: show.id, episodes: listing })).toEqual({ added: 0, kept: 3 });
    const links = library.listWorkLinks(show.id).items;
    expect(links.map(({ season, number }) => [season, number])).toEqual([[0, 1], [1, 1], [1, 2]]);
    // The reader's own episode is kept with its title.
    expect(library.getWork(pilot!.id)).toMatchObject({ title: "Episode 1" });
    const second = library.getWork(links[2]!.toWorkId);
    expect(second).toMatchObject({ medium: "episode", title: "The Light of the Eyelid", releaseYear: 2005, details: { durationSeconds: 1_500 }, status: "unread" });
  });

  it("marks every episode watched in one write, finishing the show, and back again without reopening it", () => {
    using library = new LocalLibrary(":memory:");
    const { show, episodes: [first, , third] } = showWith(library, 3);
    watch(library, first!.id);
    library.setBookArchived({ id: third!.id, archived: true, expectedRevision: library.getWork(third!.id)!.revision });
    const done = library.setContainedStatus({ parentId: show.id, status: "finished" });
    // The archived episode is left as it was; the one already watched isn't counted again.
    expect(done).toMatchObject({ changed: 1, parent: { id: show.id, status: "finished" } });
    expect(library.getWork(third!.id)).toMatchObject({ status: "unread" });
    const undone = library.setContainedStatus({ parentId: show.id, status: "unread" });
    expect(undone).toMatchObject({ changed: 2, parent: { status: "finished" } });
    const film = library.createWork({ medium: "film", title: "Perfect Days" });
    expect(() => library.setContainedStatus({ parentId: film.id, status: "finished" })).toThrow("Show changed");
  });

  it("marks every episode watched when the show is marked watched, and leaves them when it is moved back", () => {
    using library = new LocalLibrary(":memory:");
    const { show, episodes } = showWith(library, 2);
    const done = library.setWorkReadingStatus({ id: show.id, expectedRevision: show.revision, status: "finished" });
    expect(episodes.map(({ id }) => library.getWork(id)?.status)).toEqual(["finished", "finished"]);
    library.setWorkReadingStatus({ id: show.id, expectedRevision: done.work.revision, status: "reading" });
    expect(episodes.map(({ id }) => library.getWork(id)?.status)).toEqual(["finished", "finished"]);
  });

  it("adds a release's songs to an album once, with the album's artist and cover", () => {
    using library = new LocalLibrary(":memory:");
    const album = library.createWork({ medium: "album", title: "OK Computer", authors: ["Radiohead"], releaseYear: 1997, coverUrl: "https://example.test/ok.jpg" });
    library.createContainedWork({ parentId: album.id, work: { medium: "recording", title: "Airbag", authors: ["Radiohead"] }, disc: 1, position: 1 });
    const tracks = [
      { disc: 1, position: 1, title: "Airbag", durationSeconds: 284 },
      { disc: 1, position: 2, title: "Paranoid Android", durationSeconds: 383 },
      { disc: 2, position: 1, title: "Lull" },
    ];
    expect(library.addTracks({ albumId: album.id, tracks })).toEqual({ added: 2, kept: 1 });
    expect(library.addTracks({ albumId: album.id, tracks })).toEqual({ added: 0, kept: 3 });
    const songs = library.listContainedWorks(album.id);
    expect(songs.map(({ link, work }) => [link.disc, link.position, work.title])).toEqual([[1, 1, "Airbag"], [1, 2, "Paranoid Android"], [2, 1, "Lull"]]);
    expect(songs[1]!.work).toMatchObject({ medium: "recording", authors: ["Radiohead"], releaseYear: 1997, coverUrl: "https://example.test/ok.jpg", details: { durationSeconds: 383 } });
    const show = library.createWork({ medium: "show", title: "Mushishi" });
    expect(() => library.addTracks({ albumId: show.id, tracks })).toThrow("Album changed");
  });

  it("gives a listing's episodes, and earlier ones without a cover, the show's cover", () => {
    using library = new LocalLibrary(":memory:");
    const show = library.createWork({ medium: "show", title: "Mushishi", coverUrl: "https://example.test/mushishi.jpg" });
    const own = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "Chosen", coverUrl: "https://example.test/own.jpg" }, season: 1, number: 2 });
    const bare = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "Bare" }, season: 1, number: 3 });
    library.addEpisodes({ showId: show.id, episodes: [{ season: 1, number: 1, title: "The Green Seat" }] });
    const covers = library.listContainedWorks(show.id).map(({ work }) => [work.title, work.coverUrl]);
    expect(covers).toEqual(expect.arrayContaining([["The Green Seat", "https://example.test/mushishi.jpg"], ["Chosen", "https://example.test/own.jpg"], ["Bare", "https://example.test/mushishi.jpg"]]));
    expect(library.getWork(bare.work.id)!.revision).toBe(bare.work.revision + 1);
    expect(library.getWork(own.work.id)!.revision).toBe(own.work.revision);
  });

  it("changes its version when the library changes, and only then", () => {
    using library = new LocalLibrary(":memory:");
    const before = library.changeVersion();
    library.listWorks();
    expect(library.changeVersion()).toBe(before);
    library.createWork({ medium: "film", title: "Arrival" });
    expect(library.changeVersion()).not.toBe(before);
  });

  it("adds nothing to a show that is gone or archived, or to anything but a show", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Perfect Days" });
    expect(() => library.addEpisodes({ showId: film.id, episodes: [{ season: 1, number: 1, title: "Pilot" }] })).toThrow("Show changed");
    const { show } = showWith(library, 0);
    library.setBookArchived({ id: show.id, archived: true, expectedRevision: show.revision });
    expect(() => library.addEpisodes({ showId: show.id, episodes: [{ season: 1, number: 1, title: "Pilot" }] })).toThrow("Show changed");
    expect(library.listWorks({ medium: "episode", includeArchived: true }).items).toEqual([]);
  });
});

it("lists a show's or album's own writing with its episodes' or songs', each kept at its own work", () => {
  using library = new LocalLibrary(":memory:");
  const show = library.createWork({ medium: "show", title: "Mushishi" });
  const { work: episode } = library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "The Green Seat" }, season: 1, number: 1 });
  const other = library.createWork({ medium: "film", title: "Perfect Days" });
  library.createHighlight({ bookId: show.id, text: "On the show as a whole." });
  library.createHighlight({ bookId: episode.id, text: "In the first episode." });
  library.createHighlight({ bookId: other.id, text: "Somewhere else." });
  library.createNote({ bookId: show.id, markdown: "The show stays with me." });
  library.createNote({ bookId: episode.id, markdown: "That green seat." });

  const quotes = (includeContained?: boolean) => library.listHighlights({ bookId: show.id, sort: "oldest", ...(includeContained ? { includeContained } : {}) })
    .entries.map(({ text, bookId }) => [text, bookId]).sort();
  expect(quotes()).toEqual([["On the show as a whole.", show.id]]);
  expect(quotes(true)).toEqual([["In the first episode.", episode.id], ["On the show as a whole.", show.id]]);
  const reflections = library.listReflections({ bookId: show.id, includeContained: true }).entries.map(({ markdown, bookId }) => [markdown, bookId]);
  expect(reflections).toEqual(expect.arrayContaining([["The show stays with me.", show.id], ["That green seat.", episode.id]]));
  expect(reflections).toHaveLength(2);
  // Each quote is still counted once, at its own work.
  expect(library.getWork(show.id)!.highlightCount).toBe(1);
  expect(library.getWork(episode.id)!.highlightCount).toBe(1);
});
