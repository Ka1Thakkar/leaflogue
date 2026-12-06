import { CREDITS, defineMedium, NO_CAPABILITIES, statuses, TRACKS, VERSION } from "./define";

export const album = defineMedium({
  medium: "album",
  label: "Album",
  plural: "Albums",
  creatorLabel: "Artist",
  // An album holds its songs, which can also stand on their own.
  childMedium: "recording",
  statuses: statuses({ unread: "Want to listen", reading: "Listening", finished: "Listened", paused: "On hold" }),
  rootFields: [],
  detailFields: [VERSION, CREDITS],
  creditRoles: ["Artist", "Producer", "Label", "Artwork"],
  voiceRoles: ["Artist"],
  locationKinds: ["scene"],
  // A quote is marked by its track; an album has no characters to name.
  quoteLabels: { scene: { name: "scene", label: "Track" }, speaker: "Character", characters: false, noun: "quote" },
  byline: { lead: "by", rows: [] },
  statistics: { medium: "music", label: "Music", title: "Your listening", unfinished: "Listening repeats, so nothing is counted as finished." },
  source: TRACKS,
  capabilities: { ...NO_CAPABILITIES },
});
