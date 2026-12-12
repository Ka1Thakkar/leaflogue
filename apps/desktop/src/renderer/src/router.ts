import { useSyncExternalStore } from "react";
import type { BookId, CollectionId, HighlightId, NoteId, TagId, ThreadId, WorkId, WorkMedium } from "@leaflogue/contracts";

/**
 * In-document routes. Hash navigation never leaves the packaged page, so the
 * main process's navigation denial stays absolute while destinations remain
 * ordinary links with history, focus, and "open" semantics.
 */
export type Route =
  | { readonly name: "library"; readonly collectionId?: CollectionId; readonly tagId?: TagId }
  | { readonly name: "book"; readonly bookId: BookId; readonly highlightId?: HighlightId; readonly noteId?: NoteId; readonly mergeWith?: BookId; readonly reader?: boolean; readonly readerWindow?: boolean; readonly location?: { sha256: string; chapter: number; paragraph: number; offset: number } }
  | { readonly name: "work"; readonly workId: WorkId; readonly highlightId?: HighlightId; readonly noteId?: NoteId }
  | { readonly name: "highlights"; readonly search?: string; readonly tagId?: TagId; readonly bookId?: BookId }
  | { readonly name: "threads" }
  | { readonly name: "thread"; readonly threadId: ThreadId }
  | { readonly name: "statistics" }
  | { readonly name: "settings" }
  | { readonly name: "import" }
  | { readonly name: "conflicts" }
  | { readonly name: "sync-conflicts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The quote or reflection a link asks a page to bring into view: one at most, the quote first. */
export type PageFocus = { readonly highlightId: HighlightId } | { readonly noteId: NoteId };

function focusFrom(params: URLSearchParams): { readonly highlightId?: HighlightId; readonly noteId?: NoteId } {
  const highlightId = params.get("highlight");
  if (highlightId && UUID.test(highlightId)) return { highlightId: highlightId as HighlightId };
  const noteId = params.get("note");
  return noteId && UUID.test(noteId) ? { noteId: noteId as NoteId } : {};
}

const focusQuery = (focus?: PageFocus) => !focus ? "" : "highlightId" in focus ? `?highlight=${focus.highlightId}` : `?note=${focus.noteId}`;

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/u, "").split("?");
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "library" && parts[1] && UUID.test(parts[1])) {
    const params = new URLSearchParams(query);
    const mergeWith = params.get("merge");
    const sha256 = params.get("edition") ?? "";
    const chapter = Number(params.get("chapter"));
    const paragraph = Number(params.get("paragraph"));
    const offset = Number(params.get("offset") ?? 0);
    const validLocation = /^[a-f0-9]{64}$/u.test(sha256) && params.has("chapter") && params.has("paragraph") && [chapter, paragraph, offset].every((part) => Number.isSafeInteger(part) && part >= 0 && part <= 10_000_000);
    return {
      name: "book",
      ...(params.get("reader") === "1" ? { reader: true } : {}),
      // A window of its own that shows only the reader panel (desktop pop-out).
      ...(params.get("reader") === "1" && params.get("window") === "reader" ? { readerWindow: true } : {}),
      ...(validLocation ? { location: { sha256, chapter, paragraph, offset } } : {}),
      bookId: parts[1] as BookId,
      ...focusFrom(params),
      ...(mergeWith && UUID.test(mergeWith) && mergeWith !== parts[1] ? { mergeWith: mergeWith as BookId } : {}),
    };
  }
  if (parts[0] === "works" && parts[1] && UUID.test(parts[1])) return { name: "work", workId: parts[1] as WorkId, ...focusFrom(new URLSearchParams(query)) };
  if (parts[0] === "highlights") {
    const params = new URLSearchParams(query);
    const search = params.get("q")?.trim().slice(0, 200);
    const tagId = params.get("tag");
    const bookId = params.get("book");
    return {
      name: "highlights",
      ...(search ? { search } : {}),
      ...(tagId && UUID.test(tagId) ? { tagId: tagId as TagId } : {}),
      ...(bookId && UUID.test(bookId) ? { bookId: bookId as BookId } : {}),
    };
  }
  if (parts[0] === "threads" && parts[1] && UUID.test(parts[1])) return { name: "thread", threadId: parts[1] as ThreadId };
  if (parts[0] === "threads") return { name: "threads" };
  if (parts[0] === "statistics") return { name: "statistics" };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "import" && parts[1] === "conflicts") return { name: "conflicts" };
  if (parts[0] === "import") return { name: "import" };
  if (parts[0] === "sync" && parts[1] === "conflicts") return { name: "sync-conflicts" };
  if (parts[0] === "library") {
    const params = new URLSearchParams(query);
    const collectionId = params.get("collection");
    const tagId = params.get("tag");
    return {
      name: "library",
      ...(collectionId && UUID.test(collectionId) ? { collectionId: collectionId as CollectionId } : {}),
      ...(tagId && UUID.test(tagId) ? { tagId: tagId as TagId } : {}),
    };
  }
  return { name: "library" };
}

