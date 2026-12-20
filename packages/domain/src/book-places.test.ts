import { describe, expect, it } from "vitest";
import type { ReaderDocument } from "@leaflogue/contracts";
import { placeInDocument, readablePlace } from "./book-places";

describe("readablePlace", () => {
  it("keeps what a reader can read", () => {
    for (const place of ["Chapter 2 · 9%", "Page 10", "Prologue", "Part 3: The Prophet · 63%", "3197-3198", "I · 6%", "1 An Empty Road · page 40"]) {
      expect(readablePlace(place)).toBe(place);
    }
  });

  it("drops anchors only a machine reads", () => {
    for (const anchor of [
      "span#kobo\\.33\\.1",
      "epub:312c386f48f674e05f566fcd85740914fb3:4:12:0:12:40",
      "article:abc:0:1:0:1:5",
      "epubcfi(/6/4!/4/2/1:0)",
      "file:///mnt/onboard/Books/piranesi.kepub.epub#(4)OEBPS/ch3.xhtml",
      "/body/DocFragment[12]/body/p[3]/text().0",
      "OEBPS/Text/chapter3.xhtml",
      "   ",
    ]) {
      expect(readablePlace(anchor)).toBeUndefined();
    }
    expect(readablePlace(undefined)).toBeUndefined();
  });
});

const chapter = (title: string, text: string) => ({ id: title, title, text });
const book = (chapters: ReaderDocument["chapters"], toc?: ReaderDocument["toc"], format: ReaderDocument["format"] = "epub"): ReaderDocument =>
  ({ format, sha256: "abc", chapters, ...(toc ? { toc } : {}), position: { chapter: 0, paragraph: 0 } });

describe("placeInDocument", () => {
  const filler = "x ".repeat(450);
  const document = book([
    chapter("cover", filler),
    chapter("ch1", `${filler}The House is kept because it keeps us.${filler}`),
    chapter("ch2", `${filler}Every room of the House keeps its weather. ${filler}`),
  ], [{ title: "One", chapter: 1, depth: 0 }, { title: "Two", chapter: 2, depth: 0 }]);

  it("names the chapter from the book's contents and how far through the book the words are", () => {
    expect(placeInDocument(document, { text: "Every room of the House keeps its weather." })).toBe("Two · 79%");
  });

  it("finds words whose spacing, case and quote marks differ from the book's", () => {
    expect(placeInDocument(document, { text: "the house is  kept\nbecause it keeps us." })).toBe("One · 39%");
    const quoted = book([chapter("Opening", "She said ‘don’t go’ and left.")]);
    expect(placeInDocument(quoted, { text: "She said 'don't go'" })).toBe("Opening · 1%");
  });

  it("uses the app's own reader anchor without searching", () => {
    expect(placeInDocument(document, { text: "not in the book", sourceLocation: "epub:abc:2:0:0:0:10" })).toBe("Two · 60%");
  });

  it("gives a PDF's page, and nothing for words the book doesn't have", () => {
    const pdf = book([chapter("Page 1", "Front matter."), chapter("Page 2", "The House is kept.")], undefined, "pdf");
    expect(placeInDocument(pdf, { text: "The House is kept." })).toBe("Page 2");
    expect(placeInDocument(document, { text: "Words from another book entirely." })).toBeUndefined();
  });
});
