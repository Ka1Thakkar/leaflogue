import { describe, expect, it } from "vitest";
import { detectHeadings, type PageLine } from "./reader-toc";

const body = (text = "Ordinary body text that runs across the page.", top = 0.6): PageLine => ({ text, size: 11, top });
const heading = (text: string): PageLine => ({ text, size: 24, top: 0.1 });

describe("PDF heading detection", () => {
  it("finds large headings near the top of a page and keeps their first page", () => {
    const pages = [[heading("The Long Road"), body()], [body("More words", 0.1), body()], [heading("Chapter Two"), body()], [body()]];
    expect(detectHeadings(pages)).toEqual([{ title: "The Long Road", chapter: 0, depth: 0 }, { title: "Chapter Two", chapter: 2, depth: 0 }]);
  });
  it("recognises chapters set in body size and ignores running headers", () => {
    const header = heading("A Book Title");
    const pages = Array.from({ length: 10 }, (_, index) => [header, ...(index % 4 === 0 ? [body(`Chapter ${index / 4 + 1}`, 0.2)] : []), body()]);
    expect(detectHeadings(pages).map((entry) => entry.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
  });
  it("returns nothing for pages with no structure", () => {
    expect(detectHeadings([[body()], [body()], [body()]])).toEqual([]);
  });
});
