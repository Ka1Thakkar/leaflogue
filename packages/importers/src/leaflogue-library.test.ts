import { describe, expect, it } from "vitest";
import { parseLeaflogueJson } from "./leaflogue-library";

const film = "7c762143-9bd6-46f9-8bc7-b3d6865e048e";
const quote = "af095476-ce19-4c2c-9ef0-e6a9b98b37b1";
const missing = "11111111-1111-4111-8111-111111111111";

function file(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    format: "leaflogue-library", formatVersion: 5, exportedAt: "2026-12-01T00:00:00.000Z",
    books: [],
    works: [{
      work: { id: film, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], releaseYear: 2023, details: { durationSeconds: 7440 }, status: "finished", pinnedHighlightId: quote, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 },
      highlights: [{ id: quote, bookId: film, text: "Next time is next time.", location: { version: 1, kind: "time", at: 5400 }, colour: "blue", createdAt: 2, updatedAt: 2, revision: 1,
        notes: [
          { id: "22222222-2222-4222-8222-222222222222", bookId: film, highlightId: quote, markdown: "One", origin: "reader", createdAt: 3, updatedAt: 3, revision: 1 },
          { id: "33333333-3333-4333-8333-333333333333", bookId: film, highlightId: quote, markdown: "Two", origin: "ai", createdAt: 4, updatedAt: 4, revision: 1 },
        ] }],
      standaloneNotes: [],
    }],
    workLinks: [{ id: "44444444-4444-4444-8444-444444444444", kind: "adaptation", fromWorkId: missing, toWorkId: film, createdAt: 1, updatedAt: 1, revision: 1 }],
    noteMemberships: [], dailyMedia: { media: ["film"] },
    collections: [], tags: [], organizations: [], readingStatusEvents: [], threads: [], threadHighlightMemberships: [], dailySelections: [],
    ...overrides,
  });
}

describe("Leaflogue library export", () => {
  it("keeps each record's id, the work's medium and every reflection on a quote", () => {
    const { document } = parseLeaflogueJson(file());
    expect(document.books).toEqual([expect.objectContaining({ providerRecordId: film, work: { medium: "film", releaseYear: 2023, details: { durationSeconds: 7440 } }, status: "finished", addedAt: 1 })]);
    expect(document.annotations.map(({ providerRecordId, quoteRecordId, origin }) => [providerRecordId, quoteRecordId, origin])).toEqual([
      [quote, undefined, undefined],
      ["22222222-2222-4222-8222-222222222222", quote, "reader"],
      ["33333333-3333-4333-8333-333333333333", quote, "ai"],
    ]);
    expect(document.annotations[0]).toMatchObject({ quoteLocation: { kind: "time", at: 5400 }, colour: "blue", addedAt: 2 });
    expect(document.library).toMatchObject({ pins: [{ bookRecordId: film, quoteRecordId: quote }], dailyMedia: ["film"] });
  });

  it("leaves out and names a link to a work missing from the file", () => {
    const preview = parseLeaflogueJson(file());
    expect(preview.document.library?.workLinks).toEqual([]);
    expect(preview.warnings[0]?.message).toMatch(/Skipped 1 link or tag/u);
  });

  it("refuses an export from a newer Leaflogue rather than guessing at it", () => {
    expect(() => parseLeaflogueJson(file({ formatVersion: 6 }))).toThrow(/newer Leaflogue/u);
  });

  it("still reads the older portable format", () => {
    const portable = JSON.stringify({ formatVersion: 1, books: [{ id: "b1", title: "A book", authors: [] }], annotations: [{ id: "a1", bookId: "b1", text: "A line" }] });
    expect(parseLeaflogueJson(portable).document).toMatchObject({ books: [{ providerRecordId: "b1" }], annotations: [{ providerRecordId: "a1" }] });
    expect(parseLeaflogueJson(portable).document.library).toBeUndefined();
  });

  it.each([
    ["a quote without an id", { works: [{ work: { id: film, medium: "film", title: "X" }, highlights: [{ text: "x" }], standaloneNotes: [] }] }],
    ["an unknown medium", { works: [{ work: { id: film, medium: "podcast", title: "X" }, highlights: [], standaloneNotes: [] }] }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => parseLeaflogueJson(file(overrides))).toThrow();
  });
});
