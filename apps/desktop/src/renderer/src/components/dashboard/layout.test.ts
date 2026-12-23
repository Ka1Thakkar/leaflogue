import { describe, expect, it } from "vitest";
import { DASHBOARD_WIDGET_IDS } from "@leaflogue/contracts";
import { add, customWidgetsBySlot, DEFAULT_LAYOUTS, move, normalize, remove, rowSpans, sameLayout, showsOn, update } from "./layout";

describe("dashboard layout", () => {
  const layout = [{ widget: "quotes" }, { widget: "reflections" }, { widget: "activity", width: "half" }, { widget: "progress" }] as const;

  it("moves a widget within bounds", () => {
    expect(move(layout, "progress", 0).map(({ widget }) => widget)).toEqual(["progress", "quotes", "reflections", "activity"]);
    expect(move(layout, "quotes", 99).map(({ widget }) => widget)).toEqual(["reflections", "activity", "progress", "quotes"]);
    expect(move(layout, "quotes", 0)).toBe(layout);
  });

  it("resizes panels, never tiles, and keeps the default width implicit", () => {
    expect(update(layout, "activity", { width: "third", tall: true })[2]).toEqual({ widget: "activity", tall: true });
    expect(update(layout, "activity", { tall: false })[2]).toEqual({ widget: "activity", width: "half" });
    // A chart style is kept through other changes; columns, the default, is left out.
    const area = update(layout, "activity", { chart: "area" });
    expect(update(area, "activity", { tall: true })[2]).toEqual({ widget: "activity", width: "half", tall: true, chart: "area" });
    expect(update(area, "activity", { chart: "columns" })[2]).toEqual({ widget: "activity", width: "half" });
    expect(sameLayout(area, layout)).toBe(false);
    expect(update(layout, "reflections", { width: "full" })[1]).toEqual({ widget: "reflections" });
  });

  it("adds tiles after the other tiles and panels at the end", () => {
    expect(add(layout, "finished").map(({ widget }) => widget)).toEqual(["quotes", "reflections", "finished", "activity", "progress"]);
    expect(add(layout, "daily").at(-1)).toEqual({ widget: "daily" });
    expect(add(layout, "reflections")).toBe(layout);
    expect(remove(layout, "reflections").map(({ widget }) => widget)).toEqual(["quotes", "activity", "progress"]);
  });

  it("reads a layout saved before Statistics counted every medium under the widgets' new names", () => {
    expect(normalize([{ widget: "passages" as "quotes" }, { widget: "top-books" as "quotes", width: "half" }, { widget: "top-authors" as "quotes", tall: true }, { widget: "series" as "quotes" }, { widget: "books" as "quotes" }, { widget: "notes" as "quotes" }]))
      .toEqual([{ widget: "quotes" }, { widget: "top-works", width: "half" }, { widget: "voices", tall: true }, { widget: "progress" }, { widget: "works" }, { widget: "reflections" }]);
  });

  it("fills a row left short among its panels, but not tiles, the last row, or a page with a tall panel", () => {
    const slots = (...widths: Parameters<typeof rowSpans>[0][number]["width"][]) => widths.map((width) => ({ width, tall: false }));
    // Two thirds with the third hidden; then a full row.
    expect(rowSpans(slots("third", "third", "full"), "wide")).toEqual([6, 6, 12]);
    expect(rowSpans(slots("tile", "third", "third", "half"), "wide")).toEqual([2, 5, 5, 6]);
    // Three thirds take two to a row on a middling page.
    expect(rowSpans(slots("third", "third", "third", "full"), "middle")).toEqual([6, 6, 12, 12]);
    expect(rowSpans(slots("tile", "tile", "full"), "wide")).toEqual([2, 2, 12]);
    expect(rowSpans(slots("full", "third"), "wide")).toEqual([12, 4]);
    expect(rowSpans([{ width: "third", tall: true }, { width: "full", tall: false }], "wide")).toEqual([4, 12]);
    // While customising, each keeps the width chosen for it.
    expect(rowSpans(slots("third", "third", "full"), "wide", false)).toEqual([4, 4, 12]);
  });

  it("drops repeated and unknown widgets", () => {
    expect(normalize([{ widget: "reflections" }, { widget: "gone" as "reflections" }, { widget: "reflections" }])).toEqual([{ widget: "reflections" }]);
  });

  it("drops the old library's books slot that older settings files may still hold", () => {
    expect(normalize([{ widget: "shelf" }, { widget: "reflections" }])).toEqual([{ widget: "reflections" }]);
  });

  it("keeps custom widgets that exist and drops those that are gone", () => {
    const custom = customWidgetsBySlot([{ id: "tags", version: 1, title: "Tags", count: "passages", groupBy: "tag", show: "ranked" }]);
    expect(normalize([{ widget: "custom:tags" }, { widget: "custom:deleted" }, { widget: "reflections" }], custom)).toEqual([{ widget: "custom:tags" }, { widget: "reflections" }]);
    expect(normalize([{ widget: "custom:tags" }])).toEqual([]);
  });

  it("treats a custom number as a tile and anything else as a panel", () => {
    const custom = customWidgetsBySlot([
      { id: "count", version: 1, title: "Count", count: "notes", show: "number" },
      { id: "chart", version: 1, title: "Chart", count: "notes", groupBy: "month", show: "bars" },
    ]);
    expect(add(layout, "custom:count", custom).map(({ widget }) => widget)).toEqual(["quotes", "reflections", "custom:count", "activity", "progress"]);
    expect(add(layout, "custom:chart", custom).at(-1)).toEqual({ widget: "custom:chart" });
    expect(update([{ widget: "custom:count" }], "custom:count", { width: "full" }, custom)).toEqual([{ widget: "custom:count" }]);
    expect(update([{ widget: "custom:chart" }], "custom:chart", { width: "full" }, custom)).toEqual([{ widget: "custom:chart", width: "full" }]);
  });

  it("compares layouts by what they show", () => {
    expect(sameLayout([{ widget: "months", width: "third" }], [{ widget: "months" }])).toBe(true);
    expect(sameLayout([{ widget: "months", tall: true }], [{ widget: "months" }])).toBe(false);
    for (const defaults of Object.values(DEFAULT_LAYOUTS)) expect(normalize(defaults)).toEqual(defaults);
  });

  it("places every built-in widget at most once by default", () => {
    const placed = DEFAULT_LAYOUTS.statistics.map(({ widget }) => widget);
    expect(new Set(placed).size).toBe(placed.length);
    for (const widget of placed) expect(DASHBOARD_WIDGET_IDS).toContain(widget);
  });
});

describe("widgets on a medium tab", () => {
  it("shows widgets that count every medium on every tab", () => {
    expect(showsOn(undefined, "all", ["book", "film"])).toBe(true);
    expect(showsOn(undefined, "film", ["book", "film"])).toBe(true);
  });

  it("shows book-only widgets under Books and All media, wherever the library holds a book", () => {
    expect(showsOn(["book"], "book", ["book", "film"])).toBe(true);
    expect(showsOn(["book"], "film", ["book", "film"])).toBe(false);
    expect(showsOn(["book"], "all", ["book", "film"])).toBe(true);
    expect(showsOn(["book"], "all", ["book"])).toBe(true);
    expect(showsOn(["book"], "all", ["film"])).toBe(false);
  });
});
