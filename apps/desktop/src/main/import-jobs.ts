import type { ImportReceipt } from "@leaflogue/contracts";
import type { LocalLibrary } from "@leaflogue/storage";
import { inspectImportCopy, type ImportCopy, type InspectedImport } from "./import-inspection";
import { runWorkerJob } from "./worker-job";

/**
 * Reading and saving a large import takes seconds, which would hold up every
 * window. Those go to a worker, which opens the library for itself and saves in
 * the same single transaction. Small ones finish sooner than a worker starts.
 */

type ImportInput = Parameters<LocalLibrary["importDocument"]>[0];

export type ImportJob =
  | { readonly kind: "inspect"; readonly copy: ImportCopy }
  | { readonly kind: "inspect-folder"; readonly folder: string }
  | { readonly kind: "commit"; readonly libraryPath: string; readonly input: ImportInput };

const LARGE_FILE_BYTES = 256 * 1024;
const LARGE_IMPORT_RECORDS = 500;

const run = <Result>(job: ImportJob) => runWorkerJob<Result>("./import-worker.js", job, { failure: "The import stopped before finishing." });

export function inspectImport(copy: ImportCopy): Promise<InspectedImport> {
  return copy.size < LARGE_FILE_BYTES ? inspectImportCopy(copy) : run({ kind: "inspect", copy });
}

/** Always in the worker: how much a folder or a slow device holds is only known by reading it. */
export function inspectFolder(folder: string): Promise<InspectedImport> {
  return run({ kind: "inspect-folder", folder });
}

export async function saveImport(library: LocalLibrary, libraryPath: string, input: ImportInput): Promise<ImportReceipt> {
  const { books, annotations } = input.document;
  if (books.length + annotations.length < LARGE_IMPORT_RECORDS) return library.importDocument(input);
  return run({ kind: "commit", libraryPath, input });
}
