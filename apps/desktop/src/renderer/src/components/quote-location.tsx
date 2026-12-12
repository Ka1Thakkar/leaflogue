import { useEffect, useRef, useState } from "react";
import type { QuoteLocation, WorkMedium } from "@leaflogue/contracts";
import { formatTimestamp, getWorkAdapter, normalizeQuoteLocation } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { parseDuration } from "./WorkForm";
import styles from "./knowledge.module.css";

/** The marks a quote form offers. A book's page stays in its own text; a book quote may still name who says it. */
type MarkKind = Exclude<QuoteLocation["kind"], "page">;
const KIND_LABELS: Record<MarkKind, string> = { time: "Time", scene: "Scene" };

export function markKinds(medium: WorkMedium): readonly MarkKind[] {
  return getWorkAdapter(medium).locationKinds.filter((kind): kind is MarkKind => kind !== "page");
}

/** What a scene-style mark is called, who speaks and whether there are characters: each medium's adapter says. */
const sceneField = (medium: WorkMedium) => getWorkAdapter(medium).quoteLabels.scene;
const speakerLabel = (medium: WorkMedium) => getWorkAdapter(medium).quoteLabels.speaker;
const hasCharacters = (medium: WorkMedium) => getWorkAdapter(medium).quoteLabels.characters;
const timePlaceholder = "1:02:15";

/**
 * Reads the fields `QuoteLocationFields` rendered. Every field is optional:
 * people often remember who said something but not when or where, so any one
 * of them is a mark, and all of them blank is no mark at all.
 */
export function readQuoteLocation(form: FormData, medium: WorkMedium): { readonly location?: QuoteLocation; readonly error?: string } {
  const kind = form.get("markKind");
  const text = (name: string) => String(form.get(name) ?? "").trim();
  let draft: object | undefined;
  if (kind === "time") {
    // A moment reads like a song's length: m:ss, or h:mm:ss past the hour.
    const at = parseDuration(text("at"), "recording");
    if (Number.isNaN(at)) return { error: "Write the time like 2:15, or 1:02:15 past the first hour." };
    const speaker = text("speaker");
    if (at === undefined && !speaker) return {};
    draft = { version: 1, kind, ...(at === undefined ? {} : { at }), ...(speaker ? { speaker } : {}) };
  } else if (kind === "scene") {
    const parts: Record<string, string> = {};
    for (const name of ["scene", "episode", "chapter", "character"] as const) if (text(name)) parts[name] = text(name);
    if (Object.keys(parts).length === 0) return {};
    draft = { version: 1, kind, ...parts };
  }
  if (!draft) return {};
  try {
    const location = normalizeQuoteLocation(medium, draft);
    return location ? { location } : {};
  } catch {
    return { error: "That mark is too long or not one this medium uses." };
  }
}

/** A text field for one part of a mark, optional like every other. */
function MarkField({ name, label, value, placeholder }: { readonly name: string; readonly label: string; readonly value?: string | undefined; readonly placeholder?: string }) {
  return (
    <label className="ll-label">
      {label}
      <input name={name} className="ll-field" autoComplete="off" maxLength={1000} placeholder={placeholder ?? "Optional"} defaultValue={value}
        {...(name === "at" ? { inputMode: "numeric" as const, maxLength: 12 } : {})} />
    </label>
  );
}

/**
 * Where in the work a quote comes from: a moment, a scene, an episode, a
 * track, or simply who says it. A book's page is kept with its text, so a
 * book quote only names who says it; one already marked by page is left as it is.
 */
export function QuoteLocationFields({ medium, location, recovered }: { readonly medium: WorkMedium; readonly location?: QuoteLocation | undefined; readonly recovered?: Record<string, string> | undefined }) {
  const kinds = markKinds(medium);
  const saved = location && location.kind !== "page" && kinds.includes(location.kind) ? location : undefined;
  const [kind, setKind] = useState<MarkKind | undefined>(recovered?.markKind && kinds.includes(recovered.markKind as MarkKind) ? recovered.markKind as MarkKind : saved?.kind ?? kinds[0]);
  // Choosing another kind is an edit too: tell the form, so a draft keeps it, once the hidden field shows the new kind.
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const [kindChoices, setKindChoices] = useState(0);
  useEffect(() => { if (kindChoices > 0) fieldset.current?.dispatchEvent(new Event("input", { bubbles: true })); }, [kindChoices]);
  if (!kind || location?.kind === "page") return null;
  const scene = sceneField(medium);
  const savedScene = saved?.kind === "scene" ? saved : undefined;
  const savedTime = saved?.kind === "time" ? saved : undefined;
  return (
    <fieldset ref={fieldset} className={styles.quoteMark}>
      {/* A book's mark is one field, already labelled; a heading over it would only repeat it. */}
      <legend className={medium === "book" ? "sr-only" : "ll-label"}>{medium === "book" ? "Who says it" : `Where in the ${getWorkAdapter(medium).label.toLowerCase()}`}</legend>
      <input type="hidden" name="markKind" value={kind} />
      {kinds.length > 1 && (
        <label className="ll-label">
          Mark by
          <Select className="ll-field" aria-label="Mark by" value={kind} onValueChange={(next) => { setKind(next as MarkKind); setKindChoices((count) => count + 1); }}>
            {kinds.map((option) => <SelectItem key={option} value={option}>{KIND_LABELS[option]}</SelectItem>)}
          </Select>
        </label>
      )}
      {kind === "time" ? (
        <>
          <MarkField name="at" label="At" value={recovered?.at ?? (savedTime?.at === undefined ? undefined : formatTimestamp(savedTime.at))} placeholder={timePlaceholder} />
          <MarkField name="speaker" label={speakerLabel(medium)} value={recovered?.speaker ?? savedTime?.speaker} />
        </>
      ) : (
        <>
          {scene && <MarkField name={scene.name} label={scene.label} value={recovered?.[scene.name] ?? savedScene?.[scene.name]} placeholder={scene.name === "episode" ? "S2E5, or its title" : undefined} />}
          {hasCharacters(medium) && <MarkField name="character" label={speakerLabel(medium)} value={recovered?.character ?? savedScene?.character} />}
          {/* Kept, not edited here: parts of a mark this medium's form doesn't show, which an import, another device, or an earlier version added. */}
          {(["scene", "episode", "chapter"] as const).filter((part) => part !== scene?.name && savedScene?.[part]).map((part) => <input key={part} type="hidden" name={part} value={savedScene![part]} />)}
        </>
      )}
    </fieldset>
  );
}
