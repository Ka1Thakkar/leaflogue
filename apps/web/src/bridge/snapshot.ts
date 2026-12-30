import type { LibraryExportDocument } from "@leaflogue/contracts";
import { hostedLibraryDocument, type HostedLibraryRows } from "@leaflogue/domain";
import { allPages, type LibraryClient } from "./client";

/**
 * The whole library read through `browse:exportPage`, for the duplicate
 * suggestions and statistics this page works out itself. Only a Convex library
 * is read this way: apps/server works both out beside its database
 * (`browse:overview`).
 */

const EXPORT_PAGE = 500;

interface ExportPage<Record> {
  readonly records: readonly Record[];
  readonly isDone: boolean;
  readonly continueCursor: string;
}

const TABLES = [
  "books", "highlights", "notes", "readingStatusEvents", "threads", "threadHighlights",
  "workLinks", "noteTags", "threadNotes", "librarySettings",
] as const satisfies readonly (keyof HostedLibraryRows)[];

export async function librarySnapshot(client: LibraryClient): Promise<LibraryExportDocument> {
  const read = async (table: typeof TABLES[number]) => [table, await allPages(async (cursor) => {
    const result = await client.query<ExportPage<unknown>>("browse:exportPage", { table, paginationOpts: { numItems: EXPORT_PAGE, cursor } });
    return { page: result.records, isDone: result.isDone, continueCursor: result.continueCursor };
  })] as const;
  return hostedLibraryDocument(Object.fromEntries(await Promise.all(TABLES.map(read))) as unknown as HostedLibraryRows);
}
