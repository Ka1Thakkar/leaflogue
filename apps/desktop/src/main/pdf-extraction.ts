import type { ReaderDocument } from "@leaflogue/contracts";
import { runWorkerJob } from "./worker-job";

/** Read a PDF's pages and text in a worker, so a long one never holds up the windows. */
export function extractPdfOffThread(bytes: Buffer): Promise<ReaderDocument> {
  return runWorkerJob("./pdf-worker.js", { bytes }, { failure: "The PDF could not be read." });
}
