import { isUuid, type NewWorkLink, type Work } from "@leaflogue/contracts";
import { getWorkAdapter } from "./works";

/** Link direction and occurrence fields have one meaning for storage, sync and editors. */
export function normalizeWorkLink(input: NewWorkLink, from: Work, to: Work): NewWorkLink {
  if (!["contains", "adaptation", "same-story", "sequel", "series"].includes(input.kind) ||
      !isUuid(input.fromWorkId) || !isUuid(input.toWorkId) || input.fromWorkId === input.toWorkId ||
      from.id !== input.fromWorkId || to.id !== input.toWorkId) throw new Error("Work link is invalid");
  if (from.archived || to.archived) throw new Error("Restore both works before linking them");
  if (input.kind === "contains" && getWorkAdapter(from.medium).childMedium !== to.medium) {
    throw new Error("Containment links a show to an episode or an album to a recording");
  }
  const occurrence: { season?: number; number?: number; disc?: number; position?: number } = {};
  for (const key of ["season", "number", "disc", "position"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    const allowed = input.kind === "contains" && (from.medium === "show" ? ["season", "number"] : ["disc", "position"]).includes(key);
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
