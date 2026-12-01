import { useState } from "react";
import type { QuoteLocation, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter, normalizeQuoteLocation } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { parseDuration } from "./WorkForm";
import styles from "./knowledge.module.css";

/** The marks a quote form offers. Books keep their page-and-location text, so they get none here. */
type MarkKind = Exclude<QuoteLocation["kind"], "page">;
const KIND_LABELS: Record<MarkKind, string> = { time: "Time", scene: "Scene" };

export function markKinds(medium: WorkMedium): readonly MarkKind[] {
  if (medium === "book") return [];
  return getWorkAdapter(medium).locationKinds.filter((kind): kind is MarkKind => kind !== "page");
}

const sceneLabel = (medium: WorkMedium) => medium === "album" ? "Track" : medium === "game" ? "Scene or level" : "Scene";
const speakerLabel = (medium: WorkMedium) => medium === "recording" ? "Sung by" : "Said by";
/** An album's tracks have no characters to name. */
const hasCharacters = (medium: WorkMedium) => medium !== "album";

/** "1:02:15" past the hour, "2:15" before it, as players show it. */
export function formatTimestamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${Math.floor(whole / 60)}:${pad(rest)}`;
}

export function describeQuoteLocation(location: QuoteLocation): string {
  if (location.kind === "time") return [formatTimestamp(location.at), location.speaker].filter(Boolean).join(" · ");
  if (location.kind === "page") return `Page ${location.page}`;
  return [location.scene, location.chapter, location.character].filter(Boolean).join(" · ");
}

/**
 * Reads the fields `QuoteLocationFields` rendered. Blank fields mean no mark;
 * a half-filled mark is a mistake to show the person rather than drop.
 */
export function readQuoteLocation(form: FormData, medium: WorkMedium): { readonly location?: QuoteLocation; readonly error?: string } {
  const kind = form.get("markKind");
  const text = (name: string) => String(form.get(name) ?? "").trim();
  let draft: object | undefined;
  if (kind === "time") {
    // A moment reads like a song's length: m:ss, or h:mm:ss past the hour.
    const at = parseDuration(text("at"), "recording");
    if (Number.isNaN(at)) return { error: "Write the time like 2:15, or 1:02:15 past the first hour." };
    if (at === undefined) return text("speaker") ? { error: "Add when it is said, or clear who says it." } : {};
    draft = { version: 1, kind, at, ...(text("speaker") ? { speaker: text("speaker") } : {}) };
  } else if (kind === "scene") {
    const [scene, chapter, character] = [text("scene"), text("chapter"), text("character")];
    if (!scene) return character || chapter ? { error: `Add the ${sceneLabel(medium).toLowerCase()}, or clear the rest of the mark.` } : {};
    draft = { version: 1, kind, scene, ...(chapter ? { chapter } : {}), ...(character ? { character } : {}) };
  }
  if (!draft) return {};
  try {
    const location = normalizeQuoteLocation(medium, draft);
    return location ? { location } : {};
  } catch {
    return { error: "That mark is too long or not one this medium uses." };
  }
}

/** Where in the work a quote comes from: a moment, a scene, a track. Renders nothing for books. */
export function QuoteLocationFields({ medium, location }: { readonly medium: WorkMedium; readonly location?: QuoteLocation | undefined }) {
  const kinds = markKinds(medium);
  const saved = location && location.kind !== "page" && kinds.includes(location.kind) ? location : undefined;
  const [kind, setKind] = useState<MarkKind | undefined>(saved?.kind ?? kinds[0]);
  if (!kind) return null;
  return (
    <fieldset className={styles.quoteMark}>
      <legend className="ll-label">Where in the {getWorkAdapter(medium).label.toLowerCase()}</legend>
      <input type="hidden" name="markKind" value={kind} />
      {kinds.length > 1 && (
        <label className="ll-label">
          Mark by
          <Select className="ll-field" aria-label="Mark by" value={kind} onValueChange={(next) => setKind(next as MarkKind)}>
            {kinds.map((option) => <SelectItem key={option} value={option}>{KIND_LABELS[option]}</SelectItem>)}
          </Select>
        </label>
      )}
      {kind === "time" ? (
        <>
          <label className="ll-label">At<input name="at" className="ll-field" inputMode="numeric" placeholder="1:02:15" autoComplete="off" maxLength={12}
            defaultValue={saved?.kind === "time" ? formatTimestamp(saved.at) : undefined} /></label>
          <label className="ll-label">{speakerLabel(medium)}<input name="speaker" className="ll-field" autoComplete="off" maxLength={1000}
            defaultValue={saved?.kind === "time" ? saved.speaker : undefined} /></label>
        </>
      ) : (
        <>
          <label className="ll-label">{sceneLabel(medium)}<input name="scene" className="ll-field" autoComplete="off" maxLength={1000}
            defaultValue={saved?.kind === "scene" ? saved.scene : undefined} /></label>
          {hasCharacters(medium) && <label className="ll-label">Character<input name="character" className="ll-field" autoComplete="off" maxLength={1000}
            defaultValue={saved?.kind === "scene" ? saved.character : undefined} /></label>}
          {/* Kept, not edited here: a chapter an import or another device added. */}
          {saved?.kind === "scene" && saved.chapter && <input type="hidden" name="chapter" value={saved.chapter} />}
        </>
      )}
    </fieldset>
  );
}
