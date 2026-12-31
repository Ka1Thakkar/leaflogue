import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_NOTES_PER_HIGHLIGHT, type ResolvedSyncChange, type SyncedChange } from "@leaflogue/contracts";
import { initializePostgres, POSTGRES_SYNC_CAPABILITIES, PostgresLibraryMutations, PostgresSyncTransport, type PostgresClient } from "@leaflogue/remote";
import { LocalLibrary } from "@leaflogue/storage";
import { createSyncRunner } from "./sync-runner";

/**
 * Two desktop installations converging through one real PostgreSQL, run
 * in-process by PGlite. This is the multi-device gate that must pass before
 * sync is exposed; it exercises the real schema, replay, and change pages.
 */

function pgliteClient(database: PGlite): PostgresClient {
  return {
    async connect() {},
    async end() {},
    async query<Row extends Record<string, unknown>>(text: string, values?: readonly unknown[]) {
      if (values && values.length > 0) return { rows: (await database.query<Row>(text, [...values])).rows };
      // Migrations are multi-statement scripts, which only exec accepts.
      const results = await database.exec(text);
      return { rows: (results.at(-1)?.rows ?? []) as Row[] };
    },
  };
}

let database: PGlite;
let client: PostgresClient;
let libraryId: string;
let directory: string;
const opened: LocalLibrary[] = [];

beforeEach(async () => {
  database = new PGlite();
  client = pgliteClient(database);
  await expect(initializePostgres("pglite://memory", () => client)).resolves.toMatchObject({ initialized: true });
  libraryId = randomUUID();
  await client.query("INSERT INTO leaflogue.libraries (id, name) VALUES ($1, $2)", [libraryId, "Shared"]);
  directory = mkdtempSync(join(tmpdir(), "leaflogue-convergence-"));
});

afterEach(async () => {
  for (const library of opened.splice(0)) library.close();
  rmSync(directory, { recursive: true, force: true });
  await database.close();
});

function device(name: string): { readonly library: LocalLibrary; readonly sync: () => Promise<unknown> } {
  const library = new LocalLibrary(join(directory, `${name}.sqlite`));
  opened.push(library);
  const runner = createSyncRunner({ ledger: library.syncLedgerFor(POSTGRES_SYNC_CAPABILITIES), transport: new PostgresSyncTransport(client, libraryId) });
  return {
    library,
    sync: async () => {
      const result = await runner.run();
      expect(result, JSON.stringify(result)).toMatchObject({ status: "complete" });
      return result;
    },
  };
}

function reading(library: LocalLibrary) {
  return library.listBooks().map((book) => {
    const contents = library.getBookContents(book.id)!;
    return {
      title: book.title,
      highlights: contents.highlights.map((highlight) => ({
        id: highlight.id,
        text: highlight.text,
        notes: highlight.notes.map((note) => ({ id: note.id, markdown: note.markdown })),
      })),
      standaloneNotes: contents.standaloneNotes.map((note) => ({ id: note.id, markdown: note.markdown })),
    };
  }).sort((first, second) => first.title.localeCompare(second.title));
}

function organization(library: LocalLibrary) {
  return {
    collections: library.listCollections().map(({ name, description, bookCount }) => ({ name, description, bookCount })),
    tags: library.listTags().map(({ name, color, bookCount, highlightCount }) => ({ name, color, bookCount, highlightCount })),
    books: library.listBooks().map((book) => ({
      title: book.title,
      organization: library.getBookOrganization(book.id),
    })).sort((first, second) => first.title.localeCompare(second.title)),
  };
}

