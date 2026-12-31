import type { ArticleSnapshot } from "./article-document";
import { runWorkerJob } from "./worker-job";

/** Keep DOM parsing off the UI/main process; cancellation terminates the worker. */
export function extractArticleOffThread(html: string, url: string, signal: AbortSignal): Promise<ArticleSnapshot> {
  return runWorkerJob("./article-worker.js", { html, url }, { signal, failure: "Article extraction failed.", resourceLimits: { maxOldGenerationSizeMb: 128 } });
}
