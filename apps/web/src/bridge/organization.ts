import type {
  BookId,
  BookOrganization,
  Collection,
  CollectionId,
  DailySelection,
  DailySelectionId,
  LeaflogueBridge,
  Tag,
  TagId,
  Thread,
  ThreadId,
  ThreadMembershipReceipt,
} from "@leaflogue/contracts";
import { BackendError } from "../transport/transport";
import { newId, type LibraryClient } from "./client";
import { passageNotes, toCollection, toTag, toThread, type WireCollection, type WirePassage, type WireShelfBook, type WireTag, type WireThread, type WireThreadDetails } from "./wire";

/**
 * Where a library's organization is read from: the shelf, and one entry
 * read on its own. Books on a backend that holds only books; every work on
 * one that serves them all (see `shelfReads`).
 */
export interface ShelfReads {
  shelf(): Promise<readonly WireShelfBook[]>;
  one(id: BookId): Promise<WireShelfBook | null>;
  /** Every entry, archived ones too, where the backend can list them in one read. */
  readonly all?: () => Promise<readonly WireShelfBook[]>;
}

/** Every work's shelf reads when the backend serves every medium, else the book shelf's. */
export function shelfReads(client: LibraryClient, everyMedium: boolean): ShelfReads {
  return everyMedium ? {
    shelf: () => client.query<WireShelfBook[]>("browse:works"),
    one: (workId) => client.query<WireShelfBook | null>("browse:work", { workId }),
    all: () => client.query<WireShelfBook[]>("browse:works", { includeArchived: true }),
  } : {
    shelf: () => client.query<WireShelfBook[]>("browse:books"),
    one: (bookId) => client.query<WireShelfBook | null>("browse:book", { bookId }),
  };
}

export function createOrganization(client: LibraryClient, reads: ShelfReads = shelfReads(client, false)): LeaflogueBridge["organization"] {
  // The library page asks for every work's organization at once; requests
  // made together share one read of the shelf instead of one each.
  let shelf: Promise<ReadonlyMap<string, WireShelfBook>> | undefined;
  function shelfBooks(): Promise<ReadonlyMap<string, WireShelfBook>> {
    if (shelf) return shelf;
    const current = reads.shelf().then((books) => new Map(books.map((book) => [book.id, book])));
    shelf = current;
    const forget = () => { if (shelf === current) shelf = undefined; };
    current.then(forget, forget);
    return current;
  }

  /**
   * A book's collections and tags. Its passages' tags are left out: each
   * passage already carries its own (see getBookContents), and reading them
   * here would mean paging through every passage of every book.
   */
  function organizationOf(bookId: BookId, book: WireShelfBook): BookOrganization {
    return { bookId, collectionIds: book.collectionIds, tagIds: book.tagIds, highlightTags: [] };
  }

  async function readBook(bookId: BookId): Promise<BookOrganization | undefined> {
    const book = await reads.one(bookId);
    return book ? organizationOf(bookId, book) : undefined;
  }

  // Requests made in the same turn are counted, so a page asking about one
  // book reads that book alone rather than the whole shelf.
  let asked: { readonly ids: Set<BookId>; readonly many: Promise<boolean> } | undefined;
  function askedWithOthers(bookId: BookId): Promise<boolean> {
    if (!asked) {
      const ids = new Set<BookId>();
      asked = { ids, many: new Promise((resolve) => queueMicrotask(() => { asked = undefined; resolve(ids.size > 1); })) };
    }
    asked.ids.add(bookId);
    return asked.many;
  }

  async function getBook(bookId: BookId): Promise<BookOrganization | undefined> {
    if (!await askedWithOthers(bookId)) return readBook(bookId);
    // Archived books are not on the shelf, so they are read on their own.
    const book = (await shelfBooks()).get(bookId);
    return book ? organizationOf(bookId, book) : readBook(bookId);
  }

  const all = reads.all;

  async function refreshed(bookId: BookId): Promise<BookOrganization> {
    const organization = await readBook(bookId);
    if (!organization) throw new BackendError("That book is no longer in your library.", "LEAFLOGUE_NOT_FOUND");
    return organization;
  }

  return {
    listCollections: async () => (await client.query<WireCollection[]>("browse:collections")).map(toCollection),
    listTags: async () => (await client.query<WireTag[]>("browse:tags")).map(toTag),
    getBook,
    // The library page's every-work organization, archived works included, in one read.
    ...(all ? { listBooks: async () => (await all()).map((book) => organizationOf(book.id as BookId, book)) } : {}),
    createCollection: (input) => client.mutation<Collection>("organizationRuntime:createCollection", { id: newId<CollectionId>(), ...input }),
    updateCollection: (input) => client.mutation<Collection>("organizationRuntime:updateCollection", { ...input }),
    deleteCollection: async (input) => { await client.mutation("organizationRuntime:deleteCollection", { ...input }); },
    createTag: (input) => client.mutation<Tag>("organizationRuntime:createTag", { id: newId<TagId>(), ...input }),
    updateTag: (input) => client.mutation<Tag>("organizationRuntime:updateTag", { ...input }),
    deleteTag: async (input) => { await client.mutation("organizationRuntime:deleteTag", { ...input }); },
    async setBookCollection(input) {
      await client.mutation("organizationRuntime:setBookCollectionMembership", { ...input });
      return refreshed(input.bookId);
    },
    async setBookTag(input) {
      await client.mutation("organizationRuntime:setBookTagMembership", { ...input });
      return refreshed(input.bookId);
    },
    async setHighlightTag(input) {
      await client.mutation("organizationRuntime:setHighlightTagMembership", { ...input });
      return refreshed(input.bookId);
    },
  };
}

