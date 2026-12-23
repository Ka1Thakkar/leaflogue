import { isCustomWidgetSlot, type DashboardItemId, type LibraryStatistics, type StatisticsMedium, type StatisticsPeriod, type StatisticsScope } from "@leaflogue/contracts";
import type { ToastInput } from "../toasts";
import { showsOn, type CustomWidgets } from "./layout";
import { tabLabel } from "./media";
import { tabsShowing, WIDGETS } from "./widgets";

/** Custom widgets count books: their recipes group by author, series and publisher. */
export const CUSTOM_COUNTS: readonly StatisticsMedium[] = ["book"];

const tabName = (scope: StatisticsScope) => scope === "all" ? "All media" : tabLabel(scope);

/** "the All media, Films and Shows tabs", "the Games tab". */
function tabsNamed(tabs: readonly StatisticsScope[]): string {
  const names = tabs.map(tabName);
  return names.length === 1 ? `the ${names[0]} tab` : `the ${names.slice(0, -1).join(", ")} and ${names.at(-1)} tabs`;
}

/** The tabs a widget has something to show on, its own or the reader's. */
function tabsFor(widget: DashboardItemId, statistics: LibraryStatistics, period: StatisticsPeriod): readonly StatisticsScope[] {
  if (!isCustomWidgetSlot(widget)) return tabsShowing(widget, statistics, period);
  const { media } = statistics.media;
  return (media.length === 1 ? media : ["all" as const, ...media]).filter((scope) => showsOn(CUSTOM_COUNTS, scope, media));
}

/** Where a widget with nothing on this tab does show, in a sentence; undefined when nowhere in the library yet. */
export function showsWhere(widget: DashboardItemId, statistics: LibraryStatistics, period: StatisticsPeriod): string | undefined {
  const tabs = tabsFor(widget, statistics, period);
  if (tabs.length > 0) return `Shows on ${tabsNamed(tabs)}`;
  const other = period === "year" ? "all" : "year";
  return tabsFor(widget, statistics, other).length > 0 ? `Shows under ${other === "all" ? "All time" : "This year"}` : undefined;
}

/**
 * What to say once Done is pressed when a widget just added is not on the tab
 * in view, so it never seems to have been lost. Undefined when all of them show.
 */
export function hiddenNotice(added: readonly DashboardItemId[], { statistics, custom, scope, period, onScope }: {
  readonly statistics: LibraryStatistics;
  readonly custom: CustomWidgets;
  readonly scope: StatisticsScope;
  readonly period: StatisticsPeriod;
  readonly onScope: (scope: StatisticsScope) => void;
}): ToastInput | undefined {
  const hidden = added.filter((widget) => !tabsFor(widget, statistics, period).includes(scope));
  if (hidden.length === 0) return undefined;
  const titleOf = (widget: DashboardItemId) => isCustomWidgetSlot(widget) ? custom.get(widget)?.title ?? "Widget" : WIDGETS[widget].title;
  if (hidden.length > 1) {
    return { message: `${hidden.length} widgets you added have nothing to show here`, detail: hidden.map(titleOf).join(", "), duration: 8_000 };
  }
  const [widget] = hidden as [DashboardItemId];
  // A medium's own tab says more than All media, so that is where the button goes.
  const tabs = tabsFor(widget, statistics, period);
  const target = tabs.find((tab) => tab !== "all") ?? tabs[0];
  return {
    message: `“${titleOf(widget)}” is added, but has nothing to show here`,
    detail: showsWhere(widget, statistics, period) ?? "It appears once your library has something for it",
    duration: 8_000,
    ...(target ? { action: { label: `Go to ${tabName(target)}`, run: () => onScope(target) } } : {}),
  };
}
