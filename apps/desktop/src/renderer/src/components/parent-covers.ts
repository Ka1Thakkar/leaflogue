import type { WorkId, WorkMedium } from "@leaflogue/contracts";
import { onAnnotationsChanged } from "./annotations-changed";

/** Episodes and songs rarely have art of their own; without it they wear their show's or album's. */
export const INHERITS_COVER: ReadonlySet<WorkMedium> = new Set<WorkMedium>(["episode", "recording"]);

// Each contained work's parent cover, read in one pass and shared by every cover on screen.
let covers: Promise<ReadonlyMap<WorkId, string>> | undefined;
let readAt = 0;
const FRESH_FOR = 30_000;

async function readParentCovers(): Promise<ReadonlyMap<WorkId, string>> {
  const works = window.leaflogue.works;
  if (!works?.listContainsLinks || !works.getMany) return new Map();
  const links = await works.listContainsLinks();
  const parentIds = [...new Set(links.map(({ fromWorkId }) => fromWorkId))];
  if (parentIds.length === 0) return new Map();
  const parents = new Map((await works.getMany(parentIds)).map((work) => [work.id, work.coverUrl]));
  const result = new Map<WorkId, string>();
  for (const { fromWorkId, toWorkId } of links) {
    const cover = parents.get(fromWorkId);
    if (cover && !result.has(toWorkId)) result.set(toWorkId, cover);
  }
  return result;
}

let watching = false;
function forget() { covers = undefined; }

/** The cover a contained work borrows from its show or album, if it has one. */
export async function parentCover(id: WorkId): Promise<string | undefined> {
  if (!watching && typeof window !== "undefined") {
    watching = true;
    onAnnotationsChanged(forget);
    window.addEventListener("focus", forget);
  }
  if (!covers || Date.now() - readAt > FRESH_FOR) {
    readAt = Date.now();
    covers = readParentCovers().catch(() => new Map());
  }
  return (await covers).get(id);
}

/** For tests: start from an empty cache. */
export function resetParentCovers() { covers = undefined; readAt = 0; }
