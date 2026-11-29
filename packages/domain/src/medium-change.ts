import type { QuoteLocation, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter } from "./works";

/**
 * What one of a work's quotes loses when the work moves from `from` to `to`:
 * a typed location the new medium has no kind for, and the legacy book anchor
 * once the work is no longer a book. The reviewed local change and every
 * replica applying a synced change use this one rule.
 */
export function quoteLocationClearance(
  from: WorkMedium, to: WorkMedium, location: QuoteLocation | undefined, hasLegacyAnchor: boolean,
): { readonly clearTyped: boolean; readonly clearLegacy: boolean } {
  return {
    clearTyped: location !== undefined && !getWorkAdapter(to).locationKinds.includes(location.kind),
    clearLegacy: hasLegacyAnchor && from === "book" && to !== "book",
  };
}

/** Whether a containment link touching `workId` still holds once that work's medium is `medium`; other kinds always hold. */
export function containsLinkSurvives(
  link: { readonly fromWorkId: string; readonly fromMedium: WorkMedium; readonly toMedium: WorkMedium },
  workId: string, medium: WorkMedium,
): boolean {
  return link.fromWorkId === workId
    ? getWorkAdapter(medium).childMedium === link.toMedium
    : getWorkAdapter(link.fromMedium).childMedium === medium;
}
