// Upgrades a library from every schema version that shipped to this commit, and
// kills the upgrade at each step. See "Upgrade tests" in CONTRIBUTING.md.
import { defineConfig, gitReleases } from "vanwinkle";

/** Sorted, so that two reads of the same library compare equal. */
const byId = (items) => [...items].sort((first, second) => first.id.localeCompare(second.id));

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
  fixtures: { dir: "./fixtures", walPending: 1 },
  crash: { twoCopies: true },
  refusal: /newer than this Leaflogue build/,
  // Newer versions may show more about a book than older ones, but not less.
  probeMatch: "subset",
  expect: {
    changes: {
      sync_deferred_colours: "migration 21 applies the deferred colours and drops the table",
      sync_outbox: "migration 27 clears the queue of a library that never synced, as every fixture is; connecting queues every record afresh",
    },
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
  ],
  runtime: {
    open: (storage, path) => new storage.LocalLibrary(path),
    close: (library) => library.close(),

    // Runs once per schema version, on the version that shipped it.
    seed(library) {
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
