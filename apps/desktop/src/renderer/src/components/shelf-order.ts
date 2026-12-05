import type { Work, WorkId, WorkLink } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";

export type ShelfSort = "grouped" | "recent" | "title" | "creator" | "quotes";

/** Where a song sits on the album that shelves it. */
export interface ShelfPlacement {
  readonly parentId: WorkId;
  /** The album's title, so its songs still group when the album itself is filtered out. */
  readonly parentTitle: string;
  readonly disc: number;
  readonly position: number;
}

const compareText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * Songs shelve under one album: the first by title when a song is on several.
 * Episodes, when the library lists them, shelve under their show by season
 * and number. Links from works missing from `works` (archived, filtered out)
 * are ignored.
 */
export function shelfPlacements(works: readonly Work[], links: readonly WorkLink[]): ReadonlyMap<WorkId, ShelfPlacement> {
  const byId = new Map(works.map((work) => [work.id, work]));
  const placements = new Map<WorkId, ShelfPlacement>();
  for (const link of links) {
    const parent = byId.get(link.fromWorkId);
    const child = byId.get(link.toWorkId)?.medium;
    // Only the medium a parent holds (an album's songs, a show's episodes) shelves under it.
    if (link.kind !== "contains" || !parent || !child || getWorkAdapter(parent.medium).childMedium !== child) continue;
    const song = child === "recording";
    const current = placements.get(link.toWorkId);
    if (current && compareText(current.parentTitle, parent.title) <= 0) continue;
    placements.set(link.toWorkId, song
      ? { parentId: parent.id, parentTitle: parent.title, disc: link.disc ?? 1, position: link.position ?? Number.MAX_SAFE_INTEGER }
      : { parentId: parent.id, parentTitle: parent.title, disc: link.season ?? 0, position: link.number ?? Number.MAX_SAFE_INTEGER });
  }
  return placements;
}

/** The group a work shelves in under "grouped": its book series, its album, or itself. */
function groupKey(work: Work, placements: ReadonlyMap<WorkId, ShelfPlacement>) {
  const placement = placements.get(work.id);
  if (placement) return { name: placement.parentTitle, id: placement.parentId, rank: [1, placement.disc, placement.position] as const, member: "" };
  if (work.medium === "book" && work.series?.trim()) return { name: work.series.trim(), id: `series:${work.series.trim()}`, rank: [1, 0, 0] as const, member: work.seriesNumber ?? "" };
  return { name: work.title, id: work.id, rank: [0, 0, 0] as const, member: "" };
}

/**
 * The shelf's order. "grouped" keeps a book series, and an album with its songs
 * by disc and track, together where the group's name falls alphabetically.
 * Episodes reach the shelf only when the library lists them; they group under their show.
 */
export function orderShelf(works: readonly Work[], sort: ShelfSort, placements: ReadonlyMap<WorkId, ShelfPlacement> = new Map()): Work[] {
  if (sort !== "grouped") {
    return [...works].sort((a, b) =>
      sort === "title" ? compareText(a.title, b.title)
        : sort === "creator" ? compareText(a.authors.join(", "), b.authors.join(", ")) || compareText(a.title, b.title)
          : sort === "quotes" ? b.highlightCount - a.highlightCount || compareText(a.title, b.title)
            : b.updatedAt - a.updatedAt);
  }
  const keyed = works.map((work) => ({ work, key: groupKey(work, placements) }));
  return keyed.sort((a, b) =>
    compareText(a.key.name, b.key.name) || compareText(a.key.id, b.key.id) ||
    a.key.rank[0] - b.key.rank[0] || a.key.rank[1] - b.key.rank[1] || a.key.rank[2] - b.key.rank[2] ||
    compareText(a.key.member, b.key.member) || compareText(a.work.title, b.work.title),
  ).map(({ work }) => work);
}
