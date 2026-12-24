import type {} from "../e2e/env";
import { expect, test, type Locator, type Page } from "@playwright/test";

/** Controls that must not move or resize under the pointer as their contents change. */

const box = async (locator: Locator) => (await locator.boundingBox())!;

/** The sliding highlight sits exactly behind the chosen item. */
async function expectMarked(group: Locator, chosen: Locator) {
  await expect.poll(async () => {
    const [marker, item] = [await box(group.locator("> .ui-slide")), await box(chosen)];
    return Math.max(Math.abs(marker.x - item.x), Math.abs(marker.y - item.y), Math.abs(marker.width - item.width), Math.abs(marker.height - item.height));
  }).toBeLessThanOrEqual(1);
}

async function openModelPicker(page: Page) {
  await page.goto("/#/highlights");
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await page.getByRole("tab", { name: "Assistant", exact: true }).click();
  await page.getByRole("button", { name: /^Answer with: / }).click();
  return page.getByRole("group", { name: "Accounts", exact: true });
}

test("the model picker keeps one height across accounts and while searching", async ({ page }) => {
  const rail = await openModelPicker(page);
  const popover = page.locator(".ui-picker-popup");
  const accounts = await rail.getByRole("button").all();
  expect(accounts.length).toBeGreaterThan(1);
  const { height } = await box(popover);
  for (const account of accounts) {
    await account.click();
    await expectMarked(rail, account);
    expect((await box(popover)).height).toBe(height);
  }
  await page.getByRole("combobox", { name: "Search models" }).fill("mini");
  await expect(rail.locator("> .ui-slide")).toHaveCSS("opacity", "0");
  expect((await box(popover)).height).toBe(height);
});

test("the highlight slides between tabs, and jumps when motion is reduced", async ({ page }) => {
  await page.goto("/#/highlights");
  const tabs = page.getByRole("tablist", { name: "Medium", exact: true });
  const marker = tabs.locator("> .ui-slide");
  const films = tabs.getByRole("tab", { name: /^Films/ });
  await expectMarked(tabs, tabs.getByRole("tab", { name: /^All/ }));
  await films.click();
  await expect(marker).toHaveCSS("transition-property", "none");
  await expectMarked(tabs, films);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await tabs.getByRole("tab", { name: /^All/ }).click();
  await expect(marker).toHaveCSS("transition-duration", /0\.18s/);
  await expectMarked(tabs, tabs.getByRole("tab", { name: /^All/ }));
});

test("the highlight fits its tab once the fonts have loaded", async ({ page }) => {
  await page.goto("/#/library");
  const tabs = page.getByRole("tablist", { name: "Medium", exact: true });
  await expect(tabs).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expectMarked(tabs, tabs.getByRole("tab", { name: /^All/ }));
});

test("capture keeps its switch under the pointer", async ({ page }) => {
  await page.goto("/#/library");
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  const kinds = page.getByRole("dialog", { name: "Capture", exact: true }).getByRole("group", { name: "Kind", exact: true });
  const before = await box(kinds);
  const reflection = kinds.getByRole("button", { name: "Reflection", exact: true });
  await reflection.click();
  await expectMarked(kinds, reflection);
  expect(await box(kinds)).toEqual(before);
});

test("reader options keep their tabs and size from tab to tab", async ({ page }) => {
  await page.goto("/?reader=epub#/library");
  await page.evaluate(async () => { const book = (await window.leaflogue.library.listBooks())[0]!; location.hash = `#/library/${book.id}`; });
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await expect(page.frameLocator('iframe[title="EPUB pages"]').locator("p[data-paragraph='0']")).toBeVisible();
  await page.getByRole("region", { name: "Book pages", exact: true }).click({ button: "right" });
  const options = page.getByRole("dialog", { name: "Reader options", exact: true });
  const tabs = options.getByRole("tablist");
  const [size, row] = [await box(options), await box(tabs)];
  // The top of the page stays in view above the sheet, to judge each change by.
  const reading = await box(page.getByRole("region", { name: "Book pages", exact: true }));
  expect(size.y - reading.y).toBeGreaterThan(reading.height * 0.35);
  for (const name of ["Text", "Layout", "Appearance", "Presets", "Book"]) {
    await options.getByRole("tab", { name, exact: true }).click();
    await expectMarked(tabs, options.getByRole("tab", { name, exact: true }));
    expect(await box(options)).toEqual(size);
    expect(await box(tabs)).toEqual(row);
    expect(await options.getByRole("tabpanel").evaluate((panel) => panel.scrollTop)).toBe(0);
    await options.getByRole("tabpanel").evaluate((panel) => { panel.scrollTop = panel.scrollHeight; });
  }
});

test("the date filter keeps one height in every month", async ({ page }) => {
  await page.goto("/#/highlights");
  await page.getByRole("button", { name: /filter/i }).first().click();
  await page.getByRole("button", { name: "Filter date", exact: true }).click();
  const calendar = page.getByRole("dialog", { name: "Filter date", exact: true });
  const { height } = await box(calendar);
  // A year back covers four-, five- and six-week months.
  for (let month = 0; month < 12; month++) {
    await calendar.getByRole("button", { name: "Previous month", exact: true }).click();
    expect(Math.abs((await box(calendar)).height - height)).toBeLessThan(1);
  }
});
