/**
 * A song's lyrics from LRCLIB: open data, no key. Only the song's title,
 * artist, album and length are sent. Timed lyrics (LRC) are preferred, so a
 * quote can open at its line; plain lyrics are kept when that is all there is.
 */

import { CATALOG_HEADERS, CatalogUnavailableError, record, requestJson, text, type CatalogOptions } from "./http";

const API = "https://lrclib.net/api";
const UNAVAILABLE = "LRCLIB is unavailable right now. Try again shortly.";
const MAX_LYRICS_BYTES = 200_000;
/** How far a listing's length may stray from the song's and still be the same recording. */
const LENGTH_TOLERANCE_SECONDS = 4;

export interface LyricsQuery {
  readonly title: string;
  readonly artist?: string;
  readonly album?: string;
  readonly durationSeconds?: number;
}

export interface LyricsFound {
  /** LRC when timed, plain text otherwise. */
  readonly text: string;
  readonly timed: boolean;
  /** "Artist – Title (LRCLIB)", kept as the lyrics' name. */
  readonly name: string;
}

const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The best of LRCLIB's matches for a song, or undefined when none fits. A
 * match must carry the song's title (and its artist, when known); one close
 * to the song's length beats one that isn't, and timed beats plain.
 */
export function bestLyrics(payload: unknown, query: LyricsQuery): LyricsFound | undefined {
  if (!Array.isArray(payload)) throw new CatalogUnavailableError(UNAVAILABLE);
  const title = fold(query.title);
  const artist = query.artist ? fold(query.artist) : undefined;
  let best: { found: LyricsFound; score: number } | undefined;
  for (const candidate of payload.slice(0, 50)) {
    const hit = record(candidate);
    if (hit.instrumental === true) continue;
    const hitTitle = text(hit.trackName, 1_000);
    const hitArtist = text(hit.artistName, 1_000);
    if (!hitTitle || !fold(hitTitle).includes(title) && !title.includes(fold(hitTitle))) continue;
    if (artist && (!hitArtist || !fold(hitArtist).includes(artist) && !artist.includes(fold(hitArtist)))) continue;
    const synced = text(hit.syncedLyrics, MAX_LYRICS_BYTES);
    const plain = text(hit.plainLyrics, MAX_LYRICS_BYTES);
    const lyrics = synced ?? plain;
    if (!lyrics) continue;
    const length = typeof hit.duration === "number" && Number.isFinite(hit.duration) ? hit.duration : undefined;
    const close = query.durationSeconds !== undefined && length !== undefined && Math.abs(length - query.durationSeconds) <= LENGTH_TOLERANCE_SECONDS;
    const score = (close ? 4 : 0) + (synced ? 2 : 0) + (fold(hitTitle) === title ? 1 : 0);
    if (!best || score > best.score) {
      best = { score, found: { text: lyrics, timed: Boolean(synced), name: `${hitArtist ? `${hitArtist} – ` : ""}${hitTitle} (LRCLIB)` } };
    }
  }
  return best?.found;
}

/** A song's lyrics from LRCLIB, or undefined when it has none. */
export async function fetchLrclibLyrics(query: LyricsQuery, options: CatalogOptions = {}): Promise<LyricsFound | undefined> {
  const title = query.title.normalize("NFC").trim();
  if (!title || title.length > 500) throw new Error("This song needs a title to look up its lyrics");
  const url = new URL(`${API}/search`);
  url.searchParams.set("track_name", title);
  if (query.artist?.trim()) url.searchParams.set("artist_name", query.artist.trim().slice(0, 500));
  if (query.album?.trim()) url.searchParams.set("album_name", query.album.trim().slice(0, 500));
  try {
    const found = bestLyrics(await requestJson(url, options, CATALOG_HEADERS), query);
    if (found || !query.album) return found;
    // An album named differently on LRCLIB hides the song; ask again without it.
    url.searchParams.delete("album_name");
    return bestLyrics(await requestJson(url, options, CATALOG_HEADERS), query);
  } catch (error) {
    if (error instanceof CatalogUnavailableError) throw new CatalogUnavailableError(UNAVAILABLE);
    throw error;
  }
}
