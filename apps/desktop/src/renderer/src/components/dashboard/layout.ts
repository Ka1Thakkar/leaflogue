import { customWidgetSlot, DASHBOARD_TILE_IDS, DASHBOARD_WIDGET_IDS, DASHBOARD_WIDTHS, isCustomWidgetSlot, type CustomWidget, type CustomWidgetSlot, type DashboardChart, type DashboardId, type DashboardItemId, type DashboardPlacement, type DashboardSlotId, type DashboardWidth, type StatisticsMedium, type StatisticsScope } from "@leaflogue/contracts";
import { currentWidgetId, scopeMedia } from "@leaflogue/domain";

/** A placement on a page: always a widget, never the old library's "shelf" slot. */
export type Placement = DashboardPlacement & { readonly widget: DashboardItemId };
export type Layout = readonly Placement[];

/**
 * The pages that arrange widgets. Settings files may still hold a "library"
 * layout from before the library opened on its shelf; it is read and kept, but
 * no page shows it.
 */
export type DashboardPage = Extract<DashboardId, "statistics">;

/** The reader's own widgets, by the slot a layout places them in. */
export type CustomWidgets = ReadonlyMap<CustomWidgetSlot, CustomWidget>;
const NO_CUSTOM_WIDGETS: CustomWidgets = new Map();

export function customWidgetsBySlot(widgets: readonly CustomWidget[]): CustomWidgets {
  return new Map(widgets.map((widget) => [customWidgetSlot(widget.id), widget]));
}

const TILES: ReadonlySet<DashboardSlotId> = new Set(DASHBOARD_TILE_IDS);
/** A tile is a small numbered card: the built-in ones, and custom widgets that show a number. */
export const isTile = (widget: DashboardSlotId, custom: CustomWidgets = NO_CUSTOM_WIDGETS): boolean =>
  isCustomWidgetSlot(widget) ? custom.get(widget)?.show === "number" : TILES.has(widget);

/** What each page shows until the reader rearranges it. */
export const DEFAULT_LAYOUTS: Readonly<Record<DashboardPage, Layout>> = {
  // The approved stat sheet: six figures, the year's activity, where it came from beside the most quoted,
  // then voices, progress and threads, finishes beside today's quote, and what the numbers rest on.
  statistics: [
    { widget: "quotes" }, { widget: "reflections" }, { widget: "works" }, { widget: "finished" },
    { widget: "active-days" }, { widget: "longest-run" },
    { widget: "activity", width: "full" },
    { widget: "months", width: "half" }, { widget: "top-works", width: "half" },
    { widget: "voices" }, { widget: "progress" }, { widget: "threads" },
    { widget: "finished-years", width: "half" }, { widget: "daily", width: "half" },
    { widget: "coverage", width: "full" },
  ],
};

export const WIDTH_LABELS: Readonly<Record<DashboardWidth, string>> = {
  third: "One third",
  half: "Half",
  "two-thirds": "Two thirds",
  full: "Full width",
};

export function widthOf(placement: DashboardPlacement): DashboardWidth {
  return placement.width ?? "third";
}

/** Columns out of twelve each slot takes: across a wide page, and across a middling one. */
const SPANS = {
  wide: { tile: 2, third: 4, half: 6, "two-thirds": 8, full: 12 },
  middle: { tile: 4, third: 6, half: 6, "two-thirds": 12, full: 12 },
} as const;

/**
 * The columns each slot takes once every row is filled. A row left short,
 * because a panel has nothing to show on this tab or two thirds became a
 * whole row, shares what is left among its panels rather than leaving a hole;
 * tiles keep their size, and so does the last row. A tall panel reaches into
 * the row below, so a page with one keeps its chosen widths; so does a page
 * being customised, which passes `fill` as false.
 */
export function rowSpans(slots: readonly { readonly width: DashboardWidth | "tile"; readonly tall: boolean }[], page: keyof typeof SPANS, fill = true): readonly number[] {
  const spans = slots.map(({ width }): number => SPANS[page][width]);
  if (!fill || slots.some(({ tall }) => tall)) return spans;
  let start = 0;
  let used = 0;
  for (let index = 0; index < slots.length; index += 1) {
    const span = spans[index]!;
    if (used + span > 12) {
      const panels = slots.slice(start, index).flatMap(({ width }, offset) => (width === "tile" ? [] : [start + offset]));
      const left = 12 - used;
      panels.forEach((panel, place) => { spans[panel]! += Math.floor((left + place) / panels.length); });
      start = index;
      used = 0;
    }
    used += span;
  }
  return spans;
}

