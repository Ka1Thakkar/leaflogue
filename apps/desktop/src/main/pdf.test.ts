import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readerPdf } from "../../../../tests/e2e/pdf-fixture";
import { parsePdf } from "./pdf";
import { ReaderStore } from "./reader-store";
describe("local PDF reading", () => {
  it("extracts text and inert positioned markup while accepting image-only pages", async () => {
    const book = await parsePdf(readerPdf());
    expect(book.format).toBe("pdf"); expect(book.chapters).toHaveLength(2);
    expect(book.chapters[0]?.text).toContain("We read deliberately.");
    expect(book.chapters[0]?.html).toContain('class="pdf-page-image"');
    const scan = await parsePdf(readerPdf(true));
    expect(scan.chapters).toHaveLength(2); expect(scan.chapters[0]?.paragraphs).toEqual([""]);
    expect(scan.chapters[0]?.html).not.toContain("data-paragraph");
    await expect(parsePdf(Buffer.from("not a PDF"))).rejects.toThrow();
  });
  it("lists the PDF's own bookmarks as its chapters, not every page", async () => {
    expect((await parsePdf(readerPdf(false, undefined, false, true))).toc).toEqual([
      { title: "Opening", chapter: 0, depth: 0 }, { title: "The Return", chapter: 1, depth: 0 },
    ]);
    expect((await parsePdf(readerPdf())).toc).toBeUndefined();
  });
  it("places imported passages by page in the linked file, once per passage, and forgets them on unlink", async () => {
    const root = await mkdtemp(join(tmpdir(), "leaflogue-pdf-")); const id = "12345678-1234-4234-8234-123456789abc";
    try {
      const file = join(root, "original.pdf"); await writeFile(file, readerPdf());
      let parses = 0;
      const store = new ReaderStore(root, undefined, (bytes) => { parses += 1; return parsePdf(bytes); });
      await store.attach(id, file);
      const passages = [
        { id: "aaaaaaaa-1234-4234-8234-123456789abc", text: "We read deliberately.", sourceLocation: "span#kobo\\.3\\.1" },
        { id: "bbbbbbbb-1234-4234-8234-123456789abc", text: "Words this file never had in it." },
      ];
      expect(await store.places(id, passages)).toEqual({ [passages[0]!.id]: "Page 1" });
      // A fresh store reads the saved places back instead of searching the book again.
      parses = 0;
      expect(await new ReaderStore(root, undefined, (bytes) => { parses += 1; return parsePdf(bytes); }).places(id, passages)).toEqual({ [passages[0]!.id]: "Page 1" });
      expect(parses).toBe(1);
      const saved = JSON.parse(await readFile(join(root, `${id}.places.json`), "utf8")) as { places: Record<string, [string, string | null]> };
      expect(saved.places[passages[1]!.id]?.[1]).toBeNull();
      await store.unlink(id);
      await expect(readFile(join(root, `${id}.places.json`))).rejects.toThrow();
      expect(await store.places(id, passages)).toEqual({});
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("keeps one linked file, verifies bytes, persists PDF positions and retains originals", async () => {
    const root = await mkdtemp(join(tmpdir(), "leaflogue-pdf-")); const id = "12345678-1234-4234-8234-123456789abc";
    try {
      const bytes = readerPdf(); const file = join(root, "original.pdf"); await writeFile(file, bytes);
      const store = new ReaderStore(root); const book = await store.attach(id, file);
      await expect(store.attach(id, file)).rejects.toThrow(/already/u);
      expect(Buffer.from(await store.readPdf(id, book.sha256))).toEqual(bytes);
      await store.savePosition(id, book.sha256, 1, 0);
      expect((await new ReaderStore(root).open(id))?.position.chapter).toBe(1);
      await writeFile(file, readerPdf(true)); await expect(store.readPdf(id, book.sha256)).rejects.toThrow(/changed/u);
      await store.unlink(id); const scan = await store.attach(id, file); await store.savePosition(id, scan.sha256, 1, 0);
      expect((await store.open(id))?.position.chapter).toBe(1);
      await store.unlink(id); expect(await readFile(file)).toEqual(readerPdf(true));
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
