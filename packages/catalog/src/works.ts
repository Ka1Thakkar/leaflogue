/**
 * Film, show, album, song and game lookup on Wikidata: open data, no key.
 * One search narrowed to the medium's kinds of item, one read of the matches,
 * one read of the people they name. Only the typed title is sent. Every value
 * is checked and bounded, and images are addressed on Wikimedia's own upload
 * host over HTTPS.
 */

import type { CatalogWork, CatalogWorkMedium, CatalogWorkSearch } from "@leaflogue/contracts";
import { CATALOG_HEADERS, CatalogUnavailableError, normalizeCatalogQuery, record, requestJson, text, type CatalogOptions } from "./http";
import { md5Hex } from "./md5";

const API = "https://www.wikidata.org/w/api.php";
const MAX_RESULTS = 12;
const MAX_CAST = 6;
const MAX_CREATORS = 4;
const UNAVAILABLE = "Lookup is unavailable right now. Try again shortly.";

/** Each medium as Wikidata's kinds of item, and the property naming who made it. */
const KINDS: Readonly<Record<CatalogWorkMedium, { readonly classes: readonly string[]; readonly creator: string; readonly cast: boolean }>> = {
  film: { classes: ["Q11424", "Q24869", "Q506240", "Q202866", "Q29168811"], creator: "P57", cast: true },
  show: { classes: ["Q5398426", "Q63952888", "Q581714"], creator: "P170", cast: true },
  album: { classes: ["Q482994", "Q208569"], creator: "P175", cast: false },
  recording: { classes: ["Q7366", "Q134556"], creator: "P175", cast: false },
  game: { classes: ["Q7889"], creator: "P178", cast: false },
};
/** Duration units Wikidata uses, in seconds. */
const UNITS: Readonly<Record<string, number>> = {
  "http://www.wikidata.org/entity/Q11574": 1,
  "http://www.wikidata.org/entity/Q7727": 60,
  "http://www.wikidata.org/entity/Q25235": 3600,
};
const ITEM = /^Q[1-9]\d{0,11}$/u;
/** Wikidata's "TVmaze series ID": the show's ID on TVmaze, kept as text. */
const TVMAZE_SERIES = "P8600";