/**
 * Keep only one entry per known widget, in order, so a stale layout never
 * breaks a page: a custom widget that was deleted simply goes, and so does the
 * old library's "shelf" slot.
 */
export function normalize(layout: readonly DashboardPlacement[], custom: CustomWidgets = NO_CUSTOM_WIDGETS): Layout {
  const seen = new Set<DashboardSlotId>();
  const known = new Set<string>([...DASHBOARD_WIDGET_IDS, ...custom.keys()]);
  // Layouts saved before Statistics counted every medium name some widgets by their old IDs.
  return layout.map((placement) => ({ ...placement, widget: currentWidgetId(placement.widget) as DashboardSlotId }))
    .filter((placement): placement is Placement => {
      if (!known.has(placement.widget) || seen.has(placement.widget)) return false;
      seen.add(placement.widget);
      return true;
    });
}

/**
 * Whether a widget shows on a Statistics tab: anywhere the tab holds a medium
 * it counts (`counts`; every medium when left out). Custom widgets, which
 * count books, so appear under Books and All media, but not under Films.
 */
export function showsOn(counts: readonly StatisticsMedium[] | undefined, scope: StatisticsScope, present: readonly StatisticsMedium[]): boolean {
  return !counts || scopeMedia(scope, present).some((medium) => counts.includes(medium));
}

/** Custom widgets count books: their recipes group by author, series and publisher. */
export const CUSTOM_COUNTS: readonly StatisticsMedium[] = ["book"];

/** A custom widget's title, which says so on a tab that holds other media too. */
export function booksTitle(title: string, scope: StatisticsScope, present: readonly StatisticsMedium[]): string {
  return scopeMedia(scope, present).every((medium) => medium === "book") ? title : `${title} · books`;
}

export function move(layout: Layout, widget: DashboardItemId, to: number): Layout {
  const from = layout.findIndex((entry) => entry.widget === widget);
  if (from < 0) return layout;
  const target = Math.max(0, Math.min(layout.length - 1, to));
  if (target === from) return layout;
  const next = [...layout];
  const [entry] = next.splice(from, 1);
  next.splice(target, 0, entry!);
  return next;
}

export function update(layout: Layout, widget: DashboardItemId, change: { readonly width?: DashboardWidth; readonly tall?: boolean; readonly chart?: DashboardChart }, custom: CustomWidgets = NO_CUSTOM_WIDGETS): Layout {
  return layout.map((entry) => {
    if (entry.widget !== widget || isTile(widget, custom)) return entry;
    const width = change.width ?? entry.width;
    const tall = change.tall ?? entry.tall;
    const chart = change.chart ?? entry.chart;
    return { widget, ...(width && width !== "third" ? { width } : {}), ...(tall ? { tall: true } : {}), ...(chart && chart !== "columns" ? { chart } : {}) };
  });
}

/** How a placement's chart draws: columns unless it chose otherwise. */
export function chartOf(placement: DashboardPlacement): DashboardChart {
  return placement.chart ?? "columns";
}

export function remove(layout: Layout, widget: DashboardItemId): Layout {
  return layout.filter((entry) => entry.widget !== widget);
}

/** Tiles join the end of the tiles already shown; panels go after the other widgets. */
export function add(layout: Layout, widget: DashboardItemId, custom: CustomWidgets = NO_CUSTOM_WIDGETS): Layout {
  if (layout.some((entry) => entry.widget === widget)) return layout;
  const next = [...layout];
  if (isTile(widget, custom)) {
    const lastTile = layout.reduce((last, entry, index) => (isTile(entry.widget, custom) ? index : last), -1);
    next.splice(lastTile + 1, 0, { widget });
    return next;
  }
  return [...next, { widget }];
}

export function sameLayout(a: Layout, b: Layout): boolean {
  return a.length === b.length && a.every((entry, index) => {
    const other = b[index]!;
    return entry.widget === other.widget && widthOf(entry) === widthOf(other) && !!entry.tall === !!other.tall && chartOf(entry) === chartOf(other);
  });
}

export const WIDTHS = DASHBOARD_WIDTHS;
