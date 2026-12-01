import { expect, test, type Page } from "@playwright/test";

/**
 * Layout under awkward content: a very long pinned quote, a long title, long
 * names and many credits (the preview's `?edge` data). Text grows; the page
 * must not jump or spill sideways.
 */
const FILM = "#/works/5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41";
const BOOK = "#/library/bd809783-25e1-4d95-80a0-d03442a57d5c";

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(page.locator("h1").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const coverTop = (page: Page) => page.locator('[class*="heroCover"]').first().evaluate((cover) => Math.round(cover.getBoundingClientRect().top));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("keeps a work's header where it is in a smaller desktop window too", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Desktop widths only");
  for (const width of [1180, 1120]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, `/${FILM}`);
    const steady = await coverTop(page);
    await open(page, `/?edge=quote${FILM}`);
    expect(await coverTop(page), `at ${width}px`).toBe(steady);
  }
});

test("shows awkward content calmly: long quote folded and opened, long titles, many credits", async ({ page }) => {
  await open(page, `/?edge${FILM}`);
  await expect(page).toHaveScreenshot("edge-film.png", { fullPage: true });
  await page.getByRole("figure", { name: "Pinned quote" }).getByRole("button", { name: "Show all" }).click();
  await expect(page).toHaveScreenshot("edge-film-opened.png");
  await open(page, `/?edge${BOOK}`);
  await expect(page).toHaveScreenshot("edge-book.png");
  await open(page, "/?edge#/library");
  await expect(page.getByText("Latest quote").first()).toBeVisible();
  await expect(page).toHaveScreenshot("edge-library.png");
});

test("keeps a work's header where it is, however long its pinned quote", async ({ page }) => {
  await open(page, `/${FILM}`);
  const steady = await coverTop(page);
  await open(page, `/?edge=quote${FILM}`);
  const pull = page.getByRole("figure", { name: "Pinned quote" });
  await expect(pull.locator("blockquote")).toContainText("thousand times");
  expect(await coverTop(page)).toBe(steady);
  // Beside the cover, the card never outgrows it, folded or opened.
  const cover = await page.locator('[class*="heroCover"]').first().boundingBox();
  const folded = await pull.boundingBox();
  if (folded!.y < cover!.y + cover!.height) expect(folded!.height).toBeLessThanOrEqual(cover!.height + 24);
  await pull.getByRole("button", { name: "Show all" }).click();
  await expect(pull.getByRole("button", { name: "Show less" })).toBeVisible();
  expect((await pull.boundingBox())!.height).toBeLessThanOrEqual(folded!.height + 1);
  expect(await coverTop(page)).toBe(steady);
});

test("keeps long titles, names and credits inside the window", async ({ page }) => {
  for (const url of [`/?edge${FILM}`, `/?edge${BOOK}`, "/?edge#/library"]) {
    await open(page, url);
    expect(await overflow(page), `${url} spills sideways`).toBeLessThanOrEqual(0);
    // Every heading and byline stays within the window's width.
    const outside = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll("h1, [data-byline], figure, [aria-label='Counts']")]
        .filter((element) => element.getBoundingClientRect().right > width + 1)
        .map((element) => element.tagName);
    });
    expect(outside, `${url} has text past the edge`).toEqual([]);
  }
});
