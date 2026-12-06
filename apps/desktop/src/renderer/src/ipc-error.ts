/** Electron wraps a main-process error as "Error invoking remote method 'channel': Error: …". */
const IPC_PREFIX = /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u;

/** The message the main process meant, without Electron's wrapper; `fallback` when there is none. */
export function ipcErrorMessage(error: unknown, fallback = ""): string {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return text.replace(IPC_PREFIX, "").trim() || fallback;
}
