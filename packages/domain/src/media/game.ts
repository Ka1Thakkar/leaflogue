import { CREDITS, defineMedium, NO_CAPABILITIES, PLATFORMS, REFERENCES, statuses, VERSION } from "./define";

export const game = defineMedium({
  medium: "game",
  label: "Game",
  plural: "Games",
  creatorLabel: "Studio",
  statuses: statuses({ unread: "Want to play", reading: "Playing", finished: "Finished", paused: "On hold" }),
  rootFields: [],
  detailFields: [VERSION, PLATFORMS, CREDITS],
  creditRoles: ["Developer", "Publisher", "Director", "Composer", "Voice cast"],
  voiceRoles: ["Developer", "Director"],
  locationKinds: ["scene"],
  quoteLabels: { scene: { name: "scene", label: "Scene or level" }, speaker: "Character", characters: true, noun: "quote" },
  byline: { lead: "by", rows: [] },
  statistics: { medium: "game", label: "Games", title: "Your playing", finished: { one: "game finished", other: "games finished" } },
  source: REFERENCES,
  capabilities: { ...NO_CAPABILITIES },
});
