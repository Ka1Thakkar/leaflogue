import { workerData } from "node:worker_threads";
import { LocalLibrary } from "@leaflogue/storage";
import { inspectImportCopy, inspectImportFolder } from "./import-inspection";
import type { ImportJob } from "./import-jobs";
import { answerWorkerJob } from "./worker-answer";

const job = workerData as ImportJob;
void answerWorkerJob(() => {
  if (job.kind === "inspect") return inspectImportCopy(job.copy);
  if (job.kind === "inspect-folder") return inspectImportFolder(job.folder);
  using library = new LocalLibrary(job.libraryPath);
  return library.importDocument(job.input);
});
