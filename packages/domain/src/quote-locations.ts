import type { QuoteLocation, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter } from "./works";

/** Strict, bounded locations; legacy source-location strings stay outside this model. */
export function normalizeQuoteLocation(medium: WorkMedium, input: unknown): QuoteLocation | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("Quote location is invalid");
  const value = input as Record<string, unknown>;
  const supported = getWorkAdapter(medium).locationKinds;
  if (value.version !== 1 || !supported.some((kind) => kind === value.kind)) throw new Error("Quote location is unsupported for this medium or version");
  const allowed = value.kind === "time" ? ["version", "kind", "at", "speaker"]
    : value.kind === "page" ? ["version", "kind", "page"] : ["version", "kind", "scene", "episode", "chapter", "character"];
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error("Quote location contains unsupported fields");
  const text = (key: string): string | undefined => {
    const raw = value[key];
    if (raw === undefined) return undefined;
    if (typeof raw !== "string" || raw.length > 1000) throw new Error("Quote location text is invalid");
    return raw.normalize("NFC").trim() || undefined;
  };
  if (value.kind === "time") {
    if (value.at !== undefined && (typeof value.at !== "number" || !Number.isFinite(value.at) || value.at < 0 || value.at > Number.MAX_SAFE_INTEGER)) throw new Error("Quote time location is invalid");
    const speaker = text("speaker");
    // Who said it is enough on its own; a mark with neither is no mark.
    if (value.at === undefined && !speaker) throw new Error("Quote time location is empty");
    return { version: 1, kind: "time", ...(value.at === undefined ? {} : { at: value.at === 0 ? 0 : value.at }), ...(speaker ? { speaker } : {}) };
  }
  if (value.kind === "page") {
    if (typeof value.page !== "number" || !Number.isSafeInteger(value.page) || value.page < 1) throw new Error("Quote page location is invalid");
    return { version: 1, kind: "page", page: value.page };
  }
  const [scene, episode, chapter, character] = [text("scene"), text("episode"), text("chapter"), text("character")];
  if (!scene && !episode && !chapter && !character) throw new Error("Quote scene location is empty");
  return { version: 1, kind: "scene", ...(scene ? { scene } : {}), ...(episode ? { episode } : {}), ...(chapter ? { chapter } : {}), ...(character ? { character } : {}) };
}

/** "1:02:15" past the hour, "2:15" before it, as players show it. */
export function formatTimestamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${Math.floor(whole / 60)}:${pad(rest)}`;
}

/** Where a quote comes from, in words: "1:02:15 · Hirayama", "Page 12", "S2E5 · The bathhouse · Chihiro". */
export function describeQuoteLocation(location: QuoteLocation): string {
  if (location.kind === "time") return [location.at === undefined ? undefined : formatTimestamp(location.at), location.speaker].filter(Boolean).join(" · ");
  if (location.kind === "page") return `Page ${location.page}`;
  return [location.episode, location.scene, location.chapter, location.character].filter(Boolean).join(" · ");
}
