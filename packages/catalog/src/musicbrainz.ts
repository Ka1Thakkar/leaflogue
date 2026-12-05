/**
 * An album's songs from MusicBrainz: open data, no key. Only the typed album
 * title and artist, then the chosen release's ID, are sent. MusicBrainz asks
 * for one request a second and a User-Agent that names the app; both lookups
 * are one request each, made only when the reader asks.
 */

import { MAX_TRACKS_PER_ADD, type CatalogAlbumListing, type TrackListing } from "@leaflogue/contracts";
import { CATALOG_HEADERS, CatalogUnavailableError, record, requestJson, text, type CatalogOptions } from "./http";

const API = "https://musicbrainz.org/ws/2";
const MAX_RELEASES = 10;
const UNAVAILABLE = "MusicBrainz is unavailable right now. Try again shortly.";
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** The longest a track may claim to run, in seconds; anything longer is a data error. */
const MAX_TRACK_SECONDS = 6 * 3600;

/** A MusicBrainz ID as sent in a path: a lowercase UUID, nothing else. */
export function validMusicBrainzId(value: unknown): value is string {
  return typeof value === "string" && MBID.test(value);
}

/** A phrase for MusicBrainz's search, with its query syntax taken literally. */
const phrase = (value: string) => `"${value.replace(/[\\"]/gu, (character) => `\\${character}`)}"`;

const artistOf = (credit: unknown): string | undefined => {
  if (!Array.isArray(credit)) return undefined;
  const joined = credit.slice(0, 10).map((part) => `${text(record(part).name, 300) ?? ""}${text(record(part).joinphrase, 50) ?? ""}`).join("").trim();
  return joined || undefined;
};

/** MusicBrainz's release search as albums to choose from, best match first. */
export function musicBrainzReleaseListings(payload: unknown): CatalogAlbumListing[] {
  const releases = record(payload).releases;
  if (!Array.isArray(releases)) throw new CatalogUnavailableError(UNAVAILABLE);
  return releases.slice(0, MAX_RELEASES).flatMap((candidate): CatalogAlbumListing[] => {
    const release = record(candidate);
    const title = text(release.title, 1_000);
    if (!validMusicBrainzId(release.id) || !title) return [];
    const artist = artistOf(release["artist-credit"]);
    const year = Number(/^(\d{4})/u.exec(text(release.date, 10) ?? "")?.[1]);
    const trackCount = release["track-count"];
    const formats = Array.isArray(release.media) ? [...new Set(release.media.slice(0, 10).map((medium) => text(record(medium).format, 40)).filter(Boolean))] : [];
    const edition = [text(release.country, 4), formats.join(" + ")].filter(Boolean).join(" · ");
    return [{
      releaseId: release.id, title, ...(artist ? { artist } : {}),
      ...(year >= 1800 && year <= 2100 ? { year } : {}),
      ...(typeof trackCount === "number" && Number.isSafeInteger(trackCount) && trackCount > 0 ? { trackCount } : {}),
      ...(edition ? { edition } : {}),
    }];
  });
}

/** A release's songs in disc and track order. Data tracks and unusable entries are left out. */
export function musicBrainzTrackListings(payload: unknown): TrackListing[] {
  const media = record(payload).media;
  if (!Array.isArray(media)) throw new CatalogUnavailableError(UNAVAILABLE);
  const listings: TrackListing[] = [];
  media.slice(0, 50).forEach((candidate, index) => {
    const medium = record(candidate);
    const disc = typeof medium.position === "number" && Number.isSafeInteger(medium.position) && medium.position >= 1 ? medium.position : index + 1;
    if (!Array.isArray(medium.tracks)) return;
    for (const entry of medium.tracks) {
      if (listings.length >= MAX_TRACKS_PER_ADD) return;
      const track = record(entry);
      const title = text(track.title, 1_000) ?? text(record(track.recording).title, 1_000);
      const position = track.position;
      if (!title || typeof position !== "number" || !Number.isSafeInteger(position) || position < 1 || position > 100_000) continue;
      const length = track.length ?? record(track.recording).length;
      const seconds = typeof length === "number" && Number.isFinite(length) ? Math.round(length / 1000) : 0;
      listings.push({ disc, position, title, ...(seconds > 0 && seconds <= MAX_TRACK_SECONDS ? { durationSeconds: seconds } : {}) });
    }
  });
  return listings;
}

async function request(url: URL, options: CatalogOptions): Promise<unknown> {
  url.searchParams.set("fmt", "json");
  try {
    return await requestJson(url, options, { ...CATALOG_HEADERS, Accept: "application/json" });
  } catch (error) {
    if (error instanceof CatalogUnavailableError) throw new CatalogUnavailableError(UNAVAILABLE);
    throw error;
  }
}

/** Releases on MusicBrainz matching an album's title (and artist), for the reader to confirm. */
export async function findMusicBrainzReleases(title: string, artist?: string, options: CatalogOptions = {}): Promise<CatalogAlbumListing[]> {
  const album = title.normalize("NFC").trim();
  if (!album || album.length > 300) throw new Error("Enter the album's title to look it up");
  const url = new URL(`${API}/release/`);
  const by = artist?.normalize("NFC").trim().slice(0, 300);
  url.searchParams.set("query", `release:${phrase(album)}${by ? ` AND artist:${phrase(by)}` : ""}`);
  url.searchParams.set("limit", String(MAX_RELEASES));
  return musicBrainzReleaseListings(await request(url, options));
}

/** The songs one MusicBrainz release lists. */
export async function fetchMusicBrainzTracks(releaseId: string, options: CatalogOptions = {}): Promise<TrackListing[]> {
  if (!validMusicBrainzId(releaseId)) throw new Error("That album isn't one MusicBrainz lists");
  const url = new URL(`${API}/release/${releaseId}`);
  url.searchParams.set("inc", "recordings");
  return musicBrainzTrackListings(await request(url, options));
}
