import { parentPort } from "node:worker_threads";

export type WorkerAnswer = { readonly result: unknown } | { readonly error: string };

/** The worker's side of `runWorkerJob`: answer with what the job returns, or why it could not. */
export async function answerWorkerJob(run: () => unknown): Promise<void> {
  let answer: WorkerAnswer;
  try { answer = { result: await run() }; }
  catch (error) { answer = { error: error instanceof Error ? error.message : "" }; }
  parentPort!.postMessage(answer);
}
