import { describe, expect, it } from "vitest";
import type { Work, WorkId, WorkLink } from "@leaflogue/contracts";
import { orderShelf, shelfPlacements } from "./shelf-order";

const work = (id: string, medium: Work["medium"], title: string, extra: Partial<Work> = {}) =>
  ({ id: id as WorkId, medium, title, authors: [], details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0, ...extra }) as Work;
const contains = (from: string, to: string, disc: number, position: number) =>
  ({ id: `${from}-${to}`, kind: "contains", fromWorkId: from, toWorkId: to, disc, position, createdAt: 1, updatedAt: 1, revision: 1 }) as unknown as WorkLink;

describe("orderShelf", () => {
  const album = work("album", "album", "Blue");
  const songs = [work("s2", "recording", "A late song"), work("s1", "recording", "Zebra opener"), work("loose", "recording", "Carry on")];
  const books = [work("b2", "book", "Second", { series: "Dune", seriesNumber: "2" } as Partial<Work>), work("b1", "book", "First", { series: "Dune", seriesNumber: "1" } as Partial<Work>), work("solo", "book", "Emma")];
  const film = work("film", "film", "Arrival");
  const all = [...songs, ...books, film, album];
  const placements = shelfPlacements(all, [contains("album", "s1", 1, 1), contains("album", "s2", 2, 1)]);

  it("keeps an album's songs after it by disc and track, and a series together, among titles", () => {
    expect(orderShelf(all, "grouped", placements).map(({ id }) => id)).toEqual(["film", "album", "s1", "s2", "loose", "b1", "b2", "solo"]);
  });

  it("still groups songs by album when the album itself is filtered out", () => {
    expect(orderShelf(songs, "grouped", placements).map(({ id }) => id)).toEqual(["s1", "s2", "loose"]);
  });

  it("shelves a song on several albums under the first by title", () => {
    const other = work("other", "album", "Abbey");
    const both = shelfPlacements([...all, other], [contains("album", "s1", 1, 1), contains("other", "s1", 1, 4)]);
    expect(both.get("s1" as WorkId)).toMatchObject({ parentId: "other", position: 4 });
  });

  it("sorts by creator and by quotes with the title as a tiebreak", () => {
    const a = work("a", "film", "B", { authors: ["Villeneuve"], highlightCount: 2 });
    const b = work("b", "film", "A", { authors: ["Villeneuve"], highlightCount: 2 });
    expect(orderShelf([a, b], "creator").map(({ id }) => id)).toEqual(["b", "a"]);
    expect(orderShelf([a, b], "quotes").map(({ id }) => id)).toEqual(["b", "a"]);
  });
});
