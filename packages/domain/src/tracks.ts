import { MAX_TRACKS_PER_ADD, type NewWork, type TrackListing } from "@leaflogue/contracts";
import { normalizeWorkMetadata } from "./works";

/** A song the album already has, by its place and title. */
export interface ExistingTrack {
  readonly disc?: number;
  readonly position?: number;
  readonly title: string;
}

/** A listed song to add, with the place it takes on the album. */
export interface PlannedTrack {
  readonly disc: number;
  readonly position: number;
  readonly work: NewWork<"recording">;
}

export interface TrackPlan {
  readonly add: readonly PlannedTrack[];
  readonly kept: number;
}

const foldTitle = (title: string) => title.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
const isPlace = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 100_000;

/**
 * The listed songs an album does not have yet, in listing order, so adding
 * the same release again adds nothing. A song is the album's already when
 * its disc and track match, or when the album has a song of that title. New
 * songs take the album's artists, cover and year, as a typed one does. At most
 * `MAX_TRACKS_PER_ADD` are added at once.
 */
export function planTrackAdditions(
  existing: readonly ExistingTrack[], listings: readonly TrackListing[],
  album: { readonly authors: readonly string[]; readonly coverUrl?: string; readonly releaseYear?: number },
): TrackPlan {
  const places = new Set(existing.filter((track) => isPlace(track.position)).map((track) => `${track.disc ?? 1}:${track.position}`));
  const titles = new Set(existing.map((track) => foldTitle(track.title)));
  const add: PlannedTrack[] = [];
  let kept = 0;
  for (const listing of listings) {
    if (add.length >= MAX_TRACKS_PER_ADD) break;
    if (!isPlace(listing.disc) || !isPlace(listing.position)) continue;
    let work: NewWork<"recording">;
    try {
      work = normalizeWorkMetadata({
        medium: "recording", title: listing.title, authors: album.authors,
        ...(album.coverUrl ? { coverUrl: album.coverUrl } : {}), ...(album.releaseYear ? { releaseYear: album.releaseYear } : {}),
        ...(listing.durationSeconds ? { details: { durationSeconds: listing.durationSeconds } } : {}),
      });
    } catch {
      continue;
    }
    const place = `${listing.disc}:${listing.position}`;
    if (places.has(place) || titles.has(foldTitle(work.title))) { kept += 1; continue; }
    places.add(place);
    titles.add(foldTitle(work.title));
    add.push({ disc: listing.disc, position: listing.position, work });
  }
  return { add, kept };
}
