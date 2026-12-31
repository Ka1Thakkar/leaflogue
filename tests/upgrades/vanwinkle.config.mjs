// Upgrades a library from every schema version that shipped to this commit, and
// kills the upgrade at each step. See "Upgrade tests" in CONTRIBUTING.md.
import { defineConfig, gitReleases } from "vanwinkle";

/** Sorted, so that two reads of the same library compare equal. */
const byId = (items) => [...items].sort((first, second) => first.id.localeCompare(second.id));

/** An import, colours, a setting, and changes from another device: what sync and import tables hold. */
function synced(library) {
  const mine = library.createBook({ title: "Book: Synced" });
  library.createHighlight({ bookId: mine.id, text: "Green words.", colour: "green" });
  const document = (note) => ({
    formatVersion: 1,
    books: [{ providerRecordId: "book-1", title: "Book: Imported", authors: ["Dee Demo"] }],
    annotations: [{ providerRecordId: "mark-1", bookProviderRecordId: "book-1", text: "Imported words. é", note }],
  });
  const source = { id: "5a540f21-7f61-44d7-89a5-f1b4643ce26c", name: "My export" };
  for (const note of ["First note", "Changed note"]) {
    library.importDocument({ document: document(note), fileName: "export.json", provider: "portable", source, warnings: [] });
  }
  // What the app does when the sync server does not know colours yet; schemas 19 and 20 only.
  library.prepareHighlightColourSync?.(23);

  library.bootstrapSync({ generation: 1, afterSequence: 0 });
  const deviceId = "ffffffff-0000-4000-8000-000000000000";
  const bookId = "10000000-0000-4000-8000-000000000000";
  const at = { createdAt: 1700000000000, updatedAt: 1700000000000, revision: 1 };
  const highlight = (id, text) => ({
    entityType: "highlight", operation: "upsert", deviceId, deviceRevision: 1, tagIds: [], threadIds: [], highlight: { id, bookId, text, ...at },
  });
  const gone = "21000000-0000-4000-8000-000000000000";
  [
    {
      entityType: "book", operation: "upsert", deviceId, deviceRevision: 1, collectionIds: [], tagIds: [],
      book: { id: bookId, title: "Book: From elsewhere", authors: ["Eve Else"], status: "unread", archived: false, highlightCount: 0, ...at },
    },
    highlight("20000000-0000-4000-8000-000000000000", "Written on another device."),
    highlight(gone, "Deleted on another device."),
    { entityType: "highlight", operation: "tombstone", deviceId, deviceRevision: 2, bookId, entityId: gone, deletedAt: 1700000001000 },
  ].forEach((change, index) => {
    const outcome = library.applyIncomingSyncedChange({
      change, sequence: index + 1,
      expectedCursor: { generation: 1, afterSequence: index }, nextCursor: { generation: 1, afterSequence: index + 1 },
    });
    if (outcome !== "applied") throw new Error(`${change.entityType} ${change.operation}: ${outcome}`);
  });
  // The only setting kept in the library, since 1.0.0. Set last: with it, an older sync server is refused.
  library.setDailyMedia?.(["book", "film"], 0);
}

/** How to build the storage code of a version from its commit. */
const build = {
  entry: "packages/storage/src/index.ts",
  alias: {
    "@leaflogue/contracts": "packages/contracts/src/index.ts",
    "@leaflogue/domain": "packages/domain/src/index.ts",
  },
  include: ["packages/storage", "packages/contracts", "packages/domain"],
};

/**
 * v0.1.1-beta.6 was published on 17 November 2026 with schema 19 and rebuilt
 * under the same tag eight days later with schema 20. The tag only has the
 * second build, so the first is named here.
 */
const firstBeta6 = {
  id: "v0.1.1-beta.6-first",
  schemaVersion: 19,
  source: { ...build, repo: "../..", commit: "1bcfb070dda676eb86d8f549c42c31fac2918b58" },
};

