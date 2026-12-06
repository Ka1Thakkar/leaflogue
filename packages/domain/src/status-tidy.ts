import type { ReadingStatus, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter } from "./works";

/** What a suggestion needs to know about a work. */
export interface TidyWork {
  readonly id: string;
  readonly title: string;
  readonly medium: WorkMedium;
  readonly status?: ReadingStatus;
  readonly archived: boolean;
}

/** What the work's writing says: how much, and the last day any of it is from (YYYY-MM-DD). */
export interface TidyActivity {
  readonly writing: number;
  readonly lastDay?: string;
}

export type TidyReason = "writing-while-unread" | "quiet-in-progress";

export interface StatusSuggestion {
  readonly id: string;
  readonly title: string;
  readonly medium: WorkMedium;
  readonly from: ReadingStatus;
  readonly to: ReadingStatus;
  readonly reason: TidyReason;
}

/** In progress, with nothing new for this long, reads as set aside. */
export const QUIET_DAYS = 182;

function daysBetween(day: string, now: Date): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const then = Date.UTC(year, month - 1, date);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - then) / 86_400_000);
}

/**
 * Statuses that the library's own writing contradicts, in each medium's own
 * terms. Imports often arrive all "unread", or stay "reading" for years.
 *
 * - Writing kept from an unread work: it was started. In progress where the
 *   medium has that (Reading, Playing, Watching a show), otherwise its finished
 *   status (a film's Watched).
 * - In progress with nothing new for six months: paused, where the medium has it.
 *
 * Archived works, and media without statuses (songs), are left alone.
 */
export function suggestStatusChanges(works: readonly TidyWork[], activity: ReadonlyMap<string, TidyActivity>, now = new Date()): StatusSuggestion[] {
  const suggestions: StatusSuggestion[] = [];
  for (const work of works) {
    if (work.archived || !work.status) continue;
    const offered = new Set(getWorkAdapter(work.medium).statuses.map(({ value }) => value));
    if (!offered.has(work.status)) continue;
    const seen = activity.get(work.id);
    const base = { id: work.id, title: work.title, medium: work.medium, from: work.status };
    if (work.status === "unread" && seen && seen.writing > 0) {
      const to = offered.has("reading") ? "reading" : offered.has("finished") ? "finished" : undefined;
      if (to) suggestions.push({ ...base, to, reason: "writing-while-unread" });
    } else if (work.status === "reading" && offered.has("paused") && seen?.lastDay && daysBetween(seen.lastDay, now) >= QUIET_DAYS) {
      suggestions.push({ ...base, to: "paused", reason: "quiet-in-progress" });
    }
  }
  return suggestions.sort((a, b) => a.reason.localeCompare(b.reason) || a.title.localeCompare(b.title));
}