export const href = {
  reader: (bookId: BookId, location?: { sha256: string; chapter: number; paragraph: number; offset?: number }, options?: { readonly window?: boolean }) => {
    const params = new URLSearchParams({ reader: "1" });
    if (options?.window) params.set("window", "reader");
    if (location) for (const [key, value] of Object.entries({ edition: location.sha256, chapter: location.chapter, paragraph: location.paragraph, offset: location.offset ?? 0 })) params.set(key, String(value));
    return `#/library/${bookId}?${params}`;
  },
  /** The library, optionally showing one collection's or tag's books. */
  library: (filter?: { readonly collectionId?: CollectionId; readonly tagId?: TagId }) => {
    const params = new URLSearchParams();
    if (filter?.collectionId) params.set("collection", filter.collectionId);
    if (filter?.tagId) params.set("tag", filter.tagId);
    const query = params.toString();
    return `#/library${query ? `?${query}` : ""}`;
  },
  book: (bookId: BookId, highlightId?: HighlightId) => `#/library/${bookId}${highlightId ? `?highlight=${highlightId}` : ""}`,
  /** The page of a film, show, album, song or game. Books keep their own page. */
  work: (workId: WorkId, focus?: PageFocus) => `#/works/${workId}${focusQuery(focus)}`,
  /** Wherever a work lives: a book's page, or the work page for every other medium. */
  page: (work: { readonly id: WorkId; readonly medium: WorkMedium }, focus?: PageFocus) =>
    `${work.medium === "book" ? "#/library" : "#/works"}/${work.id}${focusQuery(focus)}`,
  /** A book page with its merge panel open on another copy. */
  mergeBooks: (bookId: BookId, otherId: BookId) => `#/library/${bookId}?merge=${otherId}`,
  /** Highlights, optionally opened on a search for these words, or narrowed to a tag or a book. */
  highlights: (search?: string, filter?: { readonly tagId?: TagId; readonly bookId?: BookId }) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (filter?.tagId) params.set("tag", filter.tagId);
    if (filter?.bookId) params.set("book", filter.bookId);
    const query = params.toString().replace(/\+/gu, "%20");
    return `#/highlights${query ? `?${query}` : ""}`;
  },
  threads: () => "#/threads",
  thread: (threadId: ThreadId) => `#/threads/${threadId}`,
  statistics: () => "#/statistics",
  settings: () => "#/settings",
  import: () => "#/import",
  conflicts: () => "#/import/conflicts",
  syncConflicts: () => "#/sync/conflicts",
};

export function navigate(target: string): void {
  window.location.hash = target;
}

let navigationBlocker: (() => boolean) | undefined;

/** Register the one page-level guard allowed to veto in-document navigation. */
export function setNavigationBlocker(blocker: (() => boolean) | undefined): () => void {
  navigationBlocker = blocker;
  return () => {
    if (navigationBlocker === blocker) navigationBlocker = undefined;
  };
}

function subscribe(listener: () => void): () => void {
  let acceptedHash = window.location.hash;
  const guardedListener = () => {
    if (navigationBlocker && !navigationBlocker()) {
      window.history.replaceState(null, "", acceptedHash || "#/");
      return;
    }
    acceptedHash = window.location.hash;
    listener();
  };
  window.addEventListener("hashchange", guardedListener);
  return () => window.removeEventListener("hashchange", guardedListener);
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash, () => "");
}
