import { MAX_EPISODES_PER_ADD, type EpisodeListing, type NewWork, type ReadingStatus } from "@leaflogue/contracts";
import { normalizeWorkMetadata } from "./works";

/*
 * A show's episodes: how their watched statuses move the show, and which of
 * a listing's episodes a show still needs. Storage applies both inside its
 * own writes; nothing here touches a store or the network.
 */

/**
 * The show's status after the reader marks one of its episodes, or undefined
 * when the show stays as it is. Episodes only ever move their show forward,
 * so a status the reader chose is never taken back by a click in the list:
 *
 * - Watching an episode of a show you want to watch starts it: Watching.
 * - Watching the last unwatched episode finishes it: Watched, from Want to
 *   watch, Watching or On hold alike, since every episode has been seen.
 * - On hold stays on hold until then: one episode may be a rewatch, and only
 *   the reader knows when they are back.
 * - Marking an episode not watched changes nothing. A watched show may have
 *   been marked by the reader before its episodes were listed, and a stray
 *   click should not reopen it; the reader moves the show back themselves.
 *
 * `episodes` holds the statuses of every live episode after the change,
 * including the one just marked.
 */
export function showStatusAfterEpisode(show: ReadingStatus, episode: ReadingStatus, episodes: readonly ReadingStatus[]): ReadingStatus | undefined {
  if (episode !== "finished" || show === "finished") return undefined;
  if (episodes.length > 0 && episodes.every((status) => status === "finished")) return "finished";
  return show === "unread" ? "reading" : undefined;
}

/** An episode the show already has, by its place and title. */
export interface ExistingEpisode {
  readonly season?: number;
  readonly number?: number;
  readonly title: string;
}

/** A listed episode to add, with the place it takes in the show. */
export interface PlannedEpisode {
  readonly season: number;
  readonly number: number;
  readonly work: NewWork<"episode">;
}

/** Titles compared the way a reader reads them: case, spacing and accents' composition aside. */
function foldTitle(title: string): string {
  return title.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}

/** What a new episode takes from its show: its cover, so the episode looks like the show it belongs to. */
export interface EpisodeShow {
  readonly coverUrl?: string;
}

/** One listed episode as a new episode work, or undefined when its title or numbers are unusable. */
function episodeWork(listing: EpisodeListing, show: EpisodeShow): NewWork<"episode"> | undefined {
  const releaseYear = listing.airdate ? Number(listing.airdate.slice(0, 4)) : undefined;
  try {
    return normalizeWorkMetadata({
      medium: "episode", title: listing.title, ...(show.coverUrl ? { coverUrl: show.coverUrl } : {}),
      ...(releaseYear && releaseYear >= 1 && releaseYear <= 9999 ? { releaseYear } : {}),
      ...(listing.durationSeconds ? { details: { durationSeconds: listing.durationSeconds } } : {}),
    });
  } catch {
    return undefined;
  }
}

const isPlace = (value: number | undefined): value is number => value !== undefined && Number.isSafeInteger(value) && value >= 0;

/** What adding a listing would do: the episodes to add, and how many listed ones the show already has. */
export interface EpisodePlan {
  readonly add: readonly PlannedEpisode[];
  readonly kept: number;
}

/**
 * The listed episodes a show does not have yet, in listing order, so adding
 * the same listing again adds nothing. A numbered episode is the same
 * episode when its season and number match, whatever the reader titled it.
 * A special without a number is matched by title within its season and takes
 * the next free number there. Listings without a usable title or place are
 * left out. New episodes take the show's cover. At most `MAX_EPISODES_PER_ADD`
 * are added at once.
 */
export function planEpisodeAdditions(existing: readonly ExistingEpisode[], listings: readonly EpisodeListing[], show: EpisodeShow = {}): EpisodePlan {
  const places = new Set<string>();
  const titles = new Set<string>();
  const highest = new Map<number, number>();
  const take = (season: number, number: number, title: string) => {
    places.add(`${season}:${number}`);
    titles.add(`${season}:${foldTitle(title)}`);
    highest.set(season, Math.max(highest.get(season) ?? 0, number));
  };
  for (const episode of existing) {
    const season = episode.season ?? 0;
    if (isPlace(episode.number)) take(season, episode.number, episode.title);
    else titles.add(`${season}:${foldTitle(episode.title)}`);
  }
  const planned: PlannedEpisode[] = [];
  let kept = 0;
  for (const listing of listings) {
    if (planned.length >= MAX_EPISODES_PER_ADD) break;
    if (!isPlace(listing.season) || (listing.number !== undefined && !isPlace(listing.number))) continue;
    const work = episodeWork(listing, show);
    if (!work) continue;
    const { season } = listing;
    if (listing.number !== undefined ? places.has(`${season}:${listing.number}`) : titles.has(`${season}:${foldTitle(work.title)}`)) {
      kept += 1;
      continue;
    }
    let number = listing.number ?? (highest.get(season) ?? 0) + 1;
    while (listing.number === undefined && places.has(`${season}:${number}`)) number += 1;
    take(season, number, work.title);
    planned.push({ season, number, work });
  }
  return { add: planned, kept };
}
