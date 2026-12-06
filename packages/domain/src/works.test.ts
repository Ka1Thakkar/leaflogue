import { describe, expect, expectTypeOf, it } from "vitest";
import { getWorkAdapter, listWorkAdapters, normalizeWorkMetadata, workLabel } from "./index";

describe("work adapters", () => {
  it("offers reading tools only for books and uses film-specific statuses", () => {
    expect(getWorkAdapter("book").capabilities).toEqual({ reader: true, calibre: true, dialogue: false, lyrics: false });
    expect(getWorkAdapter("film").capabilities).toEqual({ reader: false, calibre: false, dialogue: true, lyrics: false });
    expect(getWorkAdapter("film").statuses).toEqual([
      { value: "unread", label: "Want to watch" }, { value: "finished", label: "Watched" },
    ]);
  });
});


describe("work metadata", () => {
  it("normalizes a film without adding book fields", () => {
    expect(normalizeWorkMetadata({ medium: "film", title: "  Arrival  ", authors: [" Denis   Villeneuve ", "Denis Villeneuve"],
      releaseYear: 2016, details: { version: " Theatrical   cut ", durationSeconds: 6960 } })).toEqual({
      medium: "film", title: "Arrival", authors: ["Denis Villeneuve"], releaseYear: 2016,
      details: { version: "Theatrical cut", durationSeconds: 6960 },
    });
  });
});

describe("credits", () => {
  it("keeps a film's credits in its own roles, ordered as the medium shows them, and gives books none", () => {
    expect(getWorkAdapter("film").creditRoles).toEqual(["Director", "Writer", "Cast", "Music", "Cinematography", "Producer"]);
    expect(getWorkAdapter("book").creditRoles).toEqual([]);
    expect(normalizeWorkMetadata({ medium: "film", title: "Arrival", details: { credits: [
      { role: "Cast", name: " Amy   Adams ", character: "Louise Banks" },
      { role: "Director", name: "Denis Villeneuve" },
      { role: "Cast", name: "Jeremy Renner", character: " " },
    ] } }).details).toEqual({ credits: [
      { role: "Director", name: "Denis Villeneuve" },
      { role: "Cast", name: "Amy Adams", character: "Louise Banks" },
      { role: "Cast", name: "Jeremy Renner" },
    ] });
    for (const credits of [
      [{ role: "Gaffer", name: "Someone" }],
      [{ role: "Director", name: " " }],
      [{ role: "Director", name: "x".repeat(301) }],
      [{ role: "Director", name: "A", extra: true }],
      Array.from({ length: 201 }, (_, index) => ({ role: "Cast", name: `Person ${index}` })),
    ]) expect(() => normalizeWorkMetadata({ medium: "film", title: "Arrival", details: { credits } })).toThrow(/Credit/);
    expect(() => normalizeWorkMetadata({ medium: "book", title: "Piranesi", details: { credits: [{ role: "Director", name: "A" }] } })).toThrow();
  });
});

it("rejects prototype names and unknown media instead of selecting a book adapter", () => {
  for (const value of ["__proto__", "constructor", "toString", "track", "article", "", null, 1, {}]) {
    expect(() => getWorkAdapter(value)).toThrow("supported work medium");
  }
});

it("gives episodes a watched status, songs none, while keeping parent-specific navigation", () => {
  expect(getWorkAdapter("episode").statuses).toEqual([{ value: "unread", label: "Not watched" }, { value: "finished", label: "Watched" }]);
  expect(getWorkAdapter("recording").statuses).toEqual([]);
  expect(getWorkAdapter("show").childMedium).toBe("episode");
  expect(getWorkAdapter("album").childMedium).toBe("recording");
});

