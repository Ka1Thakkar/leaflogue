import type {
  Book, BookContents, DailyMediaSetting, LeaflogueBridge, Work, WorkContents, WorkId, WorkLink, WorkLinkId, WorkMediumChangePreview, WorkReadingStatusChange,
} from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { desktopOnly, newId, type LibraryClient } from "./client";
import { readAnnotationRows } from "./library";
import type { ShelfReads } from "./organization";
import { assembleWorkContents } from "./snapshot";
import { toWork, type WireShelfBook } from "./wire";

/**
 * What the web can do with works depends on the backend. On Convex it reads
 * and changes every medium as the desktop does (`everyMediumWrites`); on
 * apps/server it reads books as works and leaves the rest to the desktop.
 * Each backend has a `WorkReads`:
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

type Works = LeaflogueBridge["works"];
/** The changes a backend can make to works of every medium. */
export type WorkWrites = Pick<Works, "create" | "updateMetadata" | "setStatus" | "pinQuote" | "previewMediumChange" | "changeMedium" |
  "createLink" | "createContained" | "updateLink" | "deleteLink" | "setDailyMedia"> & Required<Pick<Works, "setContainedStatus">>;

type StatusEvent = NonNullable<WorkReadingStatusChange["event"]>;

/**
 * Convex changes every medium as the desktop does (convex/webWorks.ts); each
 * change is read back so the page shows exactly what was saved.
 */
export function everyMediumWrites(client: LibraryClient, reads: WorkReads): WorkWrites {
  async function saved(id: WorkId): Promise<Work> {
    const work = await reads.get(id);
    if (!work) throw new Error("Work no longer exists");
    return work;
  }
  async function savedLink(workId: WorkId, id: WorkLinkId): Promise<WorkLink> {
    const link = (await reads.links(workId)).find((each) => each.id === id);
    if (!link) throw new Error("Work link no longer exists");
    return link;
  }
  /** Mark a show's episodes, one batch per call, until none are left. Returns how many changed. */
  async function markEpisodes(parentId: WorkId, status: "finished" | "unread", markedBefore: boolean): Promise<number> {
    let changed = 0;
    for (;;) {
      const batch = await client.mutation<{ changed: number; more: boolean }>("webWorks:setContainedStatus", {
        parentId, status, markedBefore: markedBefore || changed > 0,
      });
      changed += batch.changed;
      if (!batch.more) return changed;
    }
  }
  return {
    async create(work) {
      const id = newId<WorkId>();
      await client.mutation("webWorks:createWork", { id, work });
      return saved(id);
    },
    async updateMetadata({ id, expectedRevision, ...work }) {
      await client.mutation("webWorks:updateWorkMetadata", { id, expectedRevision, work });
      return saved(id);
    },
    async setStatus({ id, status, expectedRevision }) {
      const result = await client.mutation<{ changed: boolean; event?: StatusEvent; parent?: { workId: WorkId; event: StatusEvent }; episodesRemaining?: boolean }>(
        "webWorks:setWorkStatus", { id, status, expectedRevision });
      // A long show's episodes are marked a batch per call.
      if (result.episodesRemaining) await markEpisodes(id, "finished", true);
      return {
        changed: result.changed, work: await saved(id),
        ...(result.event ? { event: result.event } : {}),
        ...(result.parent ? { parent: { work: await saved(result.parent.workId), event: result.parent.event } } : {}),
      };
    },
    async setContainedStatus({ parentId, status }) {
      return { changed: await markEpisodes(parentId, status, false), parent: await saved(parentId) };
    },
    async pinQuote({ workId, highlightId, expectedRevision }) {
      await client.mutation("webWorks:pinQuote", { workId, highlightId, expectedRevision });
      return saved(workId);
    },
    async previewMediumChange(id, medium) {
      const [work, plan] = await Promise.all([saved(id), client.query<Omit<WorkMediumChangePreview, "work" | "medium" | "requiresReaderDetach" | "detachedImportSourceIds">>(
        "webWorks:previewMediumChange", { id, medium })]);
      // Reader files live on a desktop, which lets them go when the change arrives.
      return { work, medium, ...plan, requiresReaderDetach: false, detachedImportSourceIds: [] };
    },
    async changeMedium({ id, medium, expectedRevision, confirmationToken }) {
      await client.mutation("webWorks:changeMedium", { id, medium, expectedRevision, confirmationToken });
      return { work: await saved(id), requiresReaderDetach: false };
    },
    async createLink(link) {
      const id = newId<WorkLinkId>();
      await client.mutation("webWorks:createLink", { id, link });
      return savedLink(link.fromWorkId, id);
    },
    async createContained({ parentId, work, ...placement }) {
      const [id, linkId] = [newId<WorkId>(), newId<WorkLinkId>()];
      await client.mutation("webWorks:createContained", { parentId, id, linkId, work, ...placement });
      return { work: await saved(id), link: await savedLink(parentId, linkId) };
    },
    async updateLink({ id, expectedRevision, ...link }) {
      await client.mutation("webWorks:updateLink", { id, expectedRevision, link });
      return savedLink(link.fromWorkId, id);
    },
    async deleteLink({ id, expectedRevision }) {
      await client.mutation("webWorks:deleteLink", { id, expectedRevision });
    },
    setDailyMedia: (media, expectedRevision) => client.mutation<DailyMediaSetting>("webWorks:setDailyMedia", { media, expectedRevision }),
  };
}

/** Reads from `reads`; changes through `writes` where the backend has them, else they need the desktop. */
export function createWorks(reads: WorkReads, writes?: WorkWrites): LeaflogueBridge["works"] {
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
    ...writes,
  };
}
