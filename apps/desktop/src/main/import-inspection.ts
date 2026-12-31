import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ImportPreview, ImportProvider } from "@leaflogue/contracts";
import {
  extractKoboDatabase,
  extractPocketBookDatabase,
  isPocketBookDatabase,
  letterboxdFileName,
  looksLikeBooxExport,
  looksLikeLetterboxdCsv,
  looksLikeTolinoNotes,
  MAX_KOBO_FILE_BYTES,
  MAX_LIBRARY_EXPORT_BYTES,
  parseBooxExport,
  parseBooxExports,
  parseGoodreadsCsv,
  parseKindleClippings,
  parseKOReaderSidecars,
  parseLeaflogueJson,
  parseLetterboxdExport,
  parseTolinoNotes,
  type ReadonlyDatabase,
} from "@leaflogue/importers";
import { collectBooxExports, collectKOReaderSidecars } from "./reader-folders";

export interface ImportCopy {
  /** Leaflogue's private copy of the chosen file. */
  readonly path: string;
  readonly size: number;
  readonly originalPath: string;
}

export interface InspectedImport {
  readonly provider: ImportProvider;
  readonly preview: ImportPreview;
}

/**
 * A folder or device: every KOReader sidecar under it or, failing that, the
 * Boox exports directly inside it. Files are read in place without copying.
 */
export async function inspectImportFolder(folder: string): Promise<InspectedImport> {
  const sidecars = collectKOReaderSidecars(folder);
  if (sidecars.length > 0) return { provider: "koreader", preview: await parseKOReaderSidecars(sidecars) };
  return { provider: "boox", preview: await parseBooxExports(collectBooxExports(folder, looksLikeBooxExport)) };
}

/** Recognise a file and read everything in it, without touching the library. */
export async function inspectImportCopy({ path, size, originalPath }: ImportCopy): Promise<InspectedImport> {
  const extension = extname(path).toLocaleLowerCase("en");
  if (extension === ".csv") {
    if (size > 16 * 1024 * 1024) throw new Error("CSV exceeds 16 MiB");
    const source = readFileSync(path, "utf8");
    if (looksLikeLetterboxdCsv(source)) {
      return { provider: "letterboxd", preview: parseLetterboxdExport([{ name: letterboxdFileName(basename(originalPath), source), text: source }]) };
    }
    return { provider: "goodreads", preview: parseGoodreadsCsv(source) };
  }
  if (extension === ".zip") {
    const { parseLetterboxdArchive } = await import("./letterboxd-archive");
    return { provider: "letterboxd", preview: await parseLetterboxdArchive(readFileSync(path)) };
  }
  if (extension === ".txt") {
    if (size > 16 * 1024 * 1024) throw new Error("Text file exceeds 16 MiB");
    const source = readFileSync(path, "utf8");
    // Kindle's separator is a line of ten "=", Tolino's and Boox's are dashes.
    if (/^={10}\s*$/mu.test(source)) return { provider: "kindle", preview: await parseKindleClippings(source) };
    if (looksLikeBooxExport(source)) return { provider: "boox", preview: await parseBooxExport(source) };
    if (looksLikeTolinoNotes(source)) return { provider: "tolino", preview: await parseTolinoNotes(source) };
    return { provider: "kindle", preview: await parseKindleClippings(source) };
  }
  if (extension === ".json") {
    if (size > MAX_LIBRARY_EXPORT_BYTES) throw new Error("Leaflogue export exceeds 64 MiB");
    return { provider: "portable", preview: parseLeaflogueJson(readFileSync(path, "utf8")) };
  }
  if (extension === ".lua") {
    if (size > 8 * 1024 * 1024) throw new Error("KOReader sidecar exceeds 8 MiB");
    // The sidecar's own folder name ("Title.sdr") is the title when the file has none.
    const sidecarPath = join(basename(dirname(originalPath)), basename(originalPath));
    return { provider: "koreader", preview: await parseKOReaderSidecars([{ path: sidecarPath, source: readFileSync(path, "utf8") }]) };
  }
  if (size < 100 || size > MAX_KOBO_FILE_BYTES) throw new Error("Database size is invalid");
  // A copied write-ahead log holds the reader's latest changes. Opening the
  // private copy read-write lets SQLite fold it in; queries stay read-only.
  const hasLog = existsSync(`${path}-wal`);
  const database = new DatabaseSync(path, { readOnly: !hasLog });
  try {
    database.exec("PRAGMA query_only = ON");
    const readonlyDatabase = database as unknown as ReadonlyDatabase;
    if (isPocketBookDatabase(readonlyDatabase)) {
      return { provider: "pocketbook", preview: await extractPocketBookDatabase(readonlyDatabase) };
    }
    return { provider: "kobo", preview: extractKoboDatabase(readonlyDatabase) };
  } finally {
    database.close();
  }
}
