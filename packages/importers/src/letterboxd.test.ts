import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { letterboxdFileName, looksLikeLetterboxdCsv, parseLetterboxdExport, reviewMarkdown, stars, type LetterboxdFile } from "./letterboxd";

/** The synthetic export in fixtures/letterboxd: invented films, no personal data. */
function fixture(...names: string[]): LetterboxdFile[] {
  return names.map((name) => ({ name, text: readFileSync(new URL(`./fixtures/letterboxd/${name}`, import.meta.url), "utf8") }));
}
const EXPORT = ["diary.csv", "reviews.csv", "ratings.csv", "watched.csv", "watchlist.csv", "likes/films.csv"];

describe("Letterboxd export", () => {
  const preview = parseLetterboxdExport(fixture(...EXPORT), ["lists/favourites.csv", "deleted/reviews.csv", "profile.csv"]);
  const film = (title: string) => preview.document.books.find((book) => book.title === title)!;
  const notes = (title: string) => preview.document.annotations.filter(({ bookProviderRecordId }) => bookProviderRecordId === film(title).providerRecordId).map(({ note }) => note);

  it("imports a rewatched film once, with each review as a reflection under its star rating", () => {
    expect(preview.document.books.filter((book) => book.title === "The Lantern Keeper")).toHaveLength(1);
    expect(film("The Lantern Keeper")).toMatchObject({ work: { medium: "film", releaseYear: 2019 }, status: "finished", completedOn: "2024-06-09", authors: [] });
    expect(film("The Lantern Keeper").optIn).toBeUndefined();
    expect(notes("The Lantern Keeper")).toEqual([
      "★★★★½\n\nQuiet and *patient*.\nA second line, with a \"quoted\" word.",
      "★★★★★\n\nBetter the second time & warmer.",
    ]);
  });

  it("makes films logged or watched without a review opt-in, keeping a rating as a star-only reflection", () => {
    expect(film("Paper Harbour")).toMatchObject({ status: "finished", completedOn: "2024-02-01", optIn: true });
    expect(notes("Paper Harbour")).toEqual(["★★★"]);
    expect(film("Northbound")).toMatchObject({ optIn: true, completedOn: "2024-02-28", work: { releaseYear: 1998 } });
    expect(notes("Northbound")).toEqual([]);
    // Marked watched with no diary date: the day stays unknown rather than becoming the log date.
    expect(film("Glass Orchard")).toMatchObject({ status: "finished", optIn: true });
    expect(film("Glass Orchard").completedOn).toBeUndefined();
  });

  it("brings the watchlist in as want to watch, by default", () => {
    expect(film("Saltwater Hymn")).toMatchObject({ status: "unread" });
    expect(film("Saltwater Hymn").optIn).toBeUndefined();
  });

  it("names likes, tags and lists as not imported, and never reads deleted entries", () => {
    expect(preview.warnings.map(({ message }) => message)).toEqual(["Not imported: likes (1 film; Leaflogue has no likes), Letterboxd tags on 1 entry, lists."]);
    expect(preview.document.books.some((book) => book.title === "A Deleted Film")).toBe(false);
  });

  it("leaves out only a review too long to keep, and says so, instead of failing the whole export", () => {
    const long = fixture(...EXPORT).map((file) => file.name === "reviews.csv" ? { ...file, text: file.text.replace("warmer", "warmer ".repeat(4000)) } : file);
    const result = parseLetterboxdExport(long);
    expect(result.document.annotations.length).toBe(preview.document.annotations.length - 1);
    expect(result.warnings.some(({ message }) => message.includes("longer than a reflection can be"))).toBe(true);
  });

  it("gives an edited review the same identity, so importing again updates instead of duplicating", () => {
    const edited = fixture(...EXPORT).map((file) => file.name === "reviews.csv" ? { ...file, text: file.text.replace("warmer", "kinder") } : file);
    const again = parseLetterboxdExport(edited);
    expect(again.document.books.map(({ providerRecordId }) => providerRecordId)).toEqual(preview.document.books.map(({ providerRecordId }) => providerRecordId));
    expect(again.document.annotations.map(({ providerRecordId }) => providerRecordId)).toEqual(preview.document.annotations.map(({ providerRecordId }) => providerRecordId));
  });

  it("reads one CSV chosen on its own, telling the files apart by name or columns", () => {
    const [watchlist] = fixture("watchlist.csv");
    expect(looksLikeLetterboxdCsv(watchlist!.text)).toBe(true);
    expect(looksLikeLetterboxdCsv("Book Id,Title,Author,Exclusive Shelf,My Review\n")).toBe(false);
    expect(letterboxdFileName("/Downloads/watchlist.csv", watchlist!.text)).toBe("watchlist.csv");
    expect(letterboxdFileName("films.csv", watchlist!.text)).toBe("likes/films.csv");
    expect(letterboxdFileName("export (2).csv", fixture("reviews.csv")[0]!.text)).toBe("reviews.csv");
    expect(parseLetterboxdExport([{ name: "watchlist.csv", text: watchlist!.text }]).document.books).toHaveLength(1);
  });

  it("writes ratings as half stars and keeps a review's light formatting as Markdown", () => {
    expect([0.5, 1, 3.5, 5].map(stars)).toEqual(["½", "★", "★★★½", "★★★★★"]);
    expect(reviewMarkdown("<p>One <b>bold</b> line.</p><p>Two &lt;3 <a href=\"x\">link</a></p>")).toBe("One **bold** line.\n\nTwo <3 link");
  });

  it("refuses an export with no films and a file that isn't a Letterboxd list", () => {
    expect(() => parseLetterboxdExport(fixture("likes/films.csv"))).toThrow(/no reviewed/u);
    expect(() => parseLetterboxdExport([{ name: "diary.csv", text: "Title,Author\nA,B\n" }])).toThrow(/not a Letterboxd/u);
  });
});
