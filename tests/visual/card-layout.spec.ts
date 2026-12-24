import type {} from "../e2e/env";
import { expect, test, type Page } from "@playwright/test";

/**
 * Cards measured rather than pictured: with a large library's long titles and
 * big counts (the preview's `?statistics=full` and `?edge`), at the widths a
 * window really takes, nothing leaves its card and a row leaves no hole.
 */

const TABS = ["All media", "Books", "Films", "Shows", "Music", "Games"];

/** Everything wrong with the panels on show, in words. */
async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const slots = [...document.querySelectorAll<HTMLElement>("main [data-width]")].filter((slot) => slot.querySelector(".ui-panel"));
    const board = slots[0]!.parentElement!.getBoundingClientRect();
    const rows = new Map<number, HTMLElement[]>();
    for (const slot of slots) {
      const box = slot.querySelector(".ui-panel")!.getBoundingClientRect();
      const name = slot.querySelector(".ui-label")?.textContent ?? "";
      rows.set(Math.round(box.top), [...(rows.get(Math.round(box.top)) ?? []), slot]);
      for (const child of slot.querySelectorAll<HTMLElement>("a, b, span, p, li, .ui-meter")) {
        if (child.closest(".ui-visually-hidden, .ui-heatmap, [class*=heatmap]")) continue;
        // Cut with an ellipsis by the box around it, so nothing shows outside.
        if (getComputedStyle(child.parentElement!).textOverflow === "ellipsis") continue;
        if (child.getBoundingClientRect().right > box.right + 1) { found.push(`${name}: "${child.textContent?.slice(0, 40)}" leaves the card`); break; }
      }
      // Figures end together, and meters share one length, so they can be compared.
      const same = (selector: string, side: "right" | "width", what: string) => {
        const values = [...slot.querySelectorAll(selector)].map((item) => item.getBoundingClientRect()[side]);
        if (values.length > 1 && Math.max(...values) - Math.min(...values) > 1) found.push(`${name}: ${what} differ`);
      };
      same(".ui-rank .ui-number", "right", "figures' ends");
      same(".ui-rank .ui-meter", "width", "meter lengths");
    }
    const tops = [...rows.keys()].sort((a, b) => a - b);
    for (const top of tops) {
      const row = rows.get(top)!;
      const boxes = row.map((slot) => slot.querySelector(".ui-panel")!.getBoundingClientRect());
      const bottoms = boxes.map(({ bottom }) => bottom);
      if (Math.max(...bottoms) - Math.min(...bottoms) > 1) found.push(`the row at ${top} ends unevenly`);
      const onlyTiles = row.every((slot) => slot.dataset.width === "tile");
      if (top !== tops.at(-1) && !onlyTiles && board.right - Math.max(...boxes.map(({ right }) => right)) > 1) found.push(`the row at ${top} leaves a hole`);
    }
    return found;
  });
}

for (const width of [1440, 1120, 900, 390]) {
  test(`every statistics panel fits its card and fills its row at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "wide", "Sets its own widths");
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/?statistics=full#/statistics");
    for (const name of TABS) {
      await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
      await expect(page.getByRole("tab", { name: new RegExp(`^${name}`) })).toHaveAttribute("aria-selected", "true");
      await page.evaluate(() => document.fonts.ready);
      expect(await faults(page), `${name} at ${width}px`).toEqual([]);
    }
  });
}

test("the tallest columns keep their true heights", async ({ page }) => {
  await page.goto("/?statistics=full#/statistics");
  const chart = page.getByRole("figure").filter({ hasText: "Quotes and reflections by month" }).first();
  await expect(chart).toBeVisible();
  const ratios = await chart.evaluate((figure) => {
    const columns = [...figure.querySelectorAll(".ui-bars-col")].flatMap((column) => {
      const value = Number(column.querySelector("b")?.textContent?.replace(/\D/gu, "") ?? 0);
      return value > 0 ? [column.querySelector("i")!.getBoundingClientRect().height / value] : [];
    });
    return Math.max(...columns) / Math.min(...columns);
  });
  expect(ratios).toBeLessThan(1.05);
});

test("a quote card keeps its place, date and tags readable beside a long title", async ({ page }) => {
  await page.goto("/?edge#/highlights");
  const strips = page.locator("main article > [data-meta]");
  await expect(strips.first()).toBeVisible();
  const crushed = await strips.evaluateAll((all) => all.flatMap((strip) =>
    [...strip.querySelectorAll<HTMLElement>(":scope > a, :scope > span:not([class]), :scope > time, :scope > ul")]
      .filter((part) => part.scrollWidth > part.clientWidth + 1 && part.getBoundingClientRect().width < 48)
      .map((part) => part.textContent)));
  expect(crushed).toEqual([]);
});