it("returns all seven policies as immutable shared values", () => {
  expect(listWorkAdapters().map(({ medium }) => medium)).toEqual(["book", "film", "show", "episode", "album", "recording", "game"]);
  const film = getWorkAdapter("film");
  expect(Reflect.set(film.capabilities, "reader", true)).toBe(false);
  expect(Reflect.set(film.statuses[0]!, "label", "Changed")).toBe(false);
  expect(Reflect.set(film.detailFields[0]!, "key", "isbn13")).toBe(false);
  expect(getWorkAdapter("film")).toBe(film);
});


it("rejects non-string platform entries at the public metadata seam", () => {
  expect(() => normalizeWorkMetadata({ medium: "game", title: "Hades", details: { platforms: [undefined] } }))
    .toThrow("Platform is invalid");
});

it("reports generic work errors instead of calling a film a book", () => {
  expect(() => normalizeWorkMetadata({ medium: "film", title: " " })).toThrow("Work title is required");
});

it.each([
  { medium: "film", isbn13: "9780143127550" },
  { medium: "show", publisher: "A publisher" },
  { medium: "album", series: "A series" },
  { medium: "game", seriesNumber: "2" },
])("rejects book-only metadata on $medium", (fields) => {
  expect(() => normalizeWorkMetadata({ title: "Example", ...fields })).toThrow("unsupported by its medium");
});

it.each([
  { details: { durationSeconds: 0 } },
  { details: { durationSeconds: -1 } },
  { details: { durationSeconds: 1.5 } },
  { details: { durationSeconds: Number.POSITIVE_INFINITY } },
  { details: { durationSeconds: "120" } },
  { details: { version: 7 } },
  { details: { platforms: ["PC"] } },
  { details: [] },
  { details: null },
  { releaseYear: 0 },
  { releaseYear: 10000 },
  { releaseYear: 2016.5 },
  { releaseYear: "2016" },
  { authors: [null] },
  { coverUrl: "file:///tmp/cover.png" },
  { coverUrl: "https://user:password@example.org/cover.png" },
])("rejects invalid film input %j", (fields) => {
  expect(() => normalizeWorkMetadata({ medium: "film", title: "Arrival", ...fields })).toThrow();
});

it("reuses book metadata rules and keeps the same ISBN and creator normalization", () => {
  expect(normalizeWorkMetadata({ medium: "book", title: " Piranesi ", authors: [" Susanna   Clarke "], isbn13: "978-0-14-312755-0" }))
    .toEqual({ medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], isbn13: "9780143127550", details: {} });
});

it("normalizes game platforms and optional blank fields without mutating the caller", () => {
  const input = { medium: "game" as const, title: " Hades ", authors: ["Supergiant Games"],
    details: { version: " ", platforms: [" PC ", "Switch", "PC", " "] } };
  const result = normalizeWorkMetadata(input);
  expect(result).toEqual({ medium: "game", title: "Hades", authors: ["Supergiant Games"], details: { platforms: ["PC", "Switch"] } });
  expect(input.details.platforms).toEqual([" PC ", "Switch", "PC", " "]);
  expect(normalizeWorkMetadata(result)).toEqual(result);
});


it("preserves medium inference through the public functions", () => {
  expectTypeOf(getWorkAdapter("film").medium).toEqualTypeOf<"film">();
  expectTypeOf(normalizeWorkMetadata({ medium: "film", title: "Arrival" }).medium).toEqualTypeOf<"film">();
});

describe("show format", () => {
  it("keeps an anime's format, names it Anime, and rejects formats it doesn't know", () => {
    const anime = normalizeWorkMetadata({ medium: "show", title: "Frieren", details: { format: "anime" } });
    expect(anime.details).toEqual({ format: "anime" });
    expect(workLabel(anime)).toBe("Anime");
    expect(workLabel({ medium: "show", details: {} })).toBe("Show");
    expect(() => normalizeWorkMetadata({ medium: "show", title: "X", details: { format: "cartoon" } } as never)).toThrow("Format is not one this medium uses");
    expect(() => normalizeWorkMetadata({ medium: "film", title: "X", details: { format: "anime" } } as never)).toThrow();
  });
});