describe("two-device sync convergence through PostgreSQL", () => {
  it("round-trips a typed book location between devices while preserving the source anchor", async () => {
    const first = device("quote-author");
    const second = device("quote-editor");
    const book = first.library.createBook({ title: "A book" });
    const location = { kind: "page", version: 1, page: 12 } as const;
    const passage = first.library.createHighlight({ bookId: book.id, text: "A passage", sourceLocation: "Chapter 1", location });
    expect(() => first.library.resolvePendingSyncChanges()).toThrow(/coordinated backend and client upgrade/);
    await first.sync();
    await second.sync();
    const received = second.library.getBookContents(book.id)!.highlights[0]!;
    expect(received).toMatchObject({ id: passage.id, location, sourceLocation: "Chapter 1" });

    second.library.updateHighlight({ bookId: book.id, id: passage.id, expectedRevision: received.revision,
      text: received.text, sourceLocation: received.sourceLocation, location: null });
    await second.sync();
    await first.sync();
    const updated = first.library.getBookContents(book.id)!.highlights[0]!;
    expect(updated).toMatchObject({ id: passage.id, sourceLocation: "Chapter 1" });
    expect(updated.location).toBeUndefined();
  });

  it("takes an edit made on the web to records changed several times before their first sync", async () => {
    const { library, sync } = device("edited-before-sync");
    const web = new PostgresLibraryMutations(client, libraryId);
    const book = library.createBook({ title: "Piranesi" });
    for (const status of ["reading", "paused", "reading", "finished"] as const) {
      library.setBookReadingStatus({ id: book.id, status, expectedRevision: library.getBook(book.id)!.revision });
    }
    const quote = library.createHighlight({ bookId: book.id, text: "The House" });
    for (const text of ["The Beauty of the House", "The Beauty of the House is immeasurable"]) {
      library.updateHighlight({ bookId: book.id, id: quote.id, text, expectedRevision: library.getBookContents(book.id)!.highlights[0]!.revision });
    }
    await sync();
    const revisionOf = async (table: "books" | "highlights", id: string) =>
      (await client.query<{ revision: number }>(`SELECT revision::integer AS revision FROM leaflogue.${table} WHERE id = $1`, [id])).rows[0]!.revision;

    await web.updateHighlight({ bookId: book.id, id: quote.id, text: "Its kindness infinite", expectedRevision: await revisionOf("highlights", quote.id) });
    await web.updateBookMetadata({ id: book.id, title: "Piranesi, renamed", authors: [], expectedRevision: await revisionOf("books", book.id) });
    await sync();
    expect(library.getBook(book.id)?.title).toBe("Piranesi, renamed");
    expect(library.getBookContents(book.id)!.highlights[0]!.text).toBe("Its kindness infinite");

    // The desktop's next edit follows the web's, so it is taken in turn.
    library.setBookReadingStatus({ id: book.id, status: "reading", expectedRevision: library.getBook(book.id)!.revision });
    await sync();
    expect((await client.query("SELECT title, status FROM leaflogue.books WHERE id = $1", [book.id])).rows).toEqual([{ title: "Piranesi, renamed", status: "reading" }]);
  });

  it("brings a film with its medium, year and details to another device and edits back", async () => {
    const laptop = device("film-laptop");
    const phone = device("film-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival", authors: ["Denis Villeneuve"],
      releaseYear: 2016, details: { durationSeconds: 6_960 } });
    await laptop.sync();
    await phone.sync();
    const received = phone.library.getWork(film.id)!;
    expect(received).toMatchObject({ id: film.id, medium: "film", title: "Arrival", releaseYear: 2016, details: { durationSeconds: 6_960 } });
    expect(phone.library.listBooks()).toEqual([]);

    phone.library.updateWorkMetadata({ id: film.id, expectedRevision: received.revision, medium: "film",
      title: "Arrival", authors: ["Denis Villeneuve"], releaseYear: 2016, details: { durationSeconds: 7_000, version: "Theatrical cut" } });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getWork(film.id)).toMatchObject({ medium: "film", details: { durationSeconds: 7_000, version: "Theatrical cut" } });
  });

  it("carries a film's credits, in role order, to another device and edits back", async () => {
    const laptop = device("credits-laptop");
    const phone = device("credits-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival", details: { credits: [
      { role: "Cast", name: "Amy Adams", character: "Louise Banks" }, { role: "Director", name: "Denis Villeneuve" },
    ] } });
    await laptop.sync();
    await phone.sync();
    const received = phone.library.getWork(film.id)!;
    expect(received.details).toEqual({ credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Cast", name: "Amy Adams", character: "Louise Banks" }] });

    phone.library.updateWorkMetadata({ id: film.id, expectedRevision: received.revision, medium: "film", title: "Arrival",
      details: { credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Music", name: "Jóhann Jóhannsson" }] } });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getWork(film.id)?.details).toEqual({ credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Music", name: "Jóhann Jóhannsson" }] });
  });

  it("carries a pinned quote to another device and clears it from there", async () => {
    const laptop = device("pin-laptop");
    const phone = device("pin-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const quote = laptop.library.createHighlight({ bookId: film.id, text: "Despite knowing the journey, I embrace it." });
    laptop.library.pinQuote({ workId: film.id, highlightId: quote.id, expectedRevision: laptop.library.getWork(film.id)!.revision });
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getWork(film.id)?.pinnedHighlightId).toBe(quote.id);

    phone.library.pinQuote({ workId: film.id, highlightId: null, expectedRevision: phone.library.getWork(film.id)!.revision });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getWork(film.id)?.pinnedHighlightId).toBeUndefined();
  });

  it("links works across devices, edits and removes the link, and drops it with a deleted work", async () => {
    const laptop = device("links-laptop");
    const phone = device("links-phone");
    const show = laptop.library.createWork({ medium: "show", title: "Severance" });
    const episode = laptop.library.createWork({ medium: "episode", title: "Good News About Hell" });
    const link = laptop.library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 });
    await laptop.sync();
    await phone.sync();
    const received = phone.library.listWorkLinks(show.id).items;
    expect(received).toEqual([expect.objectContaining({ id: link.id, kind: "contains", fromWorkId: show.id, toWorkId: episode.id, season: 1, number: 1 })]);

    phone.library.updateWorkLink({ ...link, expectedRevision: received[0]!.revision, number: 2 });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.listWorkLinks(show.id).items).toEqual([expect.objectContaining({ id: link.id, number: 2 })]);

    const current = laptop.library.listWorkLinks(show.id).items[0]!;
    laptop.library.deleteWorkLink({ id: link.id, expectedRevision: current.revision });
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const sequel = laptop.library.createWorkLink({ kind: "sequel", fromWorkId: show.id, toWorkId: film.id });
    await laptop.sync();
    await phone.sync();
    expect(phone.library.listWorkLinks(show.id).items.map(({ id }) => id)).toEqual([sequel.id]);

    const archived = phone.library.setBookArchived({ id: film.id, archived: true, expectedRevision: phone.library.getWork(film.id)!.revision });
    phone.library.deleteBook({ id: film.id, expectedRevision: archived.revision });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.listWorkLinks(show.id).items).toEqual([]);
  });

  it("carries a medium change, with the quote locations and links it clears, to another device", async () => {
    const laptop = device("medium-laptop");
    const phone = device("medium-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const quote = laptop.library.createHighlight({ bookId: film.id, text: "A line", location: { version: 1, kind: "time", at: 754 } });
    const show = laptop.library.createWork({ medium: "show", title: "Severance" });
    const episode = laptop.library.createWork({ medium: "episode", title: "Pilot" });
    laptop.library.createWorkLink({ kind: "contains", fromWorkId: show.id, toWorkId: episode.id });
    await laptop.sync();
    await phone.sync();

    for (const [work, medium] of [[film, "book"], [show, "film"]] as const) {
      const preview = laptop.library.previewWorkMediumChange(work.id, medium);
      laptop.library.changeWorkMedium({ id: work.id, medium, expectedRevision: preview.work.revision, confirmationToken: preview.confirmationToken });
    }
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getWork(film.id)).toMatchObject({ medium: "book" });
    expect(phone.library.getWorkContents(film.id)!.highlights).toEqual([expect.not.objectContaining({ location: expect.anything() })]);
    expect(phone.library.getWorkContents(film.id)!.highlights[0]).toMatchObject({ id: quote.id, text: "A line" });
    expect(phone.library.getWork(show.id)).toMatchObject({ medium: "film" });
    expect(phone.library.listWorkLinks(episode.id).items).toEqual([]);
  });

  it("retires a deleted work's links on PostgreSQL, so they never keep holding a slot", async () => {
    const laptop = device("deleted-links-laptop");
    const first = laptop.library.createWork({ medium: "show", title: "First" });
    const second = laptop.library.createWork({ medium: "show", title: "Second" });
    const episode = laptop.library.createWork({ medium: "episode", title: "Pilot" });
    laptop.library.createWorkLink({ kind: "contains", fromWorkId: first.id, toWorkId: episode.id });
    await laptop.sync();

    // The first show is deleted on the web, where the desktop's link is not known to the deleting client.
    const web = new PostgresLibraryMutations(client, libraryId);
    const stored = (await client.query<{ revision: string }>("SELECT revision FROM leaflogue.books WHERE id = $1", [first.id])).rows[0]!;
    const archived = await web.setBookArchived({ id: first.id, archived: true, expectedRevision: Number(stored.revision) });
    await web.deleteBook({ id: first.id, expectedRevision: archived.revision });
    await laptop.sync();

    const refiled = laptop.library.createWorkLink({ kind: "contains", fromWorkId: second.id, toWorkId: episode.id });
    await laptop.sync();
    await laptop.sync();
    expect(laptop.library.listWorkLinks(episode.id).items.map(({ id }) => id)).toEqual([refiled.id]);
    expect((await client.query("SELECT id::text AS id FROM leaflogue.work_links WHERE deleted_at IS NULL")).rows).toEqual([{ id: refiled.id }]);
  });

  it("carries a reflection's tags and threads between devices", async () => {
    const laptop = device("reflection-laptop");
    const phone = device("reflection-phone");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const note = laptop.library.createNote({ bookId: film.id, markdown: "Language shapes time." });
    const tag = laptop.library.createTag({ name: "Language" });
    const thread = laptop.library.createThread({ name: "Time" });
    laptop.library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: note.revision, tagIds: [tag.id], threadIds: [thread.id] });
    await laptop.sync();
    await phone.sync();
    const received = phone.library.getNoteMembership(film.id, note.id)!;
    expect(received).toMatchObject({ tagIds: [tag.id], threadIds: [thread.id] });

    phone.library.setNoteMembership({ workId: film.id, noteId: note.id, expectedRevision: received.revision, tagIds: [tag.id], threadIds: [] });
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getNoteMembership(film.id, note.id)).toMatchObject({ tagIds: [tag.id], threadIds: [] });
  });

  it("shares the daily-media choice, and two offline edits settle on one value everywhere", async () => {
    const laptop = device("settings-laptop");
    const phone = device("settings-phone");
    laptop.library.setDailyMedia(["book", "film"], 0);
    await laptop.sync();
    await phone.sync();
    expect(phone.library.getDailyMedia().media).toEqual(["book", "film"]);

    laptop.library.setDailyMedia(["album"], laptop.library.getDailyMedia().revision);
    phone.library.setDailyMedia(["game"], phone.library.getDailyMedia().revision);
    await laptop.sync();
    await phone.sync();
    await laptop.sync();
    expect(laptop.library.getDailyMedia().media).toEqual(phone.library.getDailyMedia().media);
    expect([["album"], ["game"]]).toContainEqual(laptop.library.getDailyMedia().media);
  });

  it("settles two links made offline for the same works on the earlier one everywhere", async () => {
    const laptop = device("pair-laptop");
    const phone = device("pair-phone");
    const story = laptop.library.createWork({ medium: "book", title: "Story of Your Life" });
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    await laptop.sync();
    await phone.sync();
    const first = laptop.library.createWorkLink({ kind: "adaptation", fromWorkId: story.id, toWorkId: film.id });
    const second = phone.library.createWorkLink({ kind: "adaptation", fromWorkId: story.id, toWorkId: film.id });
    const winner = first.createdAt < second.createdAt || (first.createdAt === second.createdAt && first.id < second.id) ? first : second;
    await phone.sync();
    await laptop.sync();
    await phone.sync();
    for (const library of [laptop.library, phone.library]) {
      expect(library.listWorkLinks(story.id).items.map(({ id }) => id)).toEqual([winner.id]);
    }
    expect((await client.query("SELECT id::text AS id FROM leaflogue.work_links WHERE deleted_at IS NULL")).rows).toEqual([{ id: winner.id }]);
  });

  it("validates synced quote locations against the PostgreSQL parent medium", async () => {
    const workId = randomUUID();
    const mutations = new PostgresLibraryMutations(client, libraryId);
    const origin = await mutations.syncOrigin();
    const change = {
      entityType: "highlight", operation: "upsert", deviceId: randomUUID(), deviceRevision: 1,
      highlight: { id: randomUUID() as import("@leaflogue/contracts").HighlightId,
        bookId: workId as import("@leaflogue/contracts").BookId,
        text: "A line", revision: 1, createdAt: 1, updatedAt: 1 },
      tagIds: [], threadIds: [],
    } as const;
    const book = device("work-root").library.createBook({ title: "A film" });
    const work = { medium: "film", releaseYear: 2016, details: { durationSeconds: 6_960 } } as const;
    const root = { entityType: "book", operation: "upsert", deviceId: change.deviceId, deviceRevision: 1,
      book: { ...book, id: change.highlight.bookId }, collectionIds: [], tagIds: [] } as const;
    await expect(mutations.applySyncedChange({ ...root, work })).resolves.toBe("applied");
    await expect(mutations.applySyncedChange({ ...change,
      highlight: { ...change.highlight, location: { version: 1, kind: "page", page: 2 } },
    })).rejects.toThrow(/unsupported/);
    const location = { version: 1, kind: "time", at: 10 } as const;
    await expect(mutations.applySyncedChange({ ...change, highlight: { ...change.highlight, location } })).resolves.toBe("applied");
    expect((await mutations.readSyncedChangePage(origin)).changes)
      .toContainEqual(expect.objectContaining({ entityType: "book", work }));
    expect((await mutations.readSyncedChangePage(origin)).changes)
      .toContainEqual(expect.objectContaining({ highlight: expect.objectContaining({ location }) }));

    // A winning plain payload is a book: the work changes medium, its time
    // location is cleared, and the history stays readable.
    await expect(mutations.applySyncedChange({ ...root, deviceRevision: 2, book: { ...root.book, title: "Now a book" } }))
      .resolves.toBe("applied");
    expect((await client.query("SELECT title, medium FROM leaflogue.books WHERE id = $1", [workId])).rows)
      .toEqual([{ title: "Now a book", medium: "book" }]);
    expect((await mutations.readSyncedChangePage(origin)).changes)
      .toContainEqual(expect.objectContaining({ highlight: expect.not.objectContaining({ location: expect.anything() }) }));
  });

  it("migrates an existing passage and replays and clears its typed location", async () => {
    const sender = device("quote-location");
    const book = sender.library.createBook({ title: "A book" });
    const passage = sender.library.createHighlight({ bookId: book.id, text: "A passage", sourceLocation: "Chapter 1" });
    await sender.sync();
    // Recreate the shape of schema 14 with real rows before exercising the upgrade.
    await client.query("ALTER TABLE leaflogue.highlights DROP COLUMN location_json");
    await client.query("DROP TABLE leaflogue.work_links, leaflogue.note_tags, leaflogue.thread_notes, leaflogue.library_settings");
    await client.query("ALTER TABLE leaflogue.books DROP COLUMN medium, DROP COLUMN release_year, DROP COLUMN details_json, DROP COLUMN pinned_highlight_id");
    await client.query("DELETE FROM leaflogue.schema_migrations WHERE version > 14");
    await expect(initializePostgres("pglite://memory", () => client)).resolves.toMatchObject({ initialized: true, schemaVersion: 20 });

    expect((await client.query("SELECT medium, release_year, details_json FROM leaflogue.books WHERE id = $1", [book.id])).rows)
      .toEqual([{ medium: "book", release_year: null, details_json: {} }]);

    const transport = new PostgresSyncTransport(client, libraryId);
    const origin = await transport.bootstrapCursor();
    const readPassage = async () => (await transport.pull(origin, 100)).changes
      .find((change) => change?.entityType === "highlight" && change.operation === "upsert");
    const saved = await readPassage();
    if (!saved || saved.entityType !== "highlight" || saved.operation !== "upsert") throw new Error("Expected a passage snapshot");
    expect(saved.highlight).toMatchObject({ id: passage.id, text: "A passage", sourceLocation: "Chapter 1" });
    expect(saved.highlight.location).toBeUndefined();

    const mutations = new PostgresLibraryMutations(client, libraryId);
    const replay = { ...saved, deviceRevision: saved.deviceRevision + 1 };
    await expect(mutations.applySyncedChange({
      ...replay, highlight: { ...saved.highlight, location: { kind: "time", version: 1, at: 3 } },
    })).rejects.toThrow(/unsupported/);
    expect(await readPassage()).toEqual(saved);

    const location = { kind: "page", version: 1, page: 12 } as const;
    await expect(mutations.applySyncedChange({ ...replay, highlight: { ...saved.highlight, location } })).resolves.toBe("applied");
    expect(await readPassage()).toMatchObject({ highlight: { id: passage.id, location, sourceLocation: "Chapter 1" } });

    await expect(mutations.applySyncedChange({ ...replay, deviceRevision: replay.deviceRevision + 1 })).resolves.toBe("applied");
    expect(await readPassage()).toMatchObject({ highlight: { id: passage.id, sourceLocation: "Chapter 1" } });
    expect(await readPassage()).not.toMatchObject({ highlight: { location } });
  });

  it("syncs desktop colour changes to the web and web colour changes back", async () => {
    const first = device("colour-first"), second = device("colour-second");
    const book = first.library.createBook({ title: "Shared colours" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "A shared line", colour: "green" });
    await first.sync(); await second.sync();
    expect(second.library.getBookContents(book.id)!.highlights[0]!.colour).toBe("green");
    const web = new PostgresLibraryMutations(client, libraryId);
    const row = (await client.query<{ revision: number }>("SELECT revision FROM leaflogue.highlights WHERE library_id=$1 AND id=$2", [libraryId, highlight.id])).rows[0]!;
    await web.updateHighlight({ id: highlight.id, bookId: book.id, text: highlight.text, expectedRevision: Number(row.revision), colour: "purple" });
    await first.sync(); await second.sync();
    expect(first.library.getBookContents(book.id)!.highlights[0]!.colour).toBe("purple");
    expect(second.library.getBookContents(book.id)!.highlights[0]!.colour).toBe("purple");
  });

  it("brings web-client edits, including deletions, to a desktop", async () => {
    const web = new PostgresLibraryMutations(client, libraryId);
    const bookId = randomUUID();
    await web.createBook({ id: bookId as never, title: "Notes on Tidewater", authors: ["Ada Morrow"] });
    const highlight = await web.createHighlight({ bookId: bookId as never, text: "The tide keeps its own calendar." });
    const desktop = device("desktop");
    await desktop.sync();
    expect(reading(desktop.library)).toMatchObject([{ title: "Notes on Tidewater", highlights: [{ text: "The tide keeps its own calendar." }] }]);

    await web.deleteHighlight({ id: highlight.id, bookId: bookId as never, expectedRevision: highlight.revision });
    await desktop.sync();
    expect(reading(desktop.library)).toMatchObject([{ title: "Notes on Tidewater", highlights: [] }]);
  });

  it("serializes interactive organization names while allowing synced same-name IDs", async () => {
    const first = new PostgresLibraryMutations(pgliteClient(database), libraryId);
    const second = new PostgresLibraryMutations(pgliteClient(database), libraryId);
    const [left, right] = await Promise.allSettled([
      first.createCollection({ id: randomUUID() as never, name: " Favourites " }),
      second.createCollection({ id: randomUUID() as never, name: "favourites" }),
    ]);
    expect([left.status, right.status].sort()).toEqual(["fulfilled", "rejected"]);

    const firstTag = await first.createTag({ id: randomUUID() as never, name: "Architecture" });
    const secondTag = await second.createTag({ id: randomUUID() as never, name: "Structure" });
    const renamed = await Promise.allSettled([
      first.updateTag({ id: firstTag.id, name: "Shared", expectedRevision: firstTag.revision }),
      second.updateTag({ id: secondTag.id, name: " shared ", expectedRevision: secondTag.revision }),
    ]);
    expect(renamed.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("rejects a PostgreSQL merge whose organization union cannot be synchronized", async () => {
    const sourceBookId = randomUUID();
    const targetBookId = randomUUID();
    await client.query(`
      INSERT INTO leaflogue.books (library_id, id, title, revision, updated_at)
      VALUES ($1, $2, 'Source', 1, now()), ($1, $3, 'Target', 1, now())
    `, [libraryId, sourceBookId, targetBookId]);
    const tagIds = Array.from({ length: 1_001 }, () => randomUUID());
    await client.query(`
      INSERT INTO leaflogue.tags
        (library_id, id, name, normalized_name, revision, updated_at)
      SELECT $1, ids.id, 'Tag ' || ids.ordinality, 'tag ' || ids.ordinality, 1, now()
      FROM unnest($2::uuid[]) WITH ORDINALITY AS ids(id, ordinality)
    `, [libraryId, tagIds]);
    await client.query(`
      INSERT INTO leaflogue.book_tags (library_id, tag_id, book_id)
      SELECT $1, unnest($2::uuid[]), $3
    `, [libraryId, tagIds.slice(0, 500), sourceBookId]);
    await client.query(`
      INSERT INTO leaflogue.book_tags (library_id, tag_id, book_id)
      SELECT $1, unnest($2::uuid[]), $3
    `, [libraryId, tagIds.slice(500), targetBookId]);

    await expect(new PostgresLibraryMutations(client, libraryId).mergeBooks({
      sourceBookId: sourceBookId as never,
      targetBookId: targetBookId as never,
      expectedSourceRevision: 1,
      expectedTargetRevision: 1,
    })).rejects.toThrow("merged book can belong to at most 1000 tags");
    await expect(client.query<{ archived: boolean; revision: number }>(`
      SELECT archived, revision FROM leaflogue.books WHERE library_id = $1 ORDER BY title
    `, [libraryId])).resolves.toMatchObject({ rows: [
      { archived: false, revision: 1 },
      { archived: false, revision: 1 },
    ] });
  });

  it("brings a second installation up to date and keeps each device's identity and cursor", async () => {
    const first = device("first");
    const second = device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "Every room of the House keeps its weather.", noteMarkdown: "Tides" });
    first.library.createNote({ bookId: book.id, markdown: "A note about the whole book" });
    const collection = first.library.createCollection({ name: "Labyrinths", description: "Impossible places" });
    const tag = first.library.createTag({ name: "Favourite", color: "#eb6f92" });
    first.library.setBookCollectionMembership({ bookId: book.id, collectionId: collection.id, included: true });
    first.library.setBookTagMembership({ bookId: book.id, tagId: tag.id, included: true });
    first.library.setHighlightTagMembership({ bookId: book.id, highlightId: highlight.id, tagId: tag.id, included: true });
    await first.sync();

    second.library.createBook({ title: "Jonathan Strange & Mr Norrell" });
    await second.sync();
    await first.sync();

    expect(reading(second.library)).toEqual(reading(first.library));
    expect(organization(second.library)).toEqual(organization(first.library));
    expect(second.library.listCollections()).toMatchObject([{ name: "Labyrinths", bookCount: 1 }]);
    expect(second.library.listTags()).toMatchObject([{ name: "Favourite", bookCount: 1, highlightCount: 1 }]);
    expect(reading(first.library).map(({ title }) => title)).toEqual(["Jonathan Strange & Mr Norrell", "Piranesi"]);
    expect(first.library.getSyncState().deviceId).not.toBe(second.library.getSyncState().deviceId);
    expect(first.library.getSyncState().remoteCursor).toEqual(second.library.getSyncState().remoteCursor);
    expect(first.library.listPendingSyncChanges()).toEqual([]);
    expect(second.library.listPendingSyncChanges()).toEqual([]);

    const [secondCollection] = second.library.listCollections();
    const [secondTag] = second.library.listTags();
    second.library.deleteCollection({ id: secondCollection!.id, expectedRevision: secondCollection!.revision });
    second.library.deleteTag({ id: secondTag!.id, expectedRevision: secondTag!.revision });
    await second.sync();
    await first.sync();
    expect(first.library.listCollections()).toEqual([]);
    expect(first.library.listTags()).toEqual([]);
    expect(first.library.getBookOrganization(book.id)).toMatchObject({ collectionIds: [], tagIds: [], highlightTags: [] });

    // Delivering and pulling again changes nothing on either side.
    const before = reading(first.library);
    await first.sync();
    await second.sync();
    expect(reading(first.library)).toEqual(before);
    expect(reading(second.library)).toEqual(before);
  });

  it("syncs threads and passage membership, keeps same-name threads distinct, and never deletes passages with a thread", async () => {
    const first = device("first");
    const second = device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "The House" });
    const thread = first.library.createThread({ name: "Architecture", description: "Halls and tides" });
    first.library.setHighlightThreadMembership({
      bookId: book.id, highlightId: highlight.id, threadIds: [thread.id], expectedHighlightRevision: highlight.revision,
    });
    await first.sync();
    await second.sync();
    expect(second.library.listThreads()).toMatchObject([{ id: thread.id, name: "Architecture", description: "Halls and tides", passageCount: 1 }]);
    expect(second.library.getHighlightThreadIds(book.id, highlight.id)).toEqual([thread.id]);

    expect(() => second.library.createThread({ name: "architecture" })).toThrow("already in use");
    // Created offline on both desktops before either syncs.
    first.library.createThread({ name: "Tides" });
    second.library.createThread({ name: "tides" });
    await second.sync();
    await first.sync();
    await second.sync();
    const names = (library: LocalLibrary) => library.listThreads().map(({ id, name }) => ({ id, name })).sort((a, b) => a.id.localeCompare(b.id));
    expect(names(first.library)).toHaveLength(3);
    expect(names(second.library)).toEqual(names(first.library));

    const [shared] = second.library.listThreads().filter(({ id }) => id === thread.id);
    second.library.deleteThread({ id: thread.id, expectedRevision: shared!.revision });
    await second.sync();
    await first.sync();
    expect(first.library.listThreads().some(({ id }) => id === thread.id)).toBe(false);
    expect(first.library.getHighlightThreadIds(book.id, highlight.id)).toEqual([]);
    expect(reading(first.library)[0]!.highlights.map(({ text }) => text)).toEqual(["The House"]);
    expect(first.library.listPendingSyncChanges()).toEqual([]);
  });

  it("keeps every device's reading-status history, including concurrent offline changes and merges", async () => {
    const first = device("first");
    const second = device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const other = first.library.createBook({ title: "Piranesi (duplicate)" });
    const current = first.library.setBookReadingStatus({ id: book.id, status: "reading", expectedRevision: book.revision }).book;
    first.library.setBookReadingStatus({ id: other.id, status: "paused", expectedRevision: other.revision });
    await first.sync();
    await second.sync();
    const history = (library: LocalLibrary, id: string) =>
      library.listReadingStatusHistory(id as never).map(({ id: eventId, status }) => ({ eventId, status })).sort((a, b) => a.eventId.localeCompare(b.eventId));
    expect(history(second.library, book.id)).toEqual(history(first.library, book.id));

    // Both devices change status while offline; the book converges on one
    // status, and both changes stay in the history everywhere.
    first.library.setBookReadingStatus({ id: book.id, status: "finished", expectedRevision: current.revision });
    const onSecond = second.library.getBook(book.id)!;
    second.library.setBookReadingStatus({ id: book.id, status: "paused", expectedRevision: onSecond.revision });
    await first.sync();
    await second.sync();
    await first.sync();
    expect(history(first.library, book.id).map(({ status }) => status).sort()).toEqual(["finished", "paused", "reading"]);
    expect(history(second.library, book.id)).toEqual(history(first.library, book.id));
    expect(second.library.getBook(book.id)!.status).toBe(first.library.getBook(book.id)!.status);

    const target = first.library.getBook(book.id)!;
    const source = first.library.getBook(other.id)!;
    first.library.mergeBooks({ sourceBookId: other.id, targetBookId: book.id,
      expectedSourceRevision: source.revision, expectedTargetRevision: target.revision });
    await first.sync();
    await second.sync();
    expect(history(second.library, book.id)).toEqual(history(first.library, book.id));
    expect(history(second.library, book.id).map(({ status }) => status)).toContain("paused");

    const fresh = device("fresh");
    await fresh.sync();
    expect(history(fresh.library, book.id)).toEqual(history(first.library, book.id));
  });

  it("picks the web's daily quote from the synced daily-media choice, defaulting to every medium", async () => {
    const laptop = device("daily-media-laptop");
    const film = laptop.library.createWork({ medium: "film", title: "Arrival" });
    const quote = laptop.library.createHighlight({ bookId: film.id, text: "Language is the foundation of civilization." });
    await laptop.sync();
    const web = new PostgresLibraryMutations(client, libraryId);
    // No setting stored yet: every medium counts, as on the desktop.
    const first = await web.ensureDailySelection({ id: randomUUID() as never, timezone: "UTC" });
    expect(first.highlightId).toBe(quote.id);

    const book = laptop.library.createBook({ title: "Piranesi" });
    laptop.library.createHighlight({ bookId: book.id, text: "The Beauty of the House is immeasurable." });
    laptop.library.setDailyMedia(["book"], laptop.library.getDailyMedia().revision);
    await laptop.sync();
    const next = await web.ensureDailySelection({ id: randomUUID() as never, timezone: "UTC", another: true });
    expect(next.highlightId).not.toBe(quote.id);
  });

  it("settles two devices' offline daily picks on the earlier one and shares later reselection", async () => {
    const first = device("first");
    const second = device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    for (const text of ["One", "Two", "Three"]) first.library.createHighlight({ bookId: book.id, text });
    await first.sync();
    await second.sync();

    const earlier = first.library.ensureDailyHighlight({ timezone: "UTC" })!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const later = second.library.ensureDailyHighlight({ timezone: "UTC" })!;
    expect(later.selection.id).not.toBe(earlier.selection.id);
    await second.sync();
    await first.sync();
    await second.sync();
    const picks = (library: LocalLibrary) => library.listDailySelections().map(({ id, highlightId }) => ({ id, highlightId }));
    expect(picks(first.library)).toEqual([{ id: earlier.selection.id, highlightId: earlier.selection.highlightId }]);
    expect(picks(second.library)).toEqual(picks(first.library));

    const another = second.library.ensureDailyHighlight({ timezone: "UTC", another: true })!;
    expect(another.selection.id).toBe(earlier.selection.id);
    await second.sync();
    await first.sync();
    expect(first.library.getDailyHighlight("UTC")?.selection).toMatchObject({ id: earlier.selection.id, highlightId: another.selection.highlightId });
    expect(first.library.listPendingSyncChanges()).toEqual([]);
    expect(second.library.listPendingSyncChanges()).toEqual([]);

    const fresh = device("fresh");
    await fresh.sync();
    expect(picks(fresh.library)).toEqual(picks(first.library));
  });

  it("converges after concurrent offline edits and keeps the losing note for review", async () => {
    const first = device("first");
    const second = device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const note = first.library.createNote({ bookId: book.id, markdown: "Shared start" });
    await first.sync();
    await second.sync();

    first.library.updateNote({ id: note.id, bookId: book.id, expectedRevision: note.revision, markdown: "Written on the first device" });
    const onSecond = second.library.getBookContents(book.id)!.standaloneNotes[0]!;
    second.library.updateNote({ id: onSecond.id, bookId: book.id, expectedRevision: onSecond.revision, markdown: "Written on the second device" });
    await first.sync();
    await second.sync();
    await first.sync();

    expect(reading(first.library)).toEqual(reading(second.library));
    const kept = reading(first.library)[0]!.standaloneNotes[0]!.markdown;
    const lost = kept === "Written on the first device" ? "Written on the second device" : "Written on the first device";
    const preserved = [first.library, second.library].flatMap((library) => library.listSyncConflicts().conflicts);
    expect(preserved.map((conflict) => conflict.preservedBody)).toContain(lost);
    expect(preserved.every((conflict) => conflict.currentBody === kept)).toBe(true);
  });

  it("preserves concurrent same-name collections and tags as distinct records", async () => {
    const first = device("first");
    const second = device("second");
    await first.sync();
    await second.sync();

    first.library.createCollection({ name: "Favourites" });
    second.library.createCollection({ name: "favourites" });
    first.library.createTag({ name: "Architecture" });
    second.library.createTag({ name: "ARCHITECTURE" });
    await first.sync();
    await second.sync();
    await first.sync();

    expect(first.library.listCollections().map(({ name }) => name.toLowerCase())).toEqual(["favourites", "favourites"]);
    expect(second.library.listCollections().map(({ id, name, revision }) => ({ id, name, revision })))
      .toEqual(first.library.listCollections().map(({ id, name, revision }) => ({ id, name, revision })));
    expect(first.library.listTags().map(({ name }) => name.toLowerCase())).toEqual(["architecture", "architecture"]);
    expect(second.library.listTags().map(({ id, name, revision }) => ({ id, name, revision })))
      .toEqual(first.library.listTags().map(({ id, name, revision }) => ({ id, name, revision })));
  });

  it("lets a deletion win over a concurrent edit everywhere without losing the edit", async () => {
    const first = device("first");
    const second = device("second");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "The House" });
    await first.sync();
    await second.sync();

    first.library.deleteHighlight({ id: highlight.id, bookId: book.id, expectedRevision: highlight.revision });
    const onSecond = second.library.getBookContents(book.id)!.highlights[0]!;
    second.library.updateHighlight({ id: onSecond.id, bookId: book.id, text: "The House, revised", expectedRevision: onSecond.revision });
    await second.sync();
    await first.sync();
    await second.sync();

    expect(reading(first.library)[0]!.highlights).toEqual([]);
    expect(reading(second.library)[0]!.highlights).toEqual([]);
    const preserved = [first.library, second.library].flatMap((library) => library.listSyncConflicts().conflicts);
    expect(preserved).toEqual([expect.objectContaining({ kind: "highlight", preservedBody: "The House, revised", restore: "copy" })]);

    // Restoring on the device that holds it syncs as a new passage everywhere.
    const holder = [first, second].find(({ library }) => library.listSyncConflicts().total === 1)!;
    const [conflict] = holder.library.listSyncConflicts().conflicts;
    expect(holder.library.resolveSyncConflict({ id: conflict!.id, resolution: "restore", expectedRevision: conflict!.currentRevision })).toBe(true);
    await holder.sync();
    await first.sync();
    await second.sync();
    expect(reading(first.library)[0]!.highlights.map(({ text }) => text)).toEqual(["The House, revised"]);
    expect(reading(second.library)).toEqual(reading(first.library));
  });

  it("resumes cleanly after the connection drops part-way through a delivery", async () => {
    const first = device("first");
    await first.sync();
    const book = first.library.createBook({ title: "Piranesi" });
    for (const text of ["One", "Two", "Three", "Four"]) first.library.createHighlight({ bookId: book.id, text });
    const queued = first.library.listPendingSyncChanges().length;
    let remaining = 12;
    let dropped = false;
    const flaky: PostgresClient = {
      ...client,
      query: async (text, values) => {
        if (remaining-- <= 0) {
          // A server aborts the open transaction when its connection drops.
          if (!dropped) await client.query("ROLLBACK");
          dropped = true;
          throw Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" });
        }
        return client.query(text, values);
      },
    };
    const interrupted = await createSyncRunner({ ledger: first.library, transport: new PostgresSyncTransport(flaky, libraryId) }).run();
    // Some changes landed before the drop and were acknowledged; the rest wait.
    expect(interrupted).toMatchObject({ status: "failed", problem: { phase: "push", kind: "unreachable" } });
    expect(first.library.listPendingSyncChanges().length).toBeGreaterThan(0);
    expect(first.library.listPendingSyncChanges().length).toBeLessThan(queued);
    expect((interrupted as { pushed: number }).pushed).toBe(queued - first.library.listPendingSyncChanges().length);

    await first.sync();
    expect(first.library.listPendingSyncChanges()).toEqual([]);
    const second = device("second");
    await second.sync();
    expect(reading(second.library)[0]!.highlights.map(({ text }) => text).sort()).toEqual(["Four", "One", "Three", "Two"]);
  });

  it("repopulates a replaced provider when only a receiving replica survives", async () => {
    const first = device("first");
    const book = first.library.createBook({ title: "Piranesi" });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "The House" });
    const collection = first.library.createCollection({ name: "Labyrinths" });
    const tag = first.library.createTag({ name: "Architecture" });
    first.library.setBookCollectionMembership({ bookId: book.id, collectionId: collection.id, included: true });
    first.library.setHighlightTagMembership({ bookId: book.id, highlightId: highlight.id, tagId: tag.id, included: true });
    await first.sync();
    const receiver = device("receiver");
    await receiver.sync();
    expect(reading(receiver.library)).toEqual(reading(first.library));

    // The operator restores an empty database: the old cursor is now ahead of it.
    await client.query("TRUNCATE leaflogue.libraries CASCADE");
    await client.query("INSERT INTO leaflogue.libraries (id, name) VALUES ($1, $2)", [libraryId, "Shared"]);
    // The originating installation is unavailable. The receiver is the only
    // source from which the provider can recover.
    await receiver.sync();

    const fresh = device("fresh");
    await fresh.sync();
    expect(reading(fresh.library)).toEqual(reading(receiver.library));
    expect(organization(fresh.library)).toEqual(organization(receiver.library));
  });
});

