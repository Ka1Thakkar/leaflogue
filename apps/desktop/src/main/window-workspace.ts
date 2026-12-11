import { readFileSync, renameSync, writeFileSync } from "node:fs";

export function internalWindowRoute(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048 || !/^#\/(library|works|highlights|threads|statistics|settings|import|sync)(\/[^?#\s]*)?(\?[^#\s]*)?$/u.test(value)) throw new Error("Choose an internal library destination");
  return value;
}
/** A reader pop-out opens book-shaped; every other window, at the app's usual size. */
export function defaultWindowSize(route: string): { width: number; height: number } {
  return /[?&]window=reader(&|$)/u.test(route) ? { width: 760, height: 900 } : { width: 1180, height: 780 };
}
export interface SavedWindow { route: string; width: number; height: number; x?: number; y?: number }
interface Workspace { restore: boolean; windows: SavedWindow[]; closed: SavedWindow[] }
const clean = (value: unknown): SavedWindow[] => Array.isArray(value) ? value.flatMap((entry: SavedWindow) => {
  try { return [{ route: internalWindowRoute(entry.route), ...(Number.isFinite(entry.x) && Number.isFinite(entry.y) ? { x: entry.x, y: entry.y } : {}), width: Math.max(390, Math.min(4000, Number(entry.width) || 1180)), height: Math.max(640, Math.min(3000, Number(entry.height) || 780)) }]; } catch { return []; }
}) : [];
export class WindowWorkspace {
  state: Workspace = { restore: false, windows: [], closed: [] };
  constructor(private readonly path: string) {
    try { const stored = JSON.parse(readFileSync(path, "utf8")) as Workspace; this.state = { restore: stored.restore === true, windows: clean(stored.windows), closed: clean(stored.closed) }; } catch { /* first launch or damaged settings */ }
  }
  save() {
    try { const temporary = `${this.path}.tmp`; writeFileSync(temporary, JSON.stringify(this.state), { mode: 0o600 }); renameSync(temporary, this.path); }
    catch { console.error("Window workspace could not be saved"); }
  }
  closed(window: SavedWindow) { this.state.closed = [window, ...this.state.closed].slice(0, 12); this.save(); }
  reopen() { const result = this.state.closed.shift(); this.save(); return result; }
}
