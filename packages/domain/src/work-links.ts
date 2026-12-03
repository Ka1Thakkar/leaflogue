import { earlierCreatedWins, isUuid, type NewWorkLink, type Work, type WorkLinkKind, type WorkMedium } from "@leaflogue/contracts";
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

/** A live link as the slot rule sees it, from any store. */
export interface WorkLinkSlotCandidate {
  readonly id: string;
  readonly kind: WorkLinkKind;
  readonly fromWorkId: string;
  readonly toWorkId: string;
  readonly createdAt: number;
}

/**
 * The live links holding a slot `link` needs: the same works joined by the
 * same kind ("pair"), or, for an episode, a place in another show
 * ("episode"). Every holder points at `link.toWorkId`, so stores pass only the
 * live links into that work; `excludingId` is the link itself when it exists.
 */
export function workLinkSlotHolders<T extends WorkLinkSlotCandidate>(
  link: NewWorkLink, toMedium: WorkMedium, candidates: readonly T[], excludingId?: string,
): Array<{ readonly holder: T; readonly slot: "pair" | "episode" }> {
  return candidates.flatMap((holder): Array<{ holder: T; slot: "pair" | "episode" }> => {
    if (holder.id === excludingId || holder.toWorkId !== link.toWorkId) return [];
    if (holder.kind === link.kind && holder.fromWorkId === link.fromWorkId) return [{ holder, slot: "pair" }];
    return link.kind === "contains" && holder.kind === "contains" && toMedium === "episode" ? [{ holder, slot: "episode" }] : [];
  });
}

/**
 * Settle a replayed link against its slot's holders. Two devices may claim a
 * slot offline; the earliest link keeps it on every node, whichever arrives
 * first, and every other claimant is retired.
 */
export function settleWorkLinkSlot(
  claim: Pick<WorkLinkSlotCandidate, "id" | "createdAt">, holders: readonly Pick<WorkLinkSlotCandidate, "id" | "createdAt">[],
): { readonly keepsSlot: boolean; readonly retire: readonly string[] } {
  const keepsSlot = holders.every((holder) => earlierCreatedWins(claim, holder));
  return { keepsSlot, retire: keepsSlot ? holders.map(({ id }) => id) : [claim.id] };
}

/**
 * Where a contained work sits in its parent, in a few characters: "S1·E2"
 * for an episode, "Special 3" for one in season 0, "Track 4" or "2·4" (disc
 * and track) for a song. Undefined when the link names no place.
 */
export function containedPlace(link: { readonly season?: number; readonly number?: number; readonly disc?: number; readonly position?: number }): string | undefined {
  if (link.number !== undefined) {
    if (link.season === 0) return `Special ${link.number}`;
    return link.season !== undefined ? `S${link.season}·E${link.number}` : `E${link.number}`;
  }
  if (link.position !== undefined) return link.disc !== undefined && link.disc > 1 ? `${link.disc}·${link.position}` : `Track ${link.position}`;
  return undefined;
}
