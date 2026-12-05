import { MAX_NOTE_BYTES } from "@leaflogue/contracts";
import type { ImportAnnotation, ImportBook, ImportPreview, ImportWarning } from "@leaflogue/contracts";
import { assertUniqueImportIds } from "@leaflogue/domain";
import { ExtractionBudget } from "./common";
import { readCsv } from "./csv";

/** One file from a Letterboxd data export, named by its path inside the ZIP, such as `diary.csv` or `likes/films.csv`. */
export interface LetterboxdFile {
  readonly name: string;
  readonly text: string;
}

/** The export files Leaflogue reads. Lists, comments and other likes are named in the review as not imported. */
export const LETTERBOXD_FILES = ["diary.csv", "reviews.csv", "ratings.csv", "watched.csv", "watchlist.csv", "likes/films.csv"] as const;
type LetterboxdFileName = typeof LETTERBOXD_FILES[number];

/** What the rest of an export holds, so the review can say what stays behind. */
const NOT_IMPORTED: readonly { readonly match: (name: string) => boolean; readonly label: string }[] = [
  { match: (name) => name.startsWith("likes/") && name !== "likes/films.csv", label: "likes of reviews and lists" },
  { match: (name) => name.startsWith("lists/"), label: "lists" },
  { match: (name) => name === "comments.csv", label: "comments" },
];

interface Film {
  readonly providerRecordId: string;
  readonly title: string;
  readonly year?: number;
  watched: boolean;
  watchlist: boolean;
  /** The latest day it was watched, from the diary or a review. */
  watchedOn?: string;
  rating?: number;
  ratedOn?: string;
  readonly reviews: { readonly providerRecordId: string; readonly text: string; readonly rating?: number }[];
}

/**
 * A Letterboxd data export (the ZIP's CSVs) as the shared import document.
 *
 * Owner rules: films with a review are imported; films logged or watched
 * without one are opt-in; the watchlist arrives as "Want to watch". Each
 * review becomes a reflection on its film, with the rating kept as a star
 * line at the top, because Leaflogue has no rating field. A film is one
 * record however often it was watched, so a rewatch adds a reflection, never
 * a second film. Likes, tags, lists and comments are named as not imported.
 *
 * Diary and review URIs point at one viewing, not the film, so a film is
 * identified by its title and year, which every file carries.
 */
export function parseLetterboxdExport(files: readonly LetterboxdFile[], otherNames: readonly string[] = []): ImportPreview {
  const films = new Map<string, Film>();
  const tagged = { count: 0 };
  let likes = 0;
  for (const file of files) {
    const name = file.name as LetterboxdFileName;
    if (!LETTERBOXD_FILES.includes(name)) continue;
    for (const row of rows(file)) {
      if (name === "likes/films.csv") { likes += 1; continue; }
      const film = filmFor(films, row);
      if (row.get("Tags")) tagged.count += 1;
      if (name === "watchlist.csv") { film.watchlist = true; continue; }
      film.watched = true;
      const rating = starRating(row.get("Rating"));
      const day = isoDay(row.get("Watched Date"));
      if (day && (!film.watchedOn || day > film.watchedOn)) film.watchedOn = day;
      if (name === "ratings.csv" || (name === "diary.csv" && rating !== undefined)) {
        const ratedOn = isoDay(row.get("Watched Date")) ?? isoDay(row.get("Date")) ?? "";
        if (rating !== undefined && (film.ratedOn === undefined || ratedOn >= film.ratedOn)) { film.rating = rating; film.ratedOn = ratedOn; }
      }
      if (name === "reviews.csv" && row.get("Review")) {
        const viewing = row.get("Letterboxd URI") || `${film.providerRecordId}:${row.get("Watched Date") || row.get("Date")}`;
        film.reviews.push({ providerRecordId: `letterboxd:review:${viewing}`, text: reviewMarkdown(row.get("Review")), ...(rating !== undefined ? { rating } : {}) });
      }
    }
  }
  if (!films.size) throw new Error("This Letterboxd export has no reviewed, watched or watchlist films");
  const budget = new ExtractionBudget("Letterboxd");
  const books: ImportBook[] = [];
  const annotations: ImportAnnotation[] = [];
  const tooLong: ImportWarning[] = [];
  for (const film of films.values()) {
    const reviewed = film.reviews.length > 0;
    const book: ImportBook = {
      providerRecordId: film.providerRecordId, title: film.title, authors: [],
      work: { medium: "film", ...(film.year !== undefined ? { releaseYear: film.year } : {}) },
      status: film.watched ? "finished" : "unread",
      ...(film.watched && film.watchedOn ? { completedOn: film.watchedOn } : {}),
      ...(film.watched && !reviewed ? { optIn: true } : {}),
    };
    budget.add(book);
    books.push(book);
    const reflections = reviewed
      ? new Map(film.reviews.map((review) => [review.providerRecordId, withStars(review.rating, review.text)] as const))
      // A rating alone is still the reader's verdict; it arrives with the opted-in film.
      : film.rating !== undefined ? new Map([[`letterboxd:rating:${film.providerRecordId}`, stars(film.rating)]]) : new Map<string, string>();
    for (const [providerRecordId, note] of reflections) {
      // One review too long to keep leaves only itself behind, named, not the whole export.
      if (new TextEncoder().encode(note).byteLength > MAX_NOTE_BYTES) {
        tooLong.push({ code: "skipped-records", providerRecordId, message: `Not imported: the review of ${film.title}, which is longer than a reflection can be (24 KiB).` });
        continue;
      }
      const annotation: ImportAnnotation = { providerRecordId, bookProviderRecordId: film.providerRecordId, note };
      budget.add(annotation);
      annotations.push(annotation);
    }
  }
  const document = { formatVersion: 1 as const, books, annotations };
  assertUniqueImportIds(document);
  return { document, warnings: [...tooLong, ...notImported(otherNames, likes, tagged.count)] };
}

