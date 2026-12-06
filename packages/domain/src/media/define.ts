import type { ReadingStatus, WorkAdapter, WorkStatusOption } from "@leaflogue/contracts";

/**
 * The pieces every medium's definition is built from. Each medium lives in its
 * own file and implements `WorkAdapter` (in contracts); `defineMedium` freezes
 * it so no caller can change a medium's rules at run time.
 */

export function statuses(labels: Partial<Record<ReadingStatus, string>>): readonly WorkStatusOption[] {
  return Object.freeze(Object.entries(labels).map(([value, label]) => Object.freeze({ value: value as ReadingStatus, label })));
}

export function defineMedium<const T extends WorkAdapter>(value: T): T {
  for (const field of value.detailFields) { if (field.options) { for (const option of field.options) Object.freeze(option); Object.freeze(field.options); } Object.freeze(field); }
  Object.freeze(value.detailFields);
  Object.freeze(value.creditRoles);
  Object.freeze(value.voiceRoles);
  if (value.statistics) { if (value.statistics.finished) Object.freeze(value.statistics.finished); Object.freeze(value.statistics); }
  Object.freeze(value.locationKinds);
  Object.freeze(value.capabilities);
  Object.freeze(value.rootFields);
  if (value.quoteLabels.scene) Object.freeze(value.quoteLabels.scene);
  Object.freeze(value.quoteLabels);
  for (const row of value.byline.rows) { Object.freeze(row.roles); Object.freeze(row); }
  Object.freeze(value.byline.rows);
  Object.freeze(value.byline);
  Object.freeze(value.source.formats);
  Object.freeze(value.source);
  return Object.freeze(value);
}

/** Detail fields several media share. */
export const VERSION = { key: "version", label: "Version", kind: "text" } as const;
export const DURATION = { key: "durationSeconds", label: "Duration", kind: "duration" } as const;
export const PLATFORMS = { key: "platforms", label: "Platforms", kind: "platforms" } as const;
export const CREDITS = { key: "credits", label: "Credits", kind: "credits" } as const;

/** The side panel's first tab per medium: what a reader keeps beside each kind of work. */
export const READER = { view: "reader", label: "Reader", formats: [] } as const;
export const LYRICS = { view: "lyrics", label: "Lyrics", formats: ["lrc", "txt"] } as const;
export const TRANSCRIPT = { view: "transcript", label: "Transcript", formats: ["srt", "vtt", "txt"] } as const;
export const EPISODES = { view: "episodes", label: "Episodes", formats: [] } as const;
export const TRACKS = { view: "tracks", label: "Tracks", formats: [] } as const;
export const REFERENCES = { view: "references", label: "References", formats: [] } as const;

/** No reader, no Calibre, no dialogue or lyrics: what most media can do beside their page. */
export const NO_CAPABILITIES = { reader: false, calibre: false, dialogue: false, lyrics: false } as const;
