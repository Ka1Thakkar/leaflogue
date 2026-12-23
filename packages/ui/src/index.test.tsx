import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppHeader, AreaChart, Bars, NavRail, Ranked } from "./index";

describe("shared interface", () => {
  it("marks the current page in the breadcrumb and the rail", () => {
    const header = renderToStaticMarkup(
      <AppHeader crumbs={[{ label: "Library", href: "#/library" }, { label: "Piranesi" }]} titleBar />,
    );
    expect(header).toContain('data-title-bar=""');
    expect(header).toContain('<a href="#/library">Library</a>');
    expect(header).toContain('<span aria-current="page">Piranesi</span>');

    const rail = renderToStaticMarkup(
      <NavRail brand={{ label: "Leaflogue", href: "#/", icon: null }} inset="traffic-lights" items={[
        { href: "#/library", label: "Library", icon: null, current: true },
        { href: "#/settings", label: "Settings", icon: null, placement: "end", badge: 3 },
      ]} />,
    );
    expect(rail).toContain('aria-current="page"');
    expect(rail).toContain('data-inset="traffic-lights"');
    expect(rail).toContain('<a class="ui-rail-brand" href="#/" aria-label="Leaflogue home" title="Leaflogue"><span>Leaflogue</span></a>');
    expect(rail).toContain("ui-rail-end");
    expect(rail).toContain('aria-label="3 waiting"');
  });

  it("scales bars to the largest value and keeps the figures readable", () => {
    const chart = renderToStaticMarkup(<Bars title="Passages per day" bars={[{ label: "Mon", value: 2 }, { label: "Tue", value: 8, highlight: true }]} />);
    expect(chart).toContain("height:25%");
    expect(chart).toContain("height:100%");
    expect(chart).toContain("<caption>Passages per day</caption>");
    expect(chart).toContain("<th scope=\"row\">Tue</th><td>8</td>");

    const ranked = renderToStaticMarkup(<Ranked entries={[{ key: "a", label: "Dinniman", value: 1070 }, { key: "b", label: "Clarke", value: 292 }]} />);
    expect(ranked).toContain("1,070");
    expect(ranked).toMatch(/width:27\.\d+%/);
  });

  it("draws the average on columns and areas, names only the area's peak, and splits a meter into parts", () => {
    const bars = [{ label: "Jul", value: 2 }, { label: "Aug", value: 8 }, { label: "Sep", value: 5 }];
    // The average of 2, 8 and 5 is 5, five eighths of the way up.
    expect(renderToStaticMarkup(<Bars title="Quotes" bars={bars} average />)).toContain('class="ui-bars-average" style="bottom:62.5%"');
    expect(renderToStaticMarkup(<Bars title="Quotes" bars={bars} />)).not.toContain("average");

    const area = renderToStaticMarkup(<AreaChart title="Quotes by month" bars={bars} average />);
    expect(area).toContain('class="ui-bars-average" style="bottom:62.5%"');
    expect(area.match(/<b /gu)).toHaveLength(1);
    expect(area).toContain(">8</b>");
    expect(area).toContain("<th scope=\"row\">Aug</th><td>8</td>");

    const split = renderToStaticMarkup(<Ranked entries={[{ key: "a", label: "Piranesi", value: 10, parts: [{ value: 8, color: "red" }, { value: 2, color: "gold" }] }]} />);
    expect(split).toContain("width:80%;background:red");
    expect(split).toContain("width:20%;background:gold");
  });
});