/**
 * Which export file a CSV chosen on its own is. Its name decides when it is
 * one of the export's names; otherwise its columns do, and a plain film list
 * counts as watched unless its name says watchlist.
 */
export function letterboxdFileName(fileName: string, source: string): string {
  const base = fileName.toLocaleLowerCase("en").split(/[\\/]/u).at(-1) ?? "";
  if (base === "films.csv") return "likes/films.csv";
  if ((LETTERBOXD_FILES as readonly string[]).includes(base)) return base;
  const header = source.replace(/^\uFEFF/u, "").split(/\r?\n/u, 1)[0] ?? "";
  if (header.includes("Review")) return "reviews.csv";
  if (header.includes("Watched Date")) return "diary.csv";
  if (header.includes("Rating")) return "ratings.csv";
  return base.includes("watchlist") ? "watchlist.csv" : "watched.csv";
}

/** True when a CSV's header is a Letterboxd export's (every file carries a Letterboxd URI column). */
export function looksLikeLetterboxdCsv(source: string): boolean {
  const header = source.replace(/^\uFEFF/u, "").split(/\r?\n/u, 1)[0] ?? "";
  return header.split(",").map((cell) => cell.trim().replace(/^"|"$/gu, "")).includes("Letterboxd URI");
}

/** Header-keyed rows; a file without the Name column is not a Letterboxd film list. */
function rows(file: LetterboxdFile): { get(column: string): string }[] {
  const [head, ...body] = readCsv(file.text);
  if (!head) return [];
  const headers = head.map((name) => name.trim());
  if (!headers.includes("Name") || !headers.includes("Year")) throw new Error(`${file.name} is not a Letterboxd film list`);
  return body.map((row, index) => {
    if (row.length !== headers.length) throw new Error(`${file.name} row ${index + 2} has the wrong number of columns`);
    return { get: (column: string) => row[headers.indexOf(column)]?.trim() ?? "" };
  });
}

function filmFor(films: Map<string, Film>, row: { get(column: string): string }): Film {
  const title = row.get("Name");
  if (!title || title.length > 1_000) throw new Error("A Letterboxd film has no title");
  const year = /^\d{4}$/u.test(row.get("Year")) ? Number(row.get("Year")) : undefined;
  const key = `letterboxd:film:${year ?? "unknown"}:${title.normalize("NFC").toLocaleLowerCase("en").replace(/\s+/gu, " ")}`;
  const existing = films.get(key);
  if (existing) return existing;
  const film: Film = { providerRecordId: key, title, ...(year !== undefined ? { year } : {}), watched: false, watchlist: false, reviews: [] };
  films.set(key, film);
  return film;
}

/** Letterboxd rates in half stars from ½ to 5. */
function starRating(value: string): number | undefined {
  const rating = Number(value);
  return value && Number.isFinite(rating) && rating >= 0.5 && rating <= 5 && Number.isInteger(rating * 2) ? rating : undefined;
}

/** "★★★★½" for 4.5: the rating as a line a reader recognises, since Leaflogue has no rating field. */
export function stars(rating: number): string {
  return `${"★".repeat(Math.floor(rating))}${rating % 1 ? "½" : ""}`;
}

function withStars(rating: number | undefined, text: string): string {
  return rating === undefined ? text : `${stars(rating)}\n\n${text}`;
}

function isoDay(value: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : undefined;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

/**
 * Letterboxd keeps a review's light formatting as HTML. Reflections are
 * Markdown, so italics, bold, line breaks and paragraphs carry over and any
 * other tag is dropped, keeping its text.
 */
export function reviewMarkdown(html: string): string {
  return html
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/p>\s*<p>/giu, "\n\n")
    .replace(/<\/?(?:i|em)>/giu, "*")
    .replace(/<\/?(?:b|strong)>/giu, "**")
    .replace(/<[^>]*>/gu, "")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/gu, (_, name: string) => ENTITIES[name] ?? "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/** Everything the export holds that Leaflogue leaves behind, named so nothing disappears silently. */
function notImported(otherNames: readonly string[], likes: number, tagged: number): ImportWarning[] {
  const left = [
    ...(likes ? [`likes (${likes.toLocaleString("en")} ${likes === 1 ? "film" : "films"}; Leaflogue has no likes)`] : []),
    ...(tagged ? [`Letterboxd tags on ${tagged.toLocaleString("en")} ${tagged === 1 ? "entry" : "entries"}`] : []),
    ...NOT_IMPORTED.filter(({ match }) => otherNames.some(match)).map(({ label }) => label),
  ];
  return left.length ? [{ code: "skipped-records", message: `Not imported: ${left.join(", ")}.` }] : [];
}
