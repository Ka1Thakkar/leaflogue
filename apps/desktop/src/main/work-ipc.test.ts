import { describe, expect, it } from "vitest";
import { validateAddCatalogEpisodes, validateShowSearch, validateChangeWorkMedium, validateDailyMedia, validateDeleteWorkLink, validateNewContainedWork, validateNewWork, validateNewWorkLink, validatePinQuote, validateUpdateWorkLink, validateUpdateWorkMetadata, validateWorkMediumPreview, validateWorkQuery } from "./work-ipc";

describe("work requests from the renderer", () => {
  it("adds TVmaze episodes only for a show id and a whole TVmaze id", () => {
    expect(validateAddCatalogEpisodes({ showId: ID, tvmazeId: 3521 })).toEqual({ showId: ID, tvmazeId: 3521 });
    for (const invalid of [null, { showId: ID }, { showId: "nope", tvmazeId: 1 }, { showId: ID, tvmazeId: 0 }, { showId: ID, tvmazeId: 1.5 },
      { showId: ID, tvmazeId: "3521" }, { showId: ID, tvmazeId: 1, url: "https://example.com" }]) {
      expect(() => validateAddCatalogEpisodes(invalid)).toThrow("Episode request is invalid");
    }
    expect(validateShowSearch("Mushishi", 2005)).toEqual({ query: "Mushishi", year: 2005 });
    expect(validateShowSearch("Mushishi", undefined)).toEqual({ query: "Mushishi" });
    for (const [query, year] of [[1, undefined], ["x", 0], ["x", "2005"]]) expect(() => validateShowSearch(query, year)).toThrow();
  });

  it("accepts a new work in its medium's shape, normalized, and refuses fields its medium lacks", () => {
    expect(validateNewWork({ medium: "film", title: "  Arrival ", authors: ["Denis Villeneuve"], releaseYear: 2016, details: { durationSeconds: 6960 } }))
      .toEqual({ medium: "film", title: "Arrival", authors: ["Denis Villeneuve"], releaseYear: 2016, details: { durationSeconds: 6960 } });
    for (const invalid of [
      null,
      { medium: "podcast", title: "x" },
      { medium: "film", title: "x", isbn13: "9780306406157" },
      { medium: "film", title: "x", details: { platforms: ["PC"] } },
      { medium: "film", title: "x", releaseYear: 0 },
      { medium: "film", title: "x".repeat(2_000) },
    ]) {
      expect(() => validateNewWork(invalid)).toThrow();
    }
  });

  it("edits a work only by id and the revision the reader saw", () => {
    expect(validateUpdateWorkMetadata({ id: ID, expectedRevision: 3, medium: "game", title: "Red Dead Redemption 2", details: { platforms: ["PS4", "PS4"] } }))
      .toEqual({ id: ID, expectedRevision: 3, medium: "game", title: "Red Dead Redemption 2", authors: [], details: { platforms: ["PS4"] } });
    for (const invalid of [
      { id: "nope", expectedRevision: 3, medium: "game", title: "x" },
      { id: ID, expectedRevision: -1, medium: "game", title: "x" },
      { id: ID, medium: "game", title: "x" },
    ]) expect(() => validateUpdateWorkMetadata(invalid)).toThrow(/Work update is invalid/);
  });

  it("lists works by medium and page, within limits", () => {
    expect(validateWorkQuery(undefined)).toBeUndefined();
    expect(validateWorkQuery({ medium: "album", limit: 50, offset: 100, includeArchived: false })).toEqual({ medium: "album", limit: 50, offset: 100, includeArchived: false });
    for (const invalid of [{ medium: "podcast" }, { limit: 0 }, { limit: 201 }, { offset: -1 }, { includeArchived: "yes" }, { sort: "title" }]) {
      expect(() => validateWorkQuery(invalid)).toThrow(/Work query is invalid/);
    }
  });

  it("links two works with a known kind and optional positive positions", () => {
    expect(validateNewWorkLink({ kind: "contains", fromWorkId: ID, toWorkId: OTHER, season: 1, number: 10 }))
      .toEqual({ kind: "contains", fromWorkId: ID, toWorkId: OTHER, season: 1, number: 10 });
    expect(validateUpdateWorkLink({ id: LINK, expectedRevision: 1, kind: "adaptation", fromWorkId: ID, toWorkId: OTHER }))
      .toEqual({ id: LINK, expectedRevision: 1, kind: "adaptation", fromWorkId: ID, toWorkId: OTHER });
    expect(validateDeleteWorkLink({ id: LINK, expectedRevision: 2 })).toEqual({ id: LINK, expectedRevision: 2 });
    for (const invalid of [
      { kind: "remake", fromWorkId: ID, toWorkId: OTHER },
      { kind: "contains", fromWorkId: ID, toWorkId: "x" },
      { kind: "contains", fromWorkId: ID, toWorkId: OTHER, number: 0 },
      { kind: "contains", fromWorkId: ID, toWorkId: OTHER, disc: 1.5 },
      { kind: "contains", fromWorkId: ID, toWorkId: OTHER, extra: 1 },
    ]) expect(() => validateNewWorkLink(invalid)).toThrow(/Work link is invalid/);
    expect(() => validateDeleteWorkLink({ id: LINK })).toThrow(/Work link is invalid/);
  });

  it("adds a work inside another only with a parent id, a valid work and positive positions", () => {
    const parentId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41";
    expect(validateNewContainedWork({ parentId, work: { medium: "episode", title: " Pilot " }, season: 1, number: 2 }))
      .toEqual({ parentId, work: { medium: "episode", title: "Pilot", authors: [], details: {} }, season: 1, number: 2 });
    for (const invalid of [
      null,
      { parentId: "nope", work: { medium: "episode", title: "Pilot" } },
      { parentId, work: { medium: "episode", title: "" } },
      { parentId, work: { medium: "episode", title: "Pilot" }, season: 0 },
      { parentId, work: { medium: "episode", title: "Pilot" }, number: 1.5 },
      { parentId, work: { medium: "episode", title: "Pilot" }, kind: "adaptation" },
    ]) expect(() => validateNewContainedWork(invalid)).toThrow();
  });

  it("changes a work's medium only with the preview's confirmation", () => {
    expect(validateWorkMediumPreview(ID, "film")).toEqual({ id: ID, medium: "film" });
    expect(validateChangeWorkMedium({ id: ID, medium: "film", expectedRevision: 4, confirmationToken: "token-1" }))
      .toEqual({ id: ID, medium: "film", expectedRevision: 4, confirmationToken: "token-1" });
    expect(() => validateWorkMediumPreview(ID, "podcast")).toThrow(/Medium change is invalid/);
    expect(() => validateChangeWorkMedium({ id: ID, medium: "film", expectedRevision: 4 })).toThrow(/Medium change is invalid/);
  });

  it("pins a quote, or clears the pin, by ids and the revision the reader saw", () => {
    expect(validatePinQuote({ workId: ID, highlightId: OTHER, expectedRevision: 2 })).toEqual({ workId: ID, highlightId: OTHER, expectedRevision: 2 });
    expect(validatePinQuote({ workId: ID, highlightId: null, expectedRevision: 3 })).toEqual({ workId: ID, highlightId: null, expectedRevision: 3 });
    for (const invalid of [{ workId: ID, expectedRevision: 2 }, { workId: ID, highlightId: "x", expectedRevision: 2 }, { workId: ID, highlightId: null, expectedRevision: 2, extra: 1 }]) {
      expect(() => validatePinQuote(invalid)).toThrow(/Pin is invalid/);
    }
  });

  it("sets the daily highlight's media as distinct known media", () => {
    expect(validateDailyMedia(["book", "film"], 2)).toEqual({ media: ["book", "film"], expectedRevision: 2 });
    for (const [media, revision] of [[["book", "book"], 1], [["podcast"], 1], ["book", 1], [["book"], -1]] as const) {
      expect(() => validateDailyMedia(media, revision)).toThrow(/Daily media is invalid/);
    }
  });
});

const ID = "5a540f21-7f61-44d7-89a5-f1b4643ce26c";
const OTHER = "6b651032-8a72-45e8-9ab6-a2c5754df37d";
const LINK = "7c762143-9b83-46f9-8bc7-b3d6865e048e";