export default defineConfig({
  subject: "leaflogue",
  database: "library.sqlite",
  // Without the device identity, Leaflogue takes the library for one copied to a new device.
  sidecars: ["library.sqlite.device-id"],
  deterministic: true,
  discover: {
    sources: [{ repo: "../..", ref: "HEAD" }],
    tags: "v*",
    file: "packages/storage/src/migrations.ts",
  },
  releases: [firstBeta6, ...gitReleases(new URL("./releases.json", import.meta.url), build)]
    .sort((first, second) => first.schemaVersion - second.schemaVersion),
  fixtures: { dir: "./fixtures", walPending: 1, seeds: ["synced"] },
  crash: { twoCopies: true },
  refusal: /newer than this Leaflogue build/,
  // Newer versions may show more about a book than older ones, but not less.
  probeMatch: "subset",
  expect: {
    changes: {
      sync_deferred_colours: "migration 21 applies the deferred colours and drops the table",
      "highlights.revision": "migration 21 sends deferred colours again, as a new revision",
      sync_outbox: "migration 21 queues those highlights again; migration 27 clears the queue of a library that never synced, as connecting queues every record afresh",
    },
    // Migration 21 takes these from SQLite's clock, which is not frozen.
    volatile: ["highlights.updated_at", "sync_outbox.created_at"],
    empty: { settings: "no version wrote to it before 1.0.0" },
    leftovers: {
      "library.before-upgrade.schema-*.sqlite.<uuid>.tmp": {
        reason: "another copy of the app may be writing it",
        goneAfterMinutes: 61,
      },
    },
  },
  invariants: [
    // Migration 22 turned books into works. Every fixture's books must still be books.
    { name: "a book is still a book", sql: "SELECT id FROM books WHERE title LIKE 'Book: %' AND medium != 'book'" },
    // The queue also records what this device wrote, so a library that has synced needs it.
    { name: "a synced library keeps its queue", sql: "SELECT 1 FROM sync_state WHERE snapshot_required = 0 AND NOT EXISTS (SELECT 1 FROM sync_outbox)" },
  ],
  runtime: {
    open: (storage, path) => new storage.LocalLibrary(path),
    close: (library) => library.close(),

    // Runs on the version that shipped each schema: once as is, and once named "synced".
    seed(library, release, storage, name) {
      if (name === "synced") synced(library);
      const garden = library.createBook({ title: "Book: The Glass Garden", authors: ["Ada Example"] });
      const harbour = library.createBook({ title: "Book: A Quiet Harbour", authors: ["Ben Sample", "Cleo Test"] });
      const archived = library.createBook({ title: "Book: Put away" });
      const quote = library.createHighlight({ bookId: garden.id, text: "Every pane remembers the rain.", sourceLocation: "loc 120" });
      const edited = library.createHighlight({ bookId: garden.id, text: "First words." });
      library.createHighlight({ bookId: harbour.id, text: "The boats kept their own time. ünïcödé ✓" });
      library.updateHighlight({ id: edited.id, bookId: garden.id, text: "Better words.", expectedRevision: edited.revision });
      library.createNote({ bookId: garden.id, highlightId: quote.id, markdown: "A note **on a quote**." });
      library.createNote({ bookId: harbour.id, markdown: "A note on its own, with a [link](https://example.invalid)." });
      library.setBookArchived({ id: archived.id, archived: true, expectedRevision: archived.revision });

      const collection = library.createCollection({ name: "Summer" });
      const tag = library.createTag({ name: "favourite" });
      const thread = library.createThread({ name: "Weather" });
      library.setBookCollectionMembership({ bookId: garden.id, collectionId: collection.id, included: true });
      library.setBookTagMembership({ bookId: harbour.id, tagId: tag.id, included: true });
      const revision = library.getBookContents(garden.id).highlights.find((highlight) => highlight.id === quote.id).revision;
      library.setHighlightThreadMembership({ bookId: garden.id, highlightId: quote.id, threadIds: [thread.id], expectedHighlightRevision: revision });
      library.setBookReadingStatus({ id: harbour.id, status: "reading", expectedRevision: library.getBook(harbour.id).revision });

      // Films, shows and the rest arrived with schema 22, first shipped as 25.
      if (typeof library.createWork !== "function") return;
      const film = library.createWork({ medium: "film", title: "The Long Pane" });
      const show = library.createWork({ medium: "show", title: "Harbour Lights" });
      library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: "Low Tide" }, season: 1, number: 1 });
      library.createWorkLink({ kind: "same-story", fromWorkId: garden.id, toWorkId: film.id });
      library.createHighlight({ bookId: film.id, text: "Leave the window open." });
    },

    // What a reader sees.
    probe(library) {
      return {
        books: byId(library.listBooks({ includeArchived: true })).map((book) => {
          const { highlights, standaloneNotes } = library.getBookContents(book.id);
          return {
            id: book.id,
            title: book.title,
            authors: book.authors,
            archived: book.archived,
            status: book.status,
            highlights: byId(highlights).map(({ id, text, sourceLocation, notes }) => ({
              id, text, sourceLocation, notes: byId(notes ?? []).map((note) => ({ id: note.id, markdown: note.markdown })),
            })),
            notes: byId(standaloneNotes).map(({ id, markdown }) => ({ id, markdown })),
            history: library.listReadingStatusHistory(book.id),
          };
        }),
        threads: byId(library.listThreads()).map(({ id, name }) => ({ id, name })),
        collections: byId(library.listCollections()).map(({ id, name }) => ({ id, name })),
        tags: byId(library.listTags()).map(({ id, name }) => ({ id, name })),
        ...(typeof library.listWorks === "function" ? {
          works: byId(library.listWorks({ limit: 100 }).items).map(({ id, title, medium }) => ({ id, title, medium })),
        } : {}),
      };
    },
  },
});
