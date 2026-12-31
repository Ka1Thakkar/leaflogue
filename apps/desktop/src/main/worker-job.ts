import { Worker, type ResourceLimits } from "node:worker_threads";
import type { WorkerAnswer } from "./worker-answer";

export interface WorkerJobOptions {
  /** What the reader is told when the worker fails without saying why. */
  readonly failure: string;
  readonly signal?: AbortSignal;
  readonly resourceLimits?: ResourceLimits;
}

/**
 * Run one job in a worker, so its work never holds up the windows. Aborting
 * ends the worker. The file is found beside the main bundle, so only `app` may
 * import this: code the bundler shares between entries moves to another folder.
 */
export function runWorkerJob<Result>(file: `./${string}.js`, job: unknown, { failure, signal, resourceLimits }: WorkerJobOptions): Promise<Result> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(file, import.meta.url), { workerData: job, ...(resourceLimits ? { resourceLimits } : {}) });
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      void worker.terminate();
      finish();
    };
    const fail = (error: unknown) => settle(() => reject(error instanceof Error ? error : new Error(failure)));
    const abort = () => fail(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    worker.once("message", (answer: WorkerAnswer) => {
      if ("error" in answer) fail(new Error(answer.error || failure));
      else settle(() => resolve(answer.result as Result));
    });
    worker.once("error", fail);
    worker.once("exit", () => fail(undefined));
  });
}
