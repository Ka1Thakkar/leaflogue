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
    : value.kind === "page" ? ["version", "kind", "page"] : ["version", "kind", "scene", "chapter", "character"];
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error("Quote location contains unsupported fields");
  const text = (key: string, required = false): string | undefined => {
    const raw = value[key];
    if (raw === undefined && !required) return undefined;
    if (typeof raw !== "string" || raw.length > 1000) throw new Error("Quote location text is invalid");
    const normalized = raw.normalize("NFC").trim();
    if (required && !normalized) throw new Error("Quote location text is required");
    return normalized || undefined;
  };
  if (value.kind === "time") {
    if (typeof value.at !== "number" || !Number.isFinite(value.at) || value.at < 0 || value.at > Number.MAX_SAFE_INTEGER) throw new Error("Quote time location is invalid");
    const speaker = text("speaker");
    return { version: 1, kind: "time", at: value.at === 0 ? 0 : value.at, ...(speaker ? { speaker } : {}) };
  }
  if (value.kind === "page") {
    if (typeof value.page !== "number" || !Number.isSafeInteger(value.page) || value.page < 1) throw new Error("Quote page location is invalid");
    return { version: 1, kind: "page", page: value.page };
  }
  const scene = text("scene", true)!;
  const chapter = text("chapter");
  const character = text("character");
  return { version: 1, kind: "scene", scene, ...(chapter ? { chapter } : {}), ...(character ? { character } : {}) };
}
