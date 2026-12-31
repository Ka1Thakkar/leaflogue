import { workerData } from "node:worker_threads";
import { extractArticle } from "./article-extract";
import { answerWorkerJob } from "./worker-answer";

const { html, url } = workerData as { html: string; url: string };
void answerWorkerJob(() => extractArticle(html, url));
