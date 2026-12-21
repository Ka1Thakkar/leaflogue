import { describe, expect, it } from "vitest";
import { currentWidgetId, parseDashboardLayout } from "./dashboards";

describe("dashboard layouts", () => {
  it("keeps a panel's width and height, and drops them from tiles and the books", () => {
    expect(parseDashboardLayout([{ widget: "recent", width: "two-thirds", tall: true }, { widget: "passages", width: "full" }, { widget: "shelf", tall: true }]))
      .toEqual([{ widget: "recent", width: "two-thirds", tall: true }, { widget: "quotes" }, { widget: "shelf" }]);
  });

  it("keeps a chart style other than the default, and refuses one it does not know", () => {
    expect(parseDashboardLayout([{ widget: "months", chart: "area" }, { widget: "activity", chart: "columns" }]))
      .toEqual([{ widget: "months", chart: "area" }, { widget: "activity" }]);
    expect(() => parseDashboardLayout([{ widget: "months", chart: "pie" }])).toThrow("invalid chart");
  });

  it("reads layouts saved before Statistics counted every medium with the widgets' new names", () => {
    expect(parseDashboardLayout([
      { widget: "passages" }, { widget: "notes" }, { widget: "books" }, { widget: "top-books", width: "half" },
      { widget: "top-authors", tall: true }, { widget: "series" }, { widget: "months" },
    ], { customWidgets: false })).toEqual([
      { widget: "quotes" }, { widget: "reflections" }, { widget: "works" }, { widget: "top-works", width: "half" },
      { widget: "voices", tall: true }, { widget: "progress" }, { widget: "months" },
    ]);
    expect(currentWidgetId("top-books")).toBe("top-works");
    expect(currentWidgetId("toString")).toBe("toString");
    expect(() => parseDashboardLayout([{ widget: "passages" }, { widget: "quotes" }])).toThrow('repeats "quotes"');
  });

  it("accepts custom widgets unless they are turned off", () => {
    expect(parseDashboardLayout([{ widget: "custom:my-count" }])).toEqual([{ widget: "custom:my-count" }]);
    expect(() => parseDashboardLayout([{ widget: "custom:my-count" }], { customWidgets: false })).toThrow("not a known widget");
    expect(parseDashboardLayout([{ widget: "on-this-day" }, { widget: "pick-up" }], { customWidgets: false })).toEqual([{ widget: "on-this-day" }, { widget: "pick-up" }]);
  });
});
