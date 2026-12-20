import { describe, expect, it } from "vitest";
import { citeQuotes, type CitedQuote } from "./cite-quotes";

const quote = (n: number, text: string, title: string, extra: Partial<CitedQuote> = {}): CitedQuote => ({
  text, title, authors: ["An Author"], link: `leaflogue://quote/${"1".repeat(8)}-1111-4111-8111-${String(n).padStart(12, "0")}/${"2".repeat(8)}-2222-4222-8222-${String(n).padStart(12, "0")}`, ...extra,
});
const house = quote(1, "The Beauty of the House is immeasurable; its Kindness infinite.", "Piranesi", { location: "Chapter 2" });
const tide = quote(2, "Last came the Tide from the Northern Halls. It hurled itself up the middle Staircase.", "Piranesi");
const sea = quote(3, "Violence breeds chaos. From chaos we were born and into chaos we will succumb.", "The Gate of the Feral Gods");

describe("citeQuotes", () => {
  it("cites a quote written without its link from what the tools returned", () => {
    expect(citeQuotes("Here:\n\n> “The Beauty of the House is immeasurable; its Kindness infinite.”\n\nLovely.", [house, sea]))
      .toBe(`Here:\n\n> “The Beauty of the House is immeasurable; its Kindness infinite.”\n> — [Piranesi · An Author · Chapter 2](${house.link})\n\nLovely.`);
  });

  it("replaces a citation by title alone, inside the quote or on the line after it", () => {
    expect(citeQuotes("> Violence breeds chaos.\n> From chaos we were born\n> — The Gate of the Feral Gods", [sea]))
      .toBe(`> Violence breeds chaos.\n> From chaos we were born\n> — [The Gate of the Feral Gods · An Author](${sea.link})`);
    expect(citeQuotes("> Violence breeds chaos.\n\n— Matt Dinniman", [sea]))
      .toBe(`> Violence breeds chaos.\n\n— [The Gate of the Feral Gods · An Author](${sea.link})`);
  });

  it("matches across an ellipsis, typography and spacing the reply changed", () => {
    const text = "> \"Last came the Tide from the Northern Halls ... the middle   staircase.\"";
    expect(citeQuotes(text, [house, tide])).toContain(`](${tide.link})`);
  });

  it("leaves a quote that already links, one no tool returned, and one too short to tell apart", () => {
    const linked = `> The Beauty of the House\n> — [Piranesi](${house.link})`;
    expect(citeQuotes(linked, [house])).toBe(linked);
    expect(citeQuotes("> A line the reader never kept anywhere at all.", [house])).toBe("> A line the reader never kept anywhere at all.");
    expect(citeQuotes("> its Kindness", [house])).toBe("> its Kindness");
  });

  it("chooses between works by the citation's title, and otherwise does not guess", () => {
    const again = quote(4, house.text, "Another Book");
    expect(citeQuotes("> The Beauty of the House is immeasurable\n> — Another Book", [house, again])).toContain(`](${again.link})`);
    expect(citeQuotes("> The Beauty of the House is immeasurable", [house, again])).toBe("> The Beauty of the House is immeasurable");
  });

  it("keeps link text from breaking out of its brackets", () => {
    const odd = quote(5, "A sentence long enough to be told apart from others.", "Notes [draft] \\ two");
    expect(citeQuotes("> A sentence long enough to be told apart from others.", [odd])).toContain("— [Notes \\[draft\\] \\\\ two · An Author](");
  });
});
