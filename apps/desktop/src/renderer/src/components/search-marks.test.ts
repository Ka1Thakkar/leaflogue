import { describe, expect, it } from "vitest";
import { matchRanges, searchTerms } from "./search-marks";

describe("search marks", () => {
  it("splits a search into words, longest first, ignoring case and punctuation", () => {
    expect(searchTerms("  Light, LIGHTHOUSE light ")).toEqual(["lighthouse", "light"]);
    expect(searchTerms("—")).toEqual([]);
  });

  it("marks each word where it starts a word, as the library's search matches it", () => {
    const text = "The lighthouse keeper lit a light. Delight!";
    const ranges = matchRanges(text, searchTerms("light"));
    expect(ranges.map(([start, end]) => text.slice(start, end))).toEqual(["light", "light"]);
    expect(ranges[0]![0]).toBe(text.indexOf("lighthouse"));
  });

  it("prefers the longer word where two start at the same place", () => {
    const text = "lighthouse";
    expect(matchRanges(text, searchTerms("light lighthouse"))).toEqual([[0, 10]]);
  });

  it("marks words in any script, and nothing for an empty search", () => {
    expect(matchRanges("Café au lait, café noir", searchTerms("CAFÉ"))).toEqual([[0, 4], [14, 18]]);
    expect(matchRanges("anything", [])).toEqual([]);
  });
});
