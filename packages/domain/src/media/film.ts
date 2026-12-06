import { CREDITS, defineMedium, DURATION, statuses, TRANSCRIPT, VERSION } from "./define";

export const film = defineMedium({
  medium: "film",
  label: "Film",
  plural: "Films",
  creatorLabel: "Director",
  statuses: statuses({ unread: "Want to watch", finished: "Watched" }),
  rootFields: [],
  detailFields: [VERSION, DURATION, CREDITS],
  creditRoles: ["Director", "Writer", "Cast", "Music", "Cinematography", "Producer"],
  voiceRoles: ["Director", "Writer"],
  locationKinds: ["time", "scene"],
  quoteLabels: { scene: { name: "scene", label: "Scene" }, speaker: "Character", characters: true, noun: "quote" },
  byline: { lead: "Directed by", rows: [{ label: "Written by", roles: ["Writer"] }, { label: "Starring", roles: ["Cast"], limit: 2 }] },
  statistics: { medium: "film", label: "Films", title: "Your watching", finished: { one: "film watched", other: "films watched" } },
  source: TRANSCRIPT,
  capabilities: { reader: false, calibre: false, dialogue: true, lyrics: false },
});
