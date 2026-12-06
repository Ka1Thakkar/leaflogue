import type { Book, BookContents, DailyMediaSetting, LeaflogueBridge, Work, WorkContents, WorkId, WorkLink } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { desktopOnly, type LibraryClient } from "./client";
import { readAnnotationRows } from "./library";
import type { ShelfReads } from "./organization";
import { assembleWorkContents } from "./snapshot";
import { toWork, type WireShelfBook } from "./wire";

/**
 * Works on the web are read-only for now: adding, editing, linking and
 * pinning films, shows, music and games are made on the desktop, which syncs
 * them. What can be read depends on the backend, so each backend has a
 * `WorkReads`:
 *
 * - `everyMediumReads` (Convex) reads every work with its credits and pinned
 *   quote, its quotes and reflections, its links (episodes in a show, songs
 *   on an album, related works) and the synced daily-media setting.
 * - `booksAsWorks` (apps/server) reads the library's books as works of the
 *   book medium, and nothing else.
 */
export interface WorkReads {
  /** Every work, archived ones only when asked, in a stable order. */
  list(includeArchived: boolean): Promise<readonly Work[]>;
  get(id: WorkId): Promise<Work | undefined>;
  getContents(id: WorkId): Promise<WorkContents | undefined>;
  /** A work's links in both directions, in the desktop's order. */
  links(id: WorkId): Promise<readonly WorkLink[]>;
  /** Which media the daily quote reads from. */
  dailyMedia(): Promise<DailyMediaSetting>;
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
    links: (id) => client.query<WorkLink[]>("browse:workLinks", { workId: id }),
    dailyMedia: () => client.query<DailyMediaSetting>("browse:dailyMedia"),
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
    links: async () => [],
    dailyMedia: async () => ({ media: ["book"], revision: 0 }),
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
    async listAll(query) {
      const all = await reads.list(query?.includeArchived === true);
      return query?.medium === undefined ? all : all.filter((work) => work.medium === query.medium);
    },
    get: (id) => reads.get(id),
    getMany: async (ids) => (await Promise.all(ids.map((id) => reads.get(id)))).filter((work): work is Work => work !== undefined),
    getContents: (id) => reads.getContents(id),
    create: () => later("Adding works"),
    updateMetadata: () => later("Editing works"),
    setStatus: () => later("Changing a status"),
    pinQuote: () => later("Pinning a quote"),
    previewMediumChange: () => later("Changing a medium"),
    changeMedium: () => later("Changing a medium"),
    async listLinks(id, query) {
      const offset = query?.offset ?? 0;
      const links = await reads.links(id);
      const items = links.slice(offset, query?.limit === undefined ? undefined : offset + query.limit);
      return { items, hasMore: offset + items.length < links.length };
    },
    async listContained(id) {
      const parent = await reads.get(id);
      const childMedium = parent && getWorkAdapter(parent.medium).childMedium;
      if (!childMedium) return [];
      const links = (await reads.links(id)).filter((link) => link.kind === "contains" && link.fromWorkId === id);
      if (links.length === 0) return [];
      // One read of the shelf rather than one per contained work.
      const works = new Map((await reads.list(true)).map((work) => [work.id, work]));
      return links.flatMap((link) => {
        const work = works.get(link.toWorkId);
        return work?.medium === childMedium ? [{ link, work }] : [];
      });
    },
    createLink: () => later("Linking works"),
    createContained: () => later("Adding episodes"),
    updateLink: () => later("Linking works"),
    deleteLink: () => later("Linking works"),
    getDailyMedia: () => reads.dailyMedia(),
    setDailyMedia: () => later("Choosing daily highlight media"),
  };
}
