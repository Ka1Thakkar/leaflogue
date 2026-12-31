import { expect, it } from "vitest";
import { LocalLibrary } from "./index";

it("reads the whole library exactly as reading each work does", () => {
  using library = new LocalLibrary(":memory:");
  const [zebra, apple, gone] = ["Zebra", "Apple", "Gone"].map((name) => library.createTag({ name })) as [ReturnType<LocalLibrary["createTag"]>, ReturnType<LocalLibrary["createTag"]>, ReturnType<LocalLibrary["createTag"]>];
  const shelf = library.createCollection({ name: "Shelf" });
  const thread = library.createThread({ name: "Thread" });
  const book = library.createWork({ medium: "book", title: "Book", authors: ["Author"] });
  const film = library.createWork({ medium: "film", title: "Film" });
  const archived = library.createWork({ medium: "book", title: "Archived" });
  const deleted = library.createWork({ medium: "book", title: "Deleted" });
  for (const [index, work] of [book, film, archived, deleted].entries()) {
    for (const text of ["First quote", "Second quote", "Removed quote"]) {
      const quote = library.createHighlight({
        bookId: work.id, text, noteMarkdown: `On ${text}`,
        ...(work.medium === "film" ? { location: { version: 1, kind: "time", at: 60 } } : { sourceLocation: "p. 1" }),
      });
      for (const tag of [zebra, apple, gone]) library.setHighlightTagMembership({ bookId: work.id, highlightId: quote.id, tagId: tag.id, included: true });
      if (text === "Removed quote") library.deleteHighlight({ bookId: work.id, id: quote.id, expectedRevision: library.getWorkContents(work.id)!.highlights.find(({ id }) => id === quote.id)!.revision });
    }
    library.setBookCollectionMembership({ bookId: work.id, collectionId: shelf.id, included: true });
    for (const tag of [zebra, apple, gone]) library.setBookTagMembership({ bookId: work.id, tagId: tag.id, included: true });
    const note = library.createNote({ bookId: work.id, markdown: "On the whole" });
    library.createNote({ bookId: work.id, markdown: "In no thread" });
    library.setNoteMembership({ workId: work.id, noteId: note.id, expectedRevision: note.revision, tagIds: [apple.id, gone.id], threadIds: index % 2 ? [] : [thread.id] });
    for (const status of work.medium === "film" ? ["finished"] as const : ["reading", "finished"] as const) {
      library.setWorkReadingStatus({ id: work.id, status, expectedRevision: library.getWork(work.id)!.revision });
    }
  }
  library.deleteTag({ id: gone.id, expectedRevision: library.listTags().find(({ id }) => id === gone.id)!.revision });
  for (const { id } of [archived, deleted]) library.setBookArchived({ id, archived: true, expectedRevision: library.getWork(id)!.revision });
  library.deleteBook({ id: deleted.id, expectedRevision: library.getWork(deleted.id)!.revision });

  const whole = library.readSnapshot(() => library.readWholeLibrary());
  const books = library.listBooks({ includeArchived: true });
  expect(books.map(({ id }) => id).sort()).toEqual([book.id, archived.id].sort());
  expect(whole.books).toEqual(books.map(({ id }) => library.getBookContents(id)));
  expect(whole.works).toEqual([library.getWorkContents(film.id)]);
  const ids = [...books.map(({ id }) => id), film.id];
  expect(whole.organizations).toEqual(ids.map((id) => library.getBookOrganization(id)));
  expect(whole.organizations[0]!.tagIds).toEqual([apple.id, zebra.id]);
  expect(whole.readingStatusEvents).toEqual(ids.flatMap((id) => library.listReadingStatusHistory(id)));
  const standalone = [...whole.books.map((contents) => ({ id: contents.book.id, notes: contents.standaloneNotes })), { id: film.id, notes: whole.works[0]!.standaloneNotes }];
  expect(whole.noteMemberships).toEqual(standalone.flatMap(({ id, notes }) => notes.filter(({ markdown }) => markdown === "On the whole").map((note) => library.getNoteMembership(id, note.id))));
  expect(whole.noteMemberships).toHaveLength(3);
  expect(library.listOrganizations()).toEqual(library.listAllWorks({ includeArchived: true }).map(({ id }) => library.getBookOrganization(id)));
});
