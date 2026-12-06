import { CREDITS, defineMedium, DURATION, statuses, TRANSCRIPT, VERSION } from "./define";

export const episode = defineMedium({
  medium: "episode",
  label: "Episode",
  plural: "Episodes",
  creatorLabel: "Director",
  // Two states, like a film: an episode is short enough to be watched or not.
  statuses: statuses({ unread: "Not watched", finished: "Watched" }),
  rootFields: [],
  detailFields: [VERSION, DURATION, CREDITS],
  creditRoles: ["Director", "Writer", "Guest cast"],
  voiceRoles: ["Director", "Writer"],
  locationKinds: ["time", "scene"],
  quoteLabels: { scene: { name: "scene", label: "Scene" }, speaker: "Character", characters: true, noun: "quote" },
  byline: { lead: "Directed by", rows: [{ label: "Written by", roles: ["Writer"] }, { label: "Starring", roles: ["Guest cast"], limit: 2 }] },
  // Counted under its show's Statistics tab, so no tab of its own.
  source: TRANSCRIPT,
  capabilities: { reader: false, calibre: false, dialogue: true, lyrics: false },
});
