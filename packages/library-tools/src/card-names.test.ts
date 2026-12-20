import { describe, expect, it } from "vitest";
import { linkCards, type NamedCard } from "./card-names";

const id = (n: number) => `${"a".repeat(8)}-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
const piranesi: NamedCard = { title: "Piranesi", link: `leaflogue://work/${id(1)}`, medium: "book" };
const arrivalBook: NamedCard = { title: "Arrival", link: `leaflogue://work/${id(2)}`, medium: "book" };
const arrivalFilm: NamedCard = { title: "Arrival", link: `leaflogue://work/${id(3)}`, medium: "film" };
const houses: NamedCard = { title: "Houses: larger inside", link: `leaflogue://thread/${id(4)}` };
const year: NamedCard = { title: "Statistics", link: "leaflogue://stats/year" };

describe("linkCards", () => {
  it("links a work or thread named in double brackets to the card the look-ups returned", () => {
    expect(linkCards("Here:\n\n[[Piranesi]]\n[[houses: larger inside]]", [piranesi, houses]))
      .toBe(`Here:\n\n[Piranesi](${piranesi.link})\n[Houses: larger inside](${houses.link})`);
  });

  it("keeps a pick's reason and a name inside a sentence", () => {
    expect(linkCards("[[Piranesi]] — a house that is a world\nYou loved [[Piranesi]].", [piranesi]))
      .toBe(`[Piranesi](${piranesi.link}) — a house that is a world\nYou loved [Piranesi](${piranesi.link}).`);
  });

  it("tells works that share a title apart by their kind, and otherwise does not guess", () => {
    expect(linkCards("[[Arrival · film]]", [arrivalBook, arrivalFilm])).toBe(`[Arrival](${arrivalFilm.link})`);
    expect(linkCards("[[Arrival]]", [arrivalBook, arrivalFilm])).toBe("Arrival");
  });

  it("accepts a title the reply shortened, when only one card begins with it", () => {
    const long: NamedCard = { title: "Piranesi: A Novel", link: `leaflogue://work/${id(5)}` };
    expect(linkCards("[[Piranesi]]", [long])).toBe(`[Piranesi: A Novel](${long.link})`);
  });

  it("draws statistics from the last figures looked up", () => {
    const all: NamedCard = { title: "Statistics", link: "leaflogue://stats/all" };
    expect(linkCards("[[Statistics]]", [year, all])).toBe(`[Statistics](${all.link})`);
    expect(linkCards("[[Statistics · this year]]", [year])).toBe(`[Statistics](${year.link})`);
  });

  it("leaves a name nothing returned as its words, and code as written", () => {
    expect(linkCards("[[Dune]] and `[[Piranesi]]`", [piranesi])).toBe("Dune and `[[Piranesi]]`");
    expect(linkCards("```\n[[Piranesi]]\n```", [piranesi])).toBe("```\n[[Piranesi]]\n```");
  });

  it("keeps link text from breaking out of its brackets", () => {
    const odd: NamedCard = { title: "Notes [draft]", link: `leaflogue://work/${id(6)}` };
    expect(linkCards("[[Notes [draft]]]", [odd])).toBe(`[Notes \\[draft\\]](${odd.link})`);
  });
});
