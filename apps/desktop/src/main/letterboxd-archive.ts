import type { ImportPreview } from "@leaflogue/contracts";
import { LETTERBOXD_FILES, parseLetterboxdExport } from "@leaflogue/importers";
import { readZipEntries } from "./zip-archive";

const LIMITS = { maxFile: 64 * 1024 * 1024, maxExpanded: 128 * 1024 * 1024, maxEntry: 16 * 1024 * 1024, maxEntries: 10_000 } as const;

/**
 * A ZIP unpacked by hand may sit inside one folder (`letterboxd-name-2026-12-01/diary.csv`).
 * Paths are read relative to the export's own top level either way.
 */
function exportPath(name: string, prefix: string): string {
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** The folder the export's own top-level lists sit in; never its deleted or orphaned entries. */
function exportPrefix(names: readonly string[]): string {
  if (names.some((name) => (LETTERBOXD_FILES as readonly string[]).includes(name))) return "";
  const lists = names
    .map((name) => name.split("/"))
    .filter((parts) => parts.length === 2 && ["diary.csv", "watched.csv", "watchlist.csv", "reviews.csv", "ratings.csv"].includes(parts[1]!)
      && !["deleted", "orphaned", "likes"].includes(parts[0]!));
  return lists[0] ? `${lists[0][0]}/` : "";
}

/**
 * Read a Letterboxd data export ZIP. Only the film lists Leaflogue imports are
 * inflated; every other entry is named, so the review can say that lists and
 * comments stay behind, and deleted or orphaned entries are never read.
 */
export async function parseLetterboxdArchive(bytes: Buffer): Promise<ImportPreview> {
  const names: string[] = [];
  await readZipEntries(bytes, "Letterboxd export", LIMITS, (name) => { names.push(name); return false; });
  const prefix = exportPrefix(names);
  const wanted = (name: string) => (LETTERBOXD_FILES as readonly string[]).includes(exportPath(name, prefix));
  const entries = await readZipEntries(bytes, "Letterboxd export", LIMITS, wanted);
  const files = [...entries].map(([name, data]) => ({ name: exportPath(name, prefix), text: data.toString("utf8") }));
  return parseLetterboxdExport(files, names.map((name) => exportPath(name, prefix)).filter((name) => !wanted(name)));
}
