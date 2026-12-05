/**
 * Subtitles from OpenSubtitles, with the reader's own API key. Only the
 * film's or show's title, year, and an episode's season and number are sent
 * to search; downloading sends the chosen file's ID. OpenSubtitles limits
 * downloads a day per key, so nothing is downloaded until the reader chooses.
 */

import type { CatalogSubtitleListing } from "@leaflogue/contracts";
import { CatalogUnavailableError, record, requestJson, requestText, text, type CatalogOptions } from "./http";

const API = "https://api.opensubtitles.com/api/v1";
const MAX_RESULTS = 20;
const MAX_SUBTITLE_BYTES = 1_000_000;
const LANGUAGE = /^[a-z]{2}(-[a-z]{2})?$/u;
/** OpenSubtitles requires an app name and version on every request. */
const USER_AGENT = "Leaflogue v0.1";

export interface SubtitleQuery {
  /** The film's title, or the show's for an episode. */
  readonly title: string;
  readonly year?: number;
  readonly season?: number;
  readonly episode?: number;
  readonly language: string;
}

export function validSubtitleLanguage(value: unknown): value is string {
  return typeof value === "string" && LANGUAGE.test(value);
}

/** What a refusal from OpenSubtitles means to the reader. */
function refusal(error: unknown): Error {
  if (!(error instanceof CatalogUnavailableError)) return error instanceof Error ? error : new Error(String(error));
  if (error.status === 401 || error.status === 403) return new CatalogUnavailableError("OpenSubtitles didn't accept your API key. Check it in Settings.", error.status);
  if (error.status === 406 || error.status === 429) return new CatalogUnavailableError("You've reached today's OpenSubtitles download limit. Try again tomorrow.", error.status);
  return new CatalogUnavailableError("OpenSubtitles is unavailable right now. Try again shortly.", error.status);
}

const headers = (apiKey: string) => ({ "Api-Key": apiKey, "User-Agent": USER_AGENT, Accept: "application/json" });

/** OpenSubtitles' search as subtitles to choose from, most downloaded first. */
export function openSubtitleListings(payload: unknown): CatalogSubtitleListing[] {
  const data = record(payload).data;
  if (!Array.isArray(data)) throw new CatalogUnavailableError("OpenSubtitles is unavailable right now. Try again shortly.");
  return data.slice(0, MAX_RESULTS).flatMap((candidate): CatalogSubtitleListing[] => {
    const attributes = record(record(candidate).attributes);
    const file = Array.isArray(attributes.files) ? record(attributes.files[0]) : {};
    const fileId = file.file_id;
    if (typeof fileId !== "number" || !Number.isSafeInteger(fileId) || fileId <= 0) return [];
    const release = text(attributes.release, 300) ?? text(file.file_name, 300) ?? "Untitled release";
    const downloads = typeof attributes.download_count === "number" && Number.isSafeInteger(attributes.download_count) ? attributes.download_count : 0;
    return [{ fileId, release, language: text(attributes.language, 10) ?? "", downloads, hearingImpaired: attributes.hearing_impaired === true }];
  }).sort((a, b) => b.downloads - a.downloads);
}

export async function searchOpenSubtitles(apiKey: string, query: SubtitleQuery, options: CatalogOptions = {}): Promise<CatalogSubtitleListing[]> {
  if (!validSubtitleLanguage(query.language)) throw new Error("Choose a subtitle language in Settings");
  const title = query.title.normalize("NFC").trim();
  if (!title || title.length > 300) throw new Error("This work needs a title to look up subtitles");
  const url = new URL(`${API}/subtitles`);
  // OpenSubtitles asks for its parameters in alphabetical order, lowercased.
  const episode = query.season !== undefined && query.episode !== undefined;
  const params: [string, string][] = [
    ...(episode ? [["episode_number", String(query.episode)] as [string, string]] : []),
    ["languages", query.language],
    ["query", title.toLocaleLowerCase()],
    ...(episode ? [["season_number", String(query.season)] as [string, string]] : []),
    ["type", episode ? "episode" : "movie"],
    ...(query.year && !episode ? [["year", String(query.year)] as [string, string]] : []),
  ];
  for (const [key, value] of params) url.searchParams.set(key, value);
  try {
    return openSubtitleListings(await requestJson(url, options, headers(apiKey)));
  } catch (error) {
    throw refusal(error);
  }
}

/** One subtitle file's text, in whatever format OpenSubtitles stores it (usually SRT). */
export async function downloadOpenSubtitles(apiKey: string, fileId: number, options: CatalogOptions = {}): Promise<{ readonly text: string; readonly fileName: string }> {
  if (!Number.isSafeInteger(fileId) || fileId <= 0) throw new Error("Those subtitles can't be downloaded");
  try {
    const body = await requestText(new URL(`${API}/download`), options, {
      method: "POST", headers: { ...headers(apiKey), "Content-Type": "application/json" }, body: JSON.stringify({ file_id: fileId, sub_format: "srt" }),
    });
    let answer: Record<string, unknown>;
    try { answer = record(JSON.parse(body)); } catch { throw new CatalogUnavailableError(); }
    const link = text(answer.link, 2_000);
    const url = link ? new URL(link) : undefined;
    // The file comes only from OpenSubtitles' own hosts, over HTTPS.
    if (!url || url.protocol !== "https:" || !/(^|\.)opensubtitles\.(com|org)$/u.test(url.hostname)) throw new CatalogUnavailableError();
    const subtitles = await requestText(url, options, { headers: { "User-Agent": USER_AGENT } });
    if (new TextEncoder().encode(subtitles).byteLength > MAX_SUBTITLE_BYTES) throw new Error("Those subtitles are too long to keep");
    const fileName = text(answer.file_name, 200)?.replace(/[\\/]/gu, "_") ?? `opensubtitles-${fileId}.srt`;
    return { text: subtitles, fileName };
  } catch (error) {
    throw refusal(error);
  }
}