export function createThreads(client: LibraryClient): LeaflogueBridge["threads"] {
  return {
    list: async () => (await client.query<WireThread[]>("browse:threads")).map(toThread),
    async get(id) {
      const thread = await client.query<WireThreadDetails | null>("browse:thread", { threadId: id });
      if (!thread) return undefined;
      return {
        thread: toThread(thread),
        passages: thread.passages.map((passage) => ({
          highlightId: passage.id,
          bookId: passage.bookId,
          bookTitle: passage.bookTitle,
          authors: passage.bookAuthors,
          text: passage.text,
          ...(passage.sourceLocation !== undefined ? { sourceLocation: passage.sourceLocation } : {}),
        ...(passage.colour !== undefined ? { colour: passage.colour } : {}),
          notes: passageNotes(passage),
          addedAt: passage.addedAt,
        })),
      };
    },
    async getHighlightMembership(_bookId, highlightId) {
      const memberships = await client.query<{ readonly threadIds: readonly ThreadId[] }>("browse:highlightMemberships", { highlightId });
      return memberships.threadIds;
    },
    create: (input) => client.mutation<Thread>("threadRuntime:createThread", { id: newId<ThreadId>(), ...input }),
    update: (input) => client.mutation<Thread>("threadRuntime:updateThread", { ...input }),
    delete: async (input) => { await client.mutation("threadRuntime:deleteThread", { ...input }); },
    setHighlightMembership: (input) => client.mutation<ThreadMembershipReceipt>("threadRuntime:setHighlightThreadMembership", { ...input }),
  };
}

/** `everyMedium`: Convex picks from every medium the daily-media setting names, so the pick may be any work's quote. */
export function createDaily(client: LibraryClient, everyMedium = false): LeaflogueBridge["daily"] {
  const ensure: LeaflogueBridge["daily"]["ensure"] = async ({ timezone, another }) => {
    const selection = await client.mutation<DailySelection>("dailyRuntime:ensureDailySelection", {
      id: newId<DailySelectionId>(),
      timezone,
      ...(another ? { another: true } : {}),
    });
    if (!selection.highlightId) return undefined;
    const passage = await client.query<WirePassage | null>("browse:highlight", {
      highlightId: selection.highlightId, ...(everyMedium ? { medium: "any" } : {}),
    });
    if (!passage) return undefined;
    return {
      selection,
      passage: {
        highlightId: passage.id,
        bookId: passage.bookId,
        bookTitle: passage.bookTitle,
        authors: passage.bookAuthors,
        text: passage.text,
        ...(passage.sourceLocation !== undefined ? { sourceLocation: passage.sourceLocation } : {}),
        ...(passage.medium !== undefined ? { medium: passage.medium } : {}),
        ...(passage.location !== undefined ? { location: passage.location } : {}),
        ...(passage.colour !== undefined ? { colour: passage.colour } : {}),
        notes: passageNotes(passage),
      },
      // The backend does not say whether another passage could be chosen.
      hasAlternatives: true,
    };
  };
  return {
    // There is no read-only lookup on the backend; ensuring today's pick is
    // idempotent, so the first visit of the day makes it.
    get: (timezone) => ensure({ timezone }),
    ensure,
  };
}
