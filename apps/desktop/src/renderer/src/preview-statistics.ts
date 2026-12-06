import type { Book, BookContents, BookId, Highlight, LibraryExportDocument, MediaStatistics, Work, WorkContents, WorkLink } from "@leaflogue/contracts";
import { mediaStatistics } from "@leaflogue/domain";

/*
 * The preview's statistics for every medium, counted by the same code the app
 * uses, over a plausible few months of quotes from the preview's own works,
 * so the stat sheet has something real to draw.
 */

const QUOTES = [
  "The Beauty of the House is immeasurable; its Kindness infinite.",
  "Next time is next time. Now is now.",
  "They are simply living, the way they are.",
  "In a silent way, the room fills up.",
  "It's a small world, after all, and it's ending.",
];

const id = (prefix: string, index: number) => `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;

/** Quotes spread over the last few months, busier for books, with a reflection on every fourth. */
function quotes(work: { readonly id: BookId }, count: number, offset: number, now: number): Highlight[] {
  return Array.from({ length: count }, (_, index) => {
    const at = now - ((index * 5 + offset * 3) % 160) * 86_400_000 - (index % 3) * 3_600_000;
    const highlightId = id(`7a${String(offset).padStart(6, "0")}`, index) as Highlight["id"];
    return {
      id: highlightId, bookId: work.id, text: QUOTES[(index + offset) % QUOTES.length]!, createdAt: at, updatedAt: at, revision: 1,
      notes: index % 4 === 0 ? [{ id: id(`7b${String(offset).padStart(6, "0")}`, index) as never, bookId: work.id, highlightId, markdown: "Worth coming back to.", origin: "reader" as const, createdAt: at, updatedAt: at, revision: 1 }] : [],
    };
  });
}

export function previewMediaStatistics(books: readonly Book[], works: readonly Work[], now = Date.now()): MediaStatistics {
  const bookContents: BookContents[] = books.map((book, index) => ({ book: { ...book, series: "The House" }, highlights: quotes(book, 18 - index * 6, index, now), standaloneNotes: [] }));
  const show = works.find(({ medium }) => medium === "show");
  const album = works.find(({ medium }) => medium === "album");
  const episode = show && { id: id("6e000000", 1) as BookId, medium: "episode", title: "The Green Seat", authors: [], details: {}, archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0 } as unknown as Work;
  const song = album && { id: id("6e000000", 2) as BookId, medium: "recording", title: "Shhh/Peaceful", authors: ["Miles Davis"], details: {}, archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0 } as unknown as Work;
  const all = [...works, ...(episode ? [episode] : []), ...(song ? [song] : [])];
  const workContents: WorkContents[] = all.map((work, index) => ({
    work, highlights: work.medium === "show" || work.medium === "album" ? [] : quotes(work, 6 - (index % 3), index + 10, now), standaloneNotes: [],
  }));
  const contains = (from: Work | undefined, to: Work | undefined, index: number): WorkLink[] => from && to
    ? [{ id: id("6f000000", index) as never, kind: "contains", fromWorkId: from.id, toWorkId: to.id, createdAt: now, updatedAt: now, revision: 1 }] : [];
  const thread = { id: id("6d000000", 1) as never, name: "Rooms that remember", passageCount: 3, createdAt: now, updatedAt: now, revision: 1 };
  const members = [bookContents[0]?.highlights[0], workContents[0]?.highlights[0], workContents.find(({ work }) => work.medium === "game")?.highlights[0]]
    .flatMap((highlight) => (highlight ? [{ threadId: thread.id, highlightId: highlight.id, addedAt: now }] : []));
  const document: LibraryExportDocument = {
    format: "leaflogue-library", formatVersion: 5, exportedAt: new Date(now).toISOString(),
    books: bookContents, works: workContents, workLinks: [...contains(show, episode, 1), ...contains(album, song, 2)],
    noteMemberships: [], dailyMedia: { media: ["book"] }, collections: [], tags: [], organizations: [], readingStatusEvents: [],
    threads: [thread], threadHighlightMemberships: members, dailySelections: [],
  };
  return mediaStatistics(document, new Date(now));
}
