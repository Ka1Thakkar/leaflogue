import { useLibraryVersion } from "../library-changes";
import { useEffect, useRef, useState } from "react";
import type { LibraryStatistics, MediaStatistics, StatisticsPeriod, StatisticsScope } from "@leaflogue/contracts";
import { statisticsPolicy } from "@leaflogue/domain";
import { Dot, Select, SelectItem, SlideMarker, TitleRow } from "@leaflogue/ui";
import { href } from "../router";
import { Empty, InlineError } from "./shared";
import { Dashboard, DashboardControls, useDashboard } from "./dashboard/Dashboard";
import { hiddenNotice } from "./dashboard/hidden-notice";
import { mediumColor, tabLabel } from "./dashboard/media";
import { showToast, type ToastHandle } from "./toasts";
import styles from "./statistics.module.css";
import { ALL_MEDIA_TITLE, StatisticsSkeleton } from "./skeletons";
import { useCommands } from "../palette/commands";

const PERIODS: readonly { readonly value: StatisticsPeriod; readonly label: string }[] = [
  { value: "year", label: "This year" },
  { value: "all", label: "All time" },
];

/**
 * The tab actually shown. A library of one medium has no tabs and reads as
 * that medium's own page; a tab whose medium has since gone falls back to All
 * media.
 */
export function shownScope(chosen: StatisticsScope, media: MediaStatistics): StatisticsScope {
  if (media.media.length === 1) return media.media[0]!;
  return chosen === "all" || media.media.includes(chosen) ? chosen : "all";
}

/** Quotes and reflections a tab holds in the period, for its count. */
function writingIn(media: MediaStatistics, scope: StatisticsScope, period: StatisticsPeriod): number {
  const slice = media.scopes[scope]?.[period];
  return slice ? slice.quotes + slice.reflections : 0;
}

/** One row of medium tabs with their counts; choosing one scopes every widget below. */
function MediumTabs({ media, scope, period, onChoose }: {
  readonly media: MediaStatistics;
  readonly scope: StatisticsScope;
  readonly period: StatisticsPeriod;
  readonly onChoose: (scope: StatisticsScope) => void;
}) {
  return (
    <div className={`ui-tabs ${styles.tabs}`} role="tablist" aria-label="Medium">
      <SlideMarker />
      {(["all", ...media.media] as const).map((tab) => (
        <button key={tab} type="button" role="tab" className="ui-tab" aria-selected={scope === tab} onClick={() => onChoose(tab)}>
          {tab !== "all" && <Dot color={mediumColor(tab)} />}
          {tab === "all" ? "All media" : tabLabel(tab)}
          <span className={styles.count}>{writingIn(media, tab, period).toLocaleString()}</span>
        </button>
      ))}
    </div>
  );
}

export function StatisticsPage() {
  const version = useLibraryVersion();
  const [statistics, setStatistics] = useState<LibraryStatistics>();
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<StatisticsScope>("all");
  const [period, setPeriod] = useState<StatisticsPeriod>("year");
  const dashboard = useDashboard("statistics");
  const media = statistics?.media;
  const empty = media !== undefined && media.media.length === 0;
  useCommands(statistics && !empty && !dashboard.editing && dashboard.layout
    ? [{ id: "page.customise", title: "Customise this page", subtitle: "Arrange the statistics widgets", keywords: "dashboard widgets layout", icon: "layout", run: dashboard.start }]
    : []);
  useEffect(() => {
    let active = true;
    window.leaflogue.statistics.get().then(
      (result) => { if (active) setStatistics(result); },
      () => { if (active) setError("Leaflogue could not work out your statistics."); },
    );
    return () => { active = false; };
  }, [version]);

  // It speaks of this page and its button changes the tab, so it leaves with the page.
  const hiddenToast = useRef<ToastHandle>(undefined);
  useEffect(() => () => hiddenToast.current?.dismiss(), []);

  const scope = media ? shownScope(chosen, media) : "all";
  const title = scope === "all" ? ALL_MEDIA_TITLE : statisticsPolicy(scope).title;
  const controls = statistics && !empty ? (
    <span className={styles.controls}>
      <Select className="ll-field" aria-label="Period" value={period} onValueChange={(value) => setPeriod(value as StatisticsPeriod)}>
        {PERIODS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
      </Select>
      <DashboardControls state={dashboard} onSaved={(added) => {
        const notice = hiddenNotice(added, { statistics, custom: dashboard.custom, scope, period, onScope: setChosen });
        hiddenToast.current?.dismiss();
        hiddenToast.current = notice && showToast(notice);
      }} />
    </span>
  ) : undefined;
  // The same page while its code arrives, so the numbers land where their placeholders were.
  if (!statistics && !error) return <StatisticsSkeleton />;

  return (
    <div className={styles.page}>
      <TitleRow
        title={title}
        actions={controls}
      />
      <InlineError>{error}</InlineError>
      {empty && (
        <Empty title="Nothing to count yet">
          <p className="ll-muted">
            Add or import books, films, shows, music or games, keep a quote or two, and these numbers will fill in.{" "}
            <a className="ll-text-link" href={href.library()}>Go to your library</a>
          </p>
        </Empty>
      )}
      {statistics && media && !empty && (
        <>
          {media.media.length > 1 && <MediumTabs media={media} scope={scope} period={period} onChoose={setChosen} />}
          <Dashboard state={dashboard} statistics={statistics} scope={scope} period={period} />
        </>
      )}
    </div>
  );
}
