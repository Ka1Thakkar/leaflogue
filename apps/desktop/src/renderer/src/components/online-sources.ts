/**
 * Whether lyrics and subtitles found online are kept on this computer. Kept,
 * they open offline and a quote finds its line any time; not kept, they are
 * fetched each time the tab opens and never written to the library. Either
 * way they never sync. A per-device choice, like the library's layout.
 */
const KEY = "leaflogue.online-sources.keep";

export function keepOnlineSources(): boolean {
  try { return localStorage.getItem(KEY) !== "false"; } catch { return true; }
}

export function setKeepOnlineSources(keep: boolean): void {
  try { localStorage.setItem(KEY, String(keep)); } catch { /* session-only preference */ }
}
