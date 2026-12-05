import { CREDITS, defineMedium, DURATION, LYRICS, statuses, VERSION } from "./define";

/** A song. The medium is called "recording" in data; people see "Song". */
export const recording = defineMedium({
  medium: "recording",
  label: "Song",
  plural: "Songs",
  creatorLabel: "Artist",
  // Songs are listened to again and again, so they have no status.
  statuses: statuses({}),
  rootFields: [],
  detailFields: [VERSION, DURATION, CREDITS],
  creditRoles: ["Artist", "Written by", "Composed by", "Lyrics by", "Produced by"],
  voiceRoles: ["Artist", "Written by", "Lyrics by"],
  locationKinds: ["time"],
  quoteLabels: { scene: { name: "scene", label: "Scene" }, speaker: "Sung by", characters: true, noun: "quote" },
  byline: { lead: "by", rows: [] },
  // Counted under Music with its album, so no tab of its own.
  source: LYRICS,
  capabilities: { reader: false, calibre: false, dialogue: false, lyrics: true },
});
