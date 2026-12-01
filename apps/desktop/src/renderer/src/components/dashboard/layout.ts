import { customWidgetSlot, DASHBOARD_TILE_IDS, DASHBOARD_WIDGET_IDS, DASHBOARD_WIDTHS, isCustomWidgetSlot, type CustomWidget, type CustomWidgetSlot, type DashboardId, type DashboardItemId, type DashboardPlacement, type DashboardSlotId, type DashboardWidth } from "@leaflogue/contracts";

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
  // Statistics also holds what the library's front page used to: notes, series and today's highlight.
  statistics: [
    // Six tiles fill one row; Busiest day waits in Customise.
    { widget: "passages" }, { widget: "notes" }, { widget: "books" }, { widget: "finished" },
    { widget: "active-days" }, { widget: "longest-run" },
    { widget: "activity", width: "full" },
    { widget: "daily", width: "half" }, { widget: "series", width: "half" },
    { widget: "months" }, { widget: "weekdays" }, { widget: "coverage" },
    { widget: "top-authors", tall: true }, { widget: "top-books", tall: true },
    { widget: "lengths" }, { widget: "finished-years" },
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

/**
 * Keep only one entry per known widget, in order, so a stale layout never
 * breaks a page: a custom widget that was deleted simply goes, and so does the
 * old library's "shelf" slot.
 */
export function normalize(layout: readonly DashboardPlacement[], custom: CustomWidgets = NO_CUSTOM_WIDGETS): Layout {
  const seen = new Set<DashboardSlotId>();
  const known = new Set<string>([...DASHBOARD_WIDGET_IDS, ...custom.keys()]);
  return layout.filter((placement): placement is Placement => {
    if (!known.has(placement.widget) || seen.has(placement.widget)) return false;
    seen.add(placement.widget);
    return true;
  });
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

export function update(layout: Layout, widget: DashboardItemId, change: { readonly width?: DashboardWidth; readonly tall?: boolean }, custom: CustomWidgets = NO_CUSTOM_WIDGETS): Layout {
  return layout.map((entry) => {
    if (entry.widget !== widget || isTile(widget, custom)) return entry;
    const width = change.width ?? entry.width;
    const tall = change.tall ?? entry.tall;
    return { widget, ...(width && width !== "third" ? { width } : {}), ...(tall ? { tall: true } : {}) };
  });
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
    return entry.widget === other.widget && widthOf(entry) === widthOf(other) && !!entry.tall === !!other.tall;
  });
}

export const WIDTHS = DASHBOARD_WIDTHS;
