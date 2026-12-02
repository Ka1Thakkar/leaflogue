/**
 * Why an AI request failed, decided once where the failure happens (an API's
 * status, a CLI's own output) and carried to the renderer as a marker on the
 * message, since Electron passes only the message across IPC.
 */
export type AiFailureCode = "signed-out" | "not-found" | "timeout" | "cancelled" | "rate-limit" | "failed";

const CODES: ReadonlySet<string> = new Set<AiFailureCode>(["signed-out", "not-found", "timeout", "cancelled", "rate-limit", "failed"]);
const MARKER = /\s*\[ai:([a-z-]+)\]\s*$/u;

export class AiFailure extends Error {
  readonly code: AiFailureCode;
  constructor(code: AiFailureCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AiFailure";
    this.code = code;
  }
}

/** The message to send across IPC: the reader's words, then the code. */
export function markAiFailure(error: unknown): Error {
  const code: AiFailureCode = error instanceof AiFailure ? error.code : "failed";
  const message = error instanceof Error && error.message ? error.message : "The AI request failed.";
  return new Error(`${message.replace(MARKER, "")} [ai:${code}]`, { cause: error });
}

/** A received message split back into its code and the words to show; "failed" when it carries none. */
export function readAiFailure(message: string): { readonly code: AiFailureCode; readonly detail: string } {
  const match = MARKER.exec(message);
  const code = match && CODES.has(match[1]!) ? match[1] as AiFailureCode : "failed";
  return { code, detail: message.replace(MARKER, "").trim() };
}
