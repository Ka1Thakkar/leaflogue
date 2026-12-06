import { CREDITS, defineMedium, EPISODES, NO_CAPABILITIES, statuses, VERSION } from "./define";

const FORMAT = { key: "format", label: "Format", kind: "choice", options: [{ value: "anime", label: "Anime" }] } as const;

export const show = defineMedium({
  medium: "show",
  label: "Show",
  plural: "Shows",
  creatorLabel: "Studio or creator",
  // A show holds its episodes, which have their own pages and statuses.
  childMedium: "episode",
  statuses: statuses({ unread: "Want to watch", reading: "Watching", finished: "Watched", paused: "On hold" }),
  rootFields: [],
  detailFields: [FORMAT, VERSION, CREDITS],
  creditRoles: ["Created by", "Studio", "Director", "Cast", "Voice cast", "Music"],
  voiceRoles: ["Created by", "Director"],
  locationKinds: ["scene"],
  quoteLabels: { scene: { name: "episode", label: "Episode" }, speaker: "Character", characters: true, noun: "quote" },
  byline: { lead: "Created by", rows: [{ label: "Starring", roles: ["Cast", "Voice cast"], limit: 2 }] },
  statistics: { medium: "show", label: "Shows", title: "Your watching", finished: { one: "episode watched", other: "episodes watched" }, finishedUnit: "episode" },
  source: EPISODES,
  capabilities: { ...NO_CAPABILITIES },
});
