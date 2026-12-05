import { WORK_ROOT_FIELDS } from "@leaflogue/contracts";
import { defineMedium, READER, statuses } from "./define";

export const book = defineMedium({
  medium: "book",
  label: "Book",
  plural: "Books",
  creatorLabel: "Author",
  statuses: statuses({ unread: "Want to read", reading: "Reading", finished: "Read", paused: "Paused" }),
  // Publisher, series and ISBN sit on the work itself, as they always have for books.
  rootFields: WORK_ROOT_FIELDS,
  detailFields: [],
  creditRoles: [],
  voiceRoles: [],
  locationKinds: ["page", "scene"],
  quoteLabels: { speaker: "Said by", characters: true, noun: "passage" },
  byline: { lead: "by", rows: [] },
  statistics: { medium: "book", label: "Books", title: "Your reading", finished: { one: "book finished", other: "books finished" } },
  source: READER,
  capabilities: { reader: true, calibre: true, dialogue: false, lyrics: false },
});
