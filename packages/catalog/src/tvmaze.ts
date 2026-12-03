/**
 * A show's episodes from TVmaze: open data, no key. Only a show's TVmaze ID
 * or the typed title is sent. Every value is checked and bounded, and an
 * episode that has not aired yet is left for a later fetch, so a placeholder
 * title ("TBA") never becomes an episode in the library.
 */

import { MAX_EPISODES_PER_ADD, type CatalogShowListing, type EpisodeListing } from "@leaflogue/contracts";
import { CATALOG_HEADERS, CatalogUnavailableError, normalizeCatalogQuery, record, requestJson, text, type CatalogOptions } from "./http";

const API = "https://api.tvmaze.com";
const MAX_SHOWS = 10;
/** The longest running time an episode may claim, in minutes; anything longer is a data error. */
const MAX_RUNTIME_MINUTES = 600;
const UNAVAILABLE = "TVmaze is unavailable right now. Try again shortly.";
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** A TVmaze ID as sent in a path: a positive whole number, nothing else. */
export function validTvmazeId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 10_000_000;
}

const airdate = (value: unknown): string | undefined => {
  const day = text(value, 10);
  return day && DAY.test(day) ? day : undefined;
};

/**
 * TVmaze's episode list as listings, in its own (airing) order. Regular
 * episodes keep their season and number; significant specials are listed
 * under season 0 without a number, and minor specials are left out. An
 * episode without an air date, or airing after `today` (`YYYY-MM-DD`), is
 * left out until it has aired.
 */
export function tvmazeEpisodeListings(payload: unknown, today: string): EpisodeListing[] {
  if (!Array.isArray(payload)) throw new CatalogUnavailableError(UNAVAILABLE);
  const listings: EpisodeListing[] = [];
  for (const candidate of payload) {
    if (listings.length >= MAX_EPISODES_PER_ADD) break;
    const episode = record(candidate);
    const title = text(episode.name, 1_000);
    const aired = airdate(episode.airdate);
    if (!title || !aired || aired > today) continue;
    const special = episode.type === "significant_special" || (episode.type === undefined && episode.number === null);
    if (episode.type === "insignificant_special") continue;
    const season = special ? 0 : episode.season;
    const number = special ? undefined : episode.number;
    if (typeof season !== "number" || !Number.isSafeInteger(season) || season < 0) continue;
    if (number !== undefined && (typeof number !== "number" || !Number.isSafeInteger(number) || number < 0)) continue;
    const runtime = episode.runtime;
    const minutes = typeof runtime === "number" && Number.isSafeInteger(runtime) && runtime > 0 && runtime <= MAX_RUNTIME_MINUTES ? runtime : undefined;
    listings.push({ season, ...(number !== undefined ? { number } : {}), title, airdate: aired, ...(minutes ? { durationSeconds: minutes * 60 } : {}) });
  }
  return listings;
}

/** TVmaze's show search as shows to choose from, best match first. */
export function tvmazeShowListings(payload: unknown): CatalogShowListing[] {
  if (!Array.isArray(payload)) throw new CatalogUnavailableError(UNAVAILABLE);
  return payload.slice(0, MAX_SHOWS).flatMap((hit): CatalogShowListing[] => {
    const show = record(record(hit).show);
    const title = text(show.name, 1_000);
    if (!validTvmazeId(show.id) || !title) return [];
    const premiered = airdate(show.premiered);
    const network = text(record(show.network).name, 200) ?? text(record(show.webChannel).name, 200);
    return [{ tvmazeId: show.id, title, ...(premiered ? { premieredYear: Number(premiered.slice(0, 4)) } : {}), ...(network ? { network } : {}) }];
  });
}

/** Today in the reader's own calendar, so an episode airing tonight counts as aired today. */
function localToday(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function request(url: URL, options: CatalogOptions): Promise<unknown> {
  try {
    return await requestJson(url, options, CATALOG_HEADERS);
  } catch (error) {
    if (error instanceof CatalogUnavailableError) throw new CatalogUnavailableError(UNAVAILABLE);
    throw error;
  }
}

/** The aired episodes TVmaze lists for one show, specials included. */
export async function fetchTvmazeEpisodes(tvmazeId: number, options: CatalogOptions & { readonly now?: Date } = {}): Promise<EpisodeListing[]> {
  if (!validTvmazeId(tvmazeId)) throw new Error("That show isn't one TVmaze lists");
  const url = new URL(`${API}/shows/${tvmazeId}/episodes`);
  url.searchParams.set("specials", "1");
  return tvmazeEpisodeListings(await request(url, options), localToday(options.now ?? new Date()));
}

/**
 * Shows on TVmaze matching a title, for the reader to confirm: a title alone
 * can name several shows. A show premiering in `year` is listed first.
 */
export async function findTvmazeShows(query: string, year?: number, options: CatalogOptions = {}): Promise<CatalogShowListing[]> {
  const url = new URL(`${API}/search/shows`);
  url.searchParams.set("q", normalizeCatalogQuery(query));
  const shows = tvmazeShowListings(await request(url, options));
  return year === undefined ? shows : [...shows.filter((show) => show.premieredYear === year), ...shows.filter((show) => show.premieredYear !== year)];
}
