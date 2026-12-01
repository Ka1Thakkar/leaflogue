import type { Book, BookContents, LeaflogueBridge, Work, WorkContents } from "@leaflogue/contracts";
import { desktopOnly } from "./client";

/**
 * Works on the web, until the hosted servers learn every medium: the library's
 * books, read as works of the book medium. Other media and their editing are
 * the desktop app's for now.
 */

const asWork = (book: Book): Work => ({ ...book, medium: "book", details: {} });
const asContents = ({ book, ...rest }: BookContents): WorkContents => ({ ...rest, work: asWork(book) });
const later = (what: string) => desktopOnly(`${what} for films, shows, music and games`);

export function createWorks(library: LeaflogueBridge["library"]): LeaflogueBridge["works"] {
  return {
    async list(query) {
      if (query?.medium !== undefined && query.medium !== "book") return { items: [], hasMore: false };
      const books = await library.listBooks(query?.includeArchived ? { includeArchived: true } : undefined);
      const offset = query?.offset ?? 0;
      const page = books.slice(offset, query?.limit === undefined ? undefined : offset + query.limit);
      return { items: page.map(asWork), hasMore: offset + page.length < books.length };
    },
    async get(id) {
      const contents = await library.getBookContents(id);
      return contents ? asWork(contents.book) : undefined;
    },
    async getContents(id) {
      const contents = await library.getBookContents(id);
      return contents ? asContents(contents) : undefined;
    },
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
    getDailyMedia: async () => ({ media: ["book"], revision: 0 }),
    setDailyMedia: () => later("Choosing daily highlight media"),
  };
}