describe("sending many new records to PostgreSQL together", () => {
  /** Every kind of record, with memberships, history, positions and links. */
  function variedLibrary(): LocalLibrary {
    const { library } = device("varied");
    const collection = library.createCollection({ name: "Labyrinths" });
    const tag = library.createTag({ name: "Architecture" });
    const thread = library.createThread({ name: "Tides" });
    const works = [
      library.createBook({ title: "Piranesi", authors: ["Susanna Clarke"], isbn13: "9781635575637" }),
      library.createBook({ title: "Jonathan Strange", authors: ["Susanna Clarke"] }),
      library.createWork({ medium: "film", title: "Arrival", releaseYear: 2016, details: { durationSeconds: 6_960 } }),
      library.createWork({ medium: "show", title: "Mushishi" }),
      library.createWork({ medium: "film", title: "Stalker" }),
    ];
    const [book, second, film, show, other] = works as [typeof works[0], ...typeof works];
    for (const number of [1, 2]) library.createContainedWork({ parentId: show!.id, work: { medium: "episode", title: `Episode ${number}` }, season: 1, number });
    library.createWorkLink({ kind: "adaptation", fromWorkId: film!.id, toWorkId: book.id });
    library.createWorkLink({ kind: "adaptation", fromWorkId: other!.id, toWorkId: book.id });
    library.createWorkLink({ kind: "same-story", fromWorkId: film!.id, toWorkId: second!.id });
    for (const work of [book, second!]) library.setBookCollectionMembership({ bookId: work.id, collectionId: collection.id, included: true });
    library.setBookTagMembership({ bookId: book.id, tagId: tag.id, included: true });
    library.setBookReadingStatus({ id: book.id, status: "reading", expectedRevision: library.getBook(book.id)!.revision });
    library.setBookReadingStatus({ id: book.id, status: "finished", expectedRevision: library.getBook(book.id)!.revision });
    for (let index = 0; index < 12; index += 1) {
      const quote = library.createHighlight({ bookId: index % 3 ? book.id : second!.id, text: `Passage ${index} "ünïcödé" \\ ✓`,
        ...(index % 2 ? { sourceLocation: `loc ${index}`, colour: "purple" as const } : { location: { kind: "page", version: 1, page: index + 1 } as const }),
        ...(index % 4 ? {} : { noteMarkdown: `A note on ${index}` }) });
      if (index % 5 === 0) library.setHighlightTagMembership({ bookId: quote.bookId, highlightId: quote.id, tagId: tag.id, included: true });
      if (index % 6 === 0) library.setHighlightThreadMembership({ bookId: quote.bookId, highlightId: quote.id, threadIds: [thread.id], expectedHighlightRevision: library.getBookContents(quote.bookId)!.highlights.find(({ id }) => id === quote.id)!.revision });
    }
    const reflection = library.createNote({ bookId: film!.id, markdown: "A reflection" });
    library.setNoteMembership({ workId: film!.id, noteId: reflection.id, expectedRevision: 1, tagIds: [tag.id], threadIds: [thread.id] });
    library.createNote({ bookId: book.id, markdown: "Another\n\nwith a line" });
    const gone = library.createNote({ bookId: book.id, markdown: "Gone" });
    library.deleteNote({ id: gone.id, bookId: book.id, expectedRevision: 1 });
    return library;
  }

  function changesOf(library: LocalLibrary): ResolvedSyncChange[] {
    const ledger = library.syncLedgerFor(POSTGRES_SYNC_CAPABILITIES);
    ledger.bootstrapSync({ generation: 1, afterSequence: 0 });
    const batch = ledger.resolvePendingSyncChanges();
    expect(batch.hasMore).toBe(false);
    return [...batch.changes];
  }

  async function emptyLibrary(): Promise<string> {
    const id = randomUUID();
    await client.query("INSERT INTO leaflogue.libraries (id, name) VALUES ($1, 'Compared')", [id]);
    return id;
  }

  /** What a library holds, without the clock and the change numbers. */
  async function stored(id: string): Promise<Record<string, unknown>> {
    const membership = ["created_at", "added_at"];
    const ignored: Record<string, readonly string[]> = {
      books: ["created_at"], highlights: [], notes: [], collections: [], tags: [], threads: [], work_links: [],
      collection_books: membership, book_tags: membership, highlight_tags: membership, thread_highlights: membership,
      note_tags: membership, thread_notes: membership, reading_status_events: ["sequence"], synced_writers: ["applied_at"],
      sync_tombstones: [], sync_conflicts: [],
    };
    const held: Record<string, unknown> = {};
    for (const [table, columns] of Object.entries(ignored)) {
      const rows = await client.query<{ row: Record<string, unknown> }>(
        `SELECT to_jsonb(t) - $2::text[] AS row FROM leaflogue.${table} AS t WHERE library_id = $1`,
        [id, ["library_id", "updated_at", "deleted_at", ...columns]]);
      held[table] = rows.rows.map(({ row }) => JSON.stringify(row)).sort();
    }
    held.announced = (await client.query("SELECT DISTINCT entity_type, entity_id::text AS id FROM leaflogue.sync_changes WHERE library_id = $1 ORDER BY 1, 2", [id])).rows;
    return held;
  }

  it("stores exactly what sending them one at a time does, and takes a repeat as delivered", async () => {
    const changes = changesOf(variedLibrary());
    const [single, together] = [await emptyLibrary(), await emptyLibrary()];
    const mutations = new PostgresLibraryMutations(client, single);
    for (const { change } of changes) await expect(mutations.applySyncedChange(change)).resolves.toBe("applied");
    const expected = await stored(single);
    expect((expected.highlights as string[]).length).toBe(12);

    const transport = new PostgresSyncTransport(client, together);
    const operations = changes.flatMap(({ entries }) => entries.map((entry) => `${entry.deviceId}:${entry.sequence}`));
    await expect(transport.submit(changes)).resolves.toEqual({ operationIds: operations });
    expect(await stored(together)).toEqual(expected);
    // Delivered again, as after a lost acknowledgement: nothing changes.
    await expect(transport.submit(changes)).resolves.toEqual({ operationIds: operations });
    expect(await stored(together)).toEqual(expected);
  });

  it("keeps the changes before one that fails, and names its reason", async () => {
    const { library } = device("failing");
    const book = library.createBook({ title: "Piranesi" });
    for (let index = 0; index < 6; index += 1) library.createHighlight({ bookId: book.id, text: `Passage ${index}` });
    const changes = changesOf(library);
    const broken = changes.map((resolved, index) => index === 4 && resolved.change.entityType === "highlight" && resolved.change.operation === "upsert"
      ? { ...resolved, change: { ...resolved.change, highlight: { ...resolved.change.highlight, bookId: randomUUID() as typeof book.id } } } : resolved);
    const result = await new PostgresSyncTransport(client, libraryId).submit(broken);
    expect(result.failure).toMatchObject({ message: expect.stringMatching(/no longer exists/) });
    expect(result.operationIds).toEqual(changes.slice(0, 4).flatMap(({ entries }) => entries.map((entry) => `${entry.deviceId}:${entry.sequence}`)));
    expect((await client.query("SELECT id FROM leaflogue.highlights WHERE library_id = $1", [libraryId])).rows).toHaveLength(3);
  });

  it("leaves a record another device already sent to the usual rules, and still sends the rest", async () => {
    const { library } = device("mixed");
    const book = library.createBook({ title: "Piranesi" });
    const quotes = Array.from({ length: 5 }, (_, index) => library.createHighlight({ bookId: book.id, text: `Passage ${index}` }));
    const changes = changesOf(library);
    const target = changes.findIndex(({ change }) => change.entityType === "highlight" && change.operation === "upsert" && change.highlight.id === quotes[2]!.id);
    const mutations = new PostgresLibraryMutations(client, libraryId);
    await mutations.applySyncedChange(changes[0]!.change);
    const mine = changes[target]!.change as Extract<SyncedChange, { entityType: "highlight"; operation: "upsert" }>;
    await mutations.applySyncedChange({ ...mine, deviceId: "ffffffff-0000-4000-8000-000000000000", deviceRevision: 9,
      highlight: { ...mine.highlight, text: "Theirs" } });
    await expect(new PostgresSyncTransport(client, libraryId).submit(changes)).resolves.not.toHaveProperty("failure");
    const texts = (await client.query<{ text: string }>("SELECT text FROM leaflogue.highlights WHERE library_id = $1 ORDER BY text", [libraryId])).rows.map(({ text }) => text);
    expect(texts).toEqual(["Passage 0", "Passage 1", "Passage 3", "Passage 4", "Theirs"]);
    // The losing words are kept for review, as when it is sent alone.
    expect((await client.query("SELECT losing_body FROM leaflogue.sync_conflicts WHERE library_id = $1", [libraryId])).rows).toEqual([{ losing_body: "Passage 2" }]);
  });

  it("holds a quote to its limit of notes across one batch", async () => {
    const { library } = device("many-notes");
    const book = library.createBook({ title: "Piranesi" });
    const quote = library.createHighlight({ bookId: book.id, text: "The House" });
    const note = library.createNote({ bookId: book.id, highlightId: quote.id, markdown: "First" });
    const changes = changesOf(library);
    const own = changes.find(({ change }) => change.entityType === "note")!;
    const template = own.change as Extract<SyncedChange, { entityType: "note"; operation: "upsert" }>;
    expect(template.note.id).toBe(note.id);
    const many = Array.from({ length: MAX_NOTES_PER_HIGHLIGHT + 1 }, () => ({ entries: own.entries,
      change: { ...template, note: { ...template.note, id: randomUUID() as typeof note.id } } }));
    const result = await new PostgresSyncTransport(client, libraryId).submit([...changes.filter((change) => change !== own), ...many]);
    expect(result.failure).toBeInstanceOf(Error);
    expect((await client.query("SELECT id FROM leaflogue.notes WHERE library_id = $1", [libraryId])).rows).toHaveLength(MAX_NOTES_PER_HIGHLIGHT);
  });

  it("lets a rename on the web reach the device that sent the book with many quotes", async () => {
    const { library, sync } = device("renamed-on-web");
    const book = library.createBook({ title: "Piranesi" });
    for (let index = 0; index < 50; index += 1) library.createHighlight({ bookId: book.id, text: `Passage ${index}` });
    await sync();
    const { revision } = (await client.query<{ revision: number }>("SELECT revision::integer AS revision FROM leaflogue.books WHERE id = $1", [book.id])).rows[0]!;
    await new PostgresLibraryMutations(client, libraryId).updateBookMetadata({ id: book.id, title: "Piranesi, renamed", authors: [], expectedRevision: revision });
    await sync();
    expect(library.getBook(book.id)?.title).toBe("Piranesi, renamed");
  });

  it("sends a page of new quotes in a few statements", async () => {
    const { library } = device("counted");
    const book = library.createBook({ title: "Piranesi" });
    for (let index = 0; index < 80; index += 1) library.createHighlight({ bookId: book.id, text: `Passage ${index}` });
    const changes = changesOf(library);
    let queries = 0;
    const counting: PostgresClient = { ...client, query: (text, values) => { queries += 1; return client.query(text, values); } };
    await expect(new PostgresSyncTransport(counting, libraryId).submit(changes)).resolves.not.toHaveProperty("failure");
    // The one book goes alone; the 80 quotes, once over a dozen statements each, share one transaction.
    expect(queries).toBeLessThan(30);
  });
});
