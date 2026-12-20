/* The marketing library as a Leaflogue library export: the six published books
   in books.json with their passages, a few illustrative reader notes and
   reading dates. Every screenshot script starts from this one document.
   No file access here: the Node scripts load it as ES module, Playwright as
   CommonJS, so callers read books.json and covers/ themselves. */

/** Where each cover is "hosted". Nothing is fetched: scripts answer from covers/. */
export const COVER_ORIGIN = "https://showcase.leaflogue.test";
/** The file in covers/ behind a cover URL. */
export const coverName = (url) => new URL(url).pathname.slice(1);

const NOTES = [
  "First impressions are doing so much work here. Read this alongside Elizabeth's change of mind.",
  "The need to be understood comes before the anger. Worth returning to this when the narration changes.",
  "A useful distinction: choosing a simpler life is not the same as refusing the world.",
  "He notices the detail everyone else has decided is ordinary. That is the whole method.",
  "Beauty becomes a way of looking away. The portrait keeps the account.",
  "The distance between the life he describes and the life he wants is already there.",
];

/** The library made from books.json's entries, as it stood at `now` (milliseconds). */
export function marketingLibrary(corpus, now = Date.UTC(2026, 10, 9, 12)) {
  const id = (index) => `cc000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const books = corpus.map((entry, index) => ({
    id: entry.id, title: entry.title, authors: entry.authors, status: entry.status,
    coverUrl: `${COVER_ORIGIN}/${entry.gutenbergId}.jpg`,
    archived: false, createdAt: now - (300 - index * 31) * 86400000, updatedAt: now - index * 86400000,
    revision: 1, highlightCount: entry.passages.length, collectionIds: [], tagIds: [], language: "en",
    ...(entry.status === "finished" ? { completedOn: `2026-0${index + 1}-18` } : {}),
  }));
  const highlights = corpus.flatMap((entry, bookIndex) => entry.passages.map((text, index) => {
    const highlightId = id(bookIndex * 100 + index);
    const at = now - (Math.floor(index / 3) * 9 + bookIndex * 28 + (index % 3 === 2 ? 1 : 0) + 1) * 86400000 - ((index * 7) % 21) * 3600000;
    const noted = index === 2 || (index === 7 && bookIndex % 2 === 0);
    return {
      id: highlightId, bookId: entry.id, text, sourceLocation: `Chapter ${Math.floor(index / 2) + 1}`,
      sourceCreatedAt: at, createdAt: at, updatedAt: at, revision: 1,
      notes: noted ? [{ id: id(10000 + bookIndex * 100 + index), bookId: entry.id, highlightId, markdown: NOTES[bookIndex], origin: "reader", createdAt: at, updatedAt: at, revision: 1 }] : [],
    };
  }));
  const document = {
    format: "leaflogue-library", formatVersion: 5, exportedAt: new Date(now).toISOString(),
    books: books.map(book => ({ book, highlights: highlights.filter(highlight => highlight.bookId === book.id), standaloneNotes: [] })),
    works: [], workLinks: [], noteMemberships: [], dailyMedia: { media: ["book"] }, collections: [], tags: [], organizations: [],
    readingStatusEvents: [], threads: [], threadHighlightMemberships: [], dailySelections: [],
  };
  return { id, books, highlights, document };
}
