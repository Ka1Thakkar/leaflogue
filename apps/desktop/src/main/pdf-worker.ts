import { workerData } from "node:worker_threads";
import { extractPdf } from "./pdf";
import { answerWorkerJob } from "./worker-answer";

const { bytes } = workerData as { bytes: Uint8Array };
void answerWorkerJob(() => extractPdf(bytes));
