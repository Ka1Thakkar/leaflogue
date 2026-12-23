import type { CSSProperties } from "react";
import type { MediumCount, StatisticsMedium, StatisticsScope, StatisticsWork, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter, statisticsMediumOf, statisticsPolicy } from "@leaflogue/domain";
import { Dot } from "@leaflogue/ui";
import { Cover } from "../shared";
import styles from "./dashboard.module.css";

/*
 * How Statistics shows a medium: its colour, words and cover. Words come from
 * the work adapters, so a new medium needs no change here.
 */

/** A medium's mark colour, derived from the theme; for bars, dots and meters, never text. */
export function mediumColor(medium: StatisticsMedium): string {
  return `var(--ui-medium-${medium})`;
}

/** Recolours the shared charts inside to one medium's colour. */
export function mediumChart(medium: StatisticsMedium): CSSProperties {
  return { "--ui-chart": mediumColor(medium) } as CSSProperties;
}

/** A tab's name: "Books", "Music". */
export function tabLabel(medium: StatisticsMedium): string {
  return statisticsPolicy(medium).label;
}

/** Any tab's name, "All media" included. */
export function tabName(scope: StatisticsScope): string {
  return scope === "all" ? "All media" : tabLabel(scope);
}

/** The tabs for the media a library has. One of a single medium has no tabs, only that medium's own page. */
export function statisticsTabs(media: readonly StatisticsMedium[]): readonly StatisticsScope[] {
  return media.length === 1 ? media : ["all", ...media];
}

/** The colour key for a chart's media, in tab order. */
export function legendFor(media: readonly StatisticsMedium[]): { label: string; color: string }[] {
  return media.map((medium) => ({ label: tabLabel(medium), color: mediumColor(medium) }));
}

/** "3 shows · 12 episodes": works counted in their own words. */
export function worksIn(counts: readonly MediumCount<WorkMedium>[]): string {
  return counts.map(({ medium, count }) => {
    const adapter = getWorkAdapter(medium);
    return `${count.toLocaleString()} ${(count === 1 ? adapter.label : adapter.plural).toLowerCase()}`;
  }).join(" · ");
}

/** "2 books finished", "1 film watched", in the medium's own unit. */
export function finishedIn(medium: StatisticsMedium, count: number): string {
  const finished = statisticsPolicy(medium).finished;
  return finished ? `${count.toLocaleString()} ${count === 1 ? finished.one : finished.other}` : "";
}

/** The page's charts take the tab's medium colour; All media keeps the theme's chart colour. */
export function scopeChart(scope: StatisticsScope): CSSProperties | undefined {
  return scope === "all" ? undefined : mediumChart(scope);
}

/** A work's cover, small and framed by its medium, as Threads shows it. */
export function WorkThumb({ work }: { readonly work: Pick<StatisticsWork, "title" | "creators" | "coverUrl" | "medium"> & Partial<Pick<StatisticsWork, "workId">> }) {
  return (
    <span className={styles.thumb} data-medium={work.medium} data-thumb="" aria-hidden="true">
      <Cover book={{ title: work.title, authors: work.creators, medium: work.medium, ...(work.workId ? { id: work.workId } : {}), ...(work.coverUrl ? { coverUrl: work.coverUrl } : {}) }} />
    </span>
  );
}

/** A dot in a work's medium colour, with the medium named for anyone who can't tell the colours apart. */
export function MediumMark({ medium }: { readonly medium: WorkMedium }) {
  return <Dot color={mediumColor(statisticsMediumOf(medium))} />;
}
