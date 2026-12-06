import type { QuoteLocation, WorkCredit, WorkMedium } from "@leaflogue/contracts";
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

/**
 * The details a work keeps when it becomes `to`: fields the new medium has,
 * and of its credits only those in roles the new medium uses. `cleared` names
 * what goes, for the review shown before the change.
 */
export function retainedWorkDetails(details: Readonly<Record<string, unknown>>, to: WorkMedium): { readonly details: Record<string, unknown>; readonly cleared: readonly string[] } {
  const target = getWorkAdapter(to);
  const keys = target.detailFields.map(({ key }) => key as string);
  const retained: Record<string, unknown> = {};
  const cleared: string[] = [];
  for (const [key, value] of Object.entries(details)) {
    if (!keys.includes(key)) {
      cleared.push(`details.${key}`);
    } else if (key === "credits" && Array.isArray(value)) {
      const credits = value as readonly WorkCredit[];
      const kept = credits.filter(({ role }) => target.creditRoles.includes(role));
      const dropped = new Map<string, number>();
      for (const { role } of credits) if (!target.creditRoles.includes(role)) dropped.set(role, (dropped.get(role) ?? 0) + 1);
      if (dropped.size > 0) cleared.push(`details.credits: ${[...dropped].map(([role, count]) => `${role} (${count})`).join(", ")}`);
      if (kept.length > 0) retained[key] = kept;
    } else {
      retained[key] = value;
    }
  }
  return { details: retained, cleared };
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
