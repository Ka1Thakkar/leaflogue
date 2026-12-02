import { WORK_MEDIA, type Book, type BookContents, type LeaflogueBridge, type Work, type WorkContents, type WorkId, type WorkMedium } from "@leaflogue/contracts";
import { desktopOnly, type LibraryClient } from "./client";
import { readAnnotationRows } from "./library";
import type { ShelfReads } from "./organization";
import { assembleWorkContents } from "./snapshot";
import { toWork, type WireShelfBook } from "./wire";

/**
 * Works on the web are read-only for now: adding, editing, linking and
 * pinning films, shows, music and games waits for the hosted backend to keep
 * those changes. What can be read depends on the backend, so each backend
 * has a `WorkReads`:
 *
 * - `everyMediumReads` (Convex) reads every work, its quotes and reflections.
 * - `booksAsWorks` (apps/server) reads the library's books as works of the
 *   book medium, and nothing else.
 *
 * Neither backend holds work links (episodes in a show, songs on an album,
 * related works) or the daily-media setting yet.
 */
export interface WorkReads {
  /** Every work, archived ones only when asked, in a stable order. */
  list(includeArchived: boolean): Promise<readonly Work[]>;
  get(id: WorkId): Promise<Work | undefined>;
  getContents(id: WorkId): Promise<WorkContents | undefined>;
  /** Which media the daily quote reads from; the reader's own choice is not on the backend yet. */
  readonly dailyMedia: readonly WorkMedium[];
}

export function everyMediumReads(client: LibraryClient, shelf: ShelfReads): WorkReads {
  return {
    async list(includeArchived) {
      const rows = includeArchived ? await client.query<WireShelfBook[]>("browse:works", { includeArchived: true }) : await shelf.shelf();
      return rows.map((row) => toWork(row));
    },
    async get(id) {
      const row = await shelf.one(id);
      return row ? toWork(row) : undefined;
    },
    async getContents(id) {
      const [row, [highlights, notes]] = await Promise.all([shelf.one(id), readAnnotationRows(client, id)]);
      return row ? assembleWorkContents(row, highlights, notes) : undefined;
    },
    dailyMedia: WORK_MEDIA,
  };
}

const asWork = (book: Book): Work => ({ ...book, medium: "book", details: {} });
const asContents = ({ book, ...rest }: BookContents): WorkContents => ({ ...rest, work: asWork(book) });

export function booksAsWorks(library: LeaflogueBridge["library"]): WorkReads {
  return {
    list: async (includeArchived) => (await library.listBooks(includeArchived ? { includeArchived: true } : undefined)).map(asWork),
    async get(id) {
      const contents = await library.getBookContents(id);
      return contents ? asWork(contents.book) : undefined;
    },
    async getContents(id) {
      const contents = await library.getBookContents(id);
      return contents ? asContents(contents) : undefined;
    },
    dailyMedia: ["book"],
  };
}

const later = (what: string) => desktopOnly(`${what} for films, shows, music and games`);

export function createWorks(reads: WorkReads): LeaflogueBridge["works"] {
  return {
    async list(query) {
      const all = await reads.list(query?.includeArchived === true);
      const works = query?.medium === undefined ? all : all.filter((work) => work.medium === query.medium);
      const offset = query?.offset ?? 0;
      const page = works.slice(offset, query?.limit === undefined ? undefined : offset + query.limit);
      return { items: page, hasMore: offset + page.length < works.length };
    },
    get: (id) => reads.get(id),
    getContents: (id) => reads.getContents(id),
    create: () => later("Adding works"),
    updateMetadata: () => later("Editing works"),
    setStatus: () => later("Changing a status"),
    pinQuote: () => later("Pinning a quote"),
    previewMediumChange: () => later("Changing a medium"),
    changeMedium: () => later("Changing a medium"),
    listLinks: async () => ({ items: [], hasMore: false }),
    createLink: () => later("Linking works"),
    createContained: () => later("Adding episodes"),
    updateLink: () => later("Linking works"),
    deleteLink: () => later("Linking works"),
    getDailyMedia: async () => ({ media: reads.dailyMedia, revision: 0 }),
    setDailyMedia: () => later("Choosing daily highlight media"),
  };
}
