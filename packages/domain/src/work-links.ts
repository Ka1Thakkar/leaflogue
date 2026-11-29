import { isUuid, type NewWorkLink, type Work, type WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter } from "./works";

/** Editors may link only live works; an existing link survives archiving either one. */
export function normalizeWorkLink(input: NewWorkLink, from: Work, to: Work): NewWorkLink {
  if (from.id !== input.fromWorkId || to.id !== input.toWorkId) throw new Error("Work link is invalid");
  const link = normalizeWorkLinkBetween(input, from.medium, to.medium);
  if (from.archived || to.archived) throw new Error("Restore both works before linking them");
  return link;
}

/** Link direction and occurrence fields have one meaning for storage, sync and editors. */
export function normalizeWorkLinkBetween(input: NewWorkLink, fromMedium: WorkMedium, toMedium: WorkMedium): NewWorkLink {
  if (!["contains", "adaptation", "same-story", "sequel", "series"].includes(input.kind) ||
      !isUuid(input.fromWorkId) || !isUuid(input.toWorkId) || input.fromWorkId === input.toWorkId) {
    throw new Error("Work link is invalid");
  }
  if (input.kind === "contains" && getWorkAdapter(fromMedium).childMedium !== toMedium) {
    throw new Error("Containment links a show to an episode or an album to a recording");
  }
  const occurrence: { season?: number; number?: number; disc?: number; position?: number } = {};
  for (const key of ["season", "number", "disc", "position"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    const allowed = input.kind === "contains" && (fromMedium === "show" ? ["season", "number"] : ["disc", "position"]).includes(key);
    if (!allowed || !Number.isSafeInteger(value) || value < (key === "disc" || key === "position" ? 1 : 0)) {
      throw new Error("Work link position is invalid");
    }
    occurrence[key] = value;
  }
  const symmetric = input.kind === "same-story" || input.kind === "series";
  const [fromWorkId, toWorkId] = symmetric && input.fromWorkId > input.toWorkId
    ? [input.toWorkId, input.fromWorkId] : [input.fromWorkId, input.toWorkId];
  return { kind: input.kind, fromWorkId, toWorkId, ...occurrence };
}