/** A Commons file's thumbnail on upload.wikimedia.org, or nothing for a name that isn't a plain file name. */
export function wikimediaImageUrl(file: string): string | undefined {
  const name = file.normalize("NFC").trim().replace(/ /gu, "_");
  if (!name || name.length > 240 || /[/\\#?%<>[\]{}|]/u.test(name) || name.startsWith(".") || !/\.(jpe?g|png|webp|gif)$/iu.test(name)) return undefined;
  const hash = md5Hex(name);
  const encoded = encodeURIComponent(name);
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${hash[0]}/${hash.slice(0, 2)}/${encoded}/500px-${encoded}`;
}

const claims = (entity: Record<string, unknown>, property: string): unknown[] => {
  const list = record(entity.claims)[property];
  return Array.isArray(list) ? list.slice(0, 50) : [];
};
const value = (claim: unknown): unknown => {
  const snak = record(record(claim).mainsnak);
  return snak.snaktype === "value" ? record(snak.datavalue).value : undefined;
};
const itemIds = (entity: Record<string, unknown>, property: string, limit: number): string[] =>
  claims(entity, property).map((claim) => text(record(value(claim)).id, 16)).filter((id): id is string => Boolean(id && ITEM.test(id))).slice(0, limit);
const label = (entity: Record<string, unknown>): string | undefined => text(record(record(entity.labels).en).value, 1_000);

function year(entity: Record<string, unknown>): number | undefined {
  for (const claim of claims(entity, "P577")) {
    const match = /^\+(\d{4})-\d{2}-\d{2}T/u.exec(text(record(value(claim)).time, 40) ?? "");
    const found = match ? Number(match[1]) : undefined;
    if (found && found >= 1800 && found <= 2100) return found;
  }
  return undefined;
}

/** A show's TVmaze ID, when Wikidata names one, as the number TVmaze's API takes. */
export function tvmazeIdOf(entity: Record<string, unknown>): number | undefined {
  for (const claim of claims(entity, TVMAZE_SERIES)) {
    const id = text(value(claim), 12);
    if (id && /^[1-9]\d{0,6}$/u.test(id)) return Number(id);
  }
  return undefined;
}

function duration(entity: Record<string, unknown>): number | undefined {
  for (const claim of claims(entity, "P2047")) {
    const quantity = record(value(claim));
    const amount = Number(text(quantity.amount, 32));
    const unit = UNITS[text(quantity.unit, 100) ?? ""];
    if (unit && Number.isFinite(amount) && amount > 0 && amount * unit <= 100 * 3600) return Math.round(amount * unit);
  }
  return undefined;
}

/** Many titles are stored once for every language ("mul"); fallback resolves them as English. */
async function entities(ids: readonly string[], props: string, options: CatalogOptions): Promise<Record<string, Record<string, unknown>>> {
  if (ids.length === 0) return {};
  const url = new URL(API);
  const params: readonly (readonly [string, string])[] = [["action", "wbgetentities"], ["format", "json"], ["languages", "en"], ["languagefallback", "1"], ["props", props], ["ids", ids.join("|")]];
  for (const [key, setting] of params) url.searchParams.set(key, setting);
  const found = record(record(await requestJson(url, options, CATALOG_HEADERS)).entities);
  return Object.fromEntries(Object.entries(found).map(([id, entity]) => [id, record(entity)]));
}

export async function searchWorkCatalog(medium: CatalogWorkMedium, query: string, options: CatalogOptions = {}): Promise<CatalogWorkSearch> {
  const kind = KINDS[medium];
  if (!kind) throw new Error("This medium can't be looked up");
  const normalized = normalizeCatalogQuery(query);
  try {
    const search = new URL(API);
    const params: readonly (readonly [string, string])[] = [["action", "query"], ["format", "json"], ["list", "search"], ["srlimit", String(MAX_RESULTS)], ["srnamespace", "0"],
      ["srsearch", `${normalized} haswbstatement:${kind.classes.map((id) => `P31=${id}`).join("|")}`]];
    for (const [key, setting] of params) search.searchParams.set(key, setting);
    const hits = record(record(await requestJson(search, options, CATALOG_HEADERS)).query).search;
    if (!Array.isArray(hits)) throw new CatalogUnavailableError(UNAVAILABLE);
    const ids = hits.slice(0, MAX_RESULTS).map((hit) => text(record(hit).title, 16)).filter((id): id is string => Boolean(id && ITEM.test(id)));
    const found = await entities(ids, "labels|claims", options);
    const people = await entities([...new Set(ids.flatMap((id) => found[id] ? [...itemIds(found[id]!, kind.creator, MAX_CREATORS), ...(kind.cast ? itemIds(found[id]!, "P161", MAX_CAST) : [])] : []))], "labels", options);
    const names = (list: readonly string[]) => list.map((id) => people[id] ? label(people[id]!) : undefined).filter((name): name is string => Boolean(name));
    const items = ids.flatMap((id): CatalogWork[] => {
      const entity = found[id];
      const title = entity ? label(entity) : undefined;
      if (!entity || !title) return [];
      const releaseYear = year(entity);
      const durationSeconds = duration(entity);
      const cast = kind.cast ? names(itemIds(entity, "P161", MAX_CAST)) : [];
      const image = text(value(claims(entity, "P18")[0]), 300);
      const coverUrl = image ? wikimediaImageUrl(image) : undefined;
      const tvmazeId = medium === "show" ? tvmazeIdOf(entity) : undefined;
      return [{
        provider: "wikidata", providerId: id, medium, title, authors: names(itemIds(entity, kind.creator, MAX_CREATORS)),
        ...(releaseYear ? { releaseYear } : {}), ...(durationSeconds ? { durationSeconds } : {}),
        ...(cast.length ? { cast } : {}), ...(coverUrl ? { coverUrl } : {}), ...(tvmazeId ? { tvmazeId } : {}),
      }];
    });
    return { items, source: "wikidata" };
  } catch (error) {
    if (error instanceof CatalogUnavailableError) throw new CatalogUnavailableError(UNAVAILABLE);
    throw error;
  }
}
