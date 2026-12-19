/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from "vitest";
import { readImportFiles, type ReadDatabase } from "./files";

const KINDLE = "Piranesi (Susanna Clarke)\n- Your Highlight on page 3 | Location 40-41 | Added on Monday, 6 October 2026 10:00:00\n\nThe Beauty of the House is immeasurable.\n==========\n";

describe("reading an import in the browser", () => {
  it("tells Kindle clippings apart from other text", async () => {
    const read = await readImportFiles([new File([KINDLE], "My Clippings.txt")]);
    expect(read.provider).toBe("kindle");
    expect(read.fileName).toBe("My Clippings.txt");
    expect(read.preview.document.annotations.map(({ text }) => text)).toEqual(["The Beauty of the House is immeasurable."]);
  });

  it("sends an e-reader database to the database reader, and refuses what is not one", async () => {
    const bytes = new Uint8Array(200);
    bytes.set([..."SQLite format 3\0"].map((character) => character.charCodeAt(0)));
    const readDatabase = vi.fn(() => Promise.resolve({ provider: "kobo" as const, preview: { document: { formatVersion: 1 as const, books: [], annotations: [] }, warnings: [] } }));
    expect(await readImportFiles([new File([bytes], "KoboReader.sqlite")], readDatabase)).toMatchObject({ provider: "kobo", fileName: "KoboReader.sqlite" });
    await expect(readImportFiles([new File([new Uint8Array(200)], "notes.db")], readDatabase)).rejects.toThrow("not an e-reader database");
    expect(readDatabase).toHaveBeenCalledOnce();
  });

  it("reads a database together with its -wal log, whichever order they were chosen in", async () => {
    const bytes = new Uint8Array(200);
    bytes.set([..."SQLite format 3\0"].map((character) => character.charCodeAt(0)));
    const readDatabase = vi.fn<ReadDatabase>(() => Promise.resolve({ provider: "kobo" as const, preview: { document: { formatVersion: 1 as const, books: [], annotations: [] }, warnings: [] } }));
    const read = await readImportFiles([new File(["log!"], "KoboReader.sqlite-wal"), new File([bytes], "KoboReader.sqlite")], readDatabase);
    expect(read.fileName).toBe("KoboReader.sqlite");
    expect(new TextDecoder().decode(readDatabase.mock.calls[0]![1])).toBe("log!");
    expect(readDatabase.mock.calls[0]![0].byteLength).toBe(200);
  });

  it("takes several files only as KOReader sidecars or Boox exports", async () => {
    await expect(readImportFiles([new File([KINDLE], "a.txt"), new File([KINDLE], "b.txt")])).rejects.toThrow("several KOReader or Boox");
    await expect(readImportFiles([])).rejects.toThrow("Choose a file");
  });
});

it("reads Goodreads CSV in the browser through the shared parser", async () => {
  const source = 'Book Id,Title,Author,Exclusive Shelf,My Review\r\n42,Synthetic book,A Reader,to-read,\r\n';
  const result = await readImportFiles([new File([source], "goodreads.csv")]);
  expect(result.provider).toBe("goodreads");
  expect(result.preview.document.books[0]).toMatchObject({ title: "Synthetic book", status: "unread" });
  expect(result.preview.document.annotations).toEqual([]);
});
