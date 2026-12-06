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

test("sets the library's counts on the title's baseline", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "The counts sit beside the title on desktop widths");
  await open(page, "/#/library");
  const baselines = await page.evaluate(() => {
    // A zero-size inline block sits exactly on its line's baseline.
    const baseline = (element: Element | null) => {
      if (!element) return Number.NaN;
      const marker = document.createElement("span");
      marker.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      element.append(marker);
      const top = marker.getBoundingClientRect().top;
      marker.remove();
      return top;
    };
    return { title: baseline(document.querySelector("h1")), count: baseline(document.querySelector("[aria-label='Library counts'] dd")) };
  });
  expect(Math.abs(baselines.title - baselines.count)).toBeLessThanOrEqual(1);
});

test("shows awkward content calmly: a long quote at its start and scrolled to its end, long titles, many credits", async ({ page }) => {
  await open(page, `/?edge${FILM}`);
  await expect(page).toHaveScreenshot("edge-film.png", { fullPage: true });
  await page.getByRole("figure", { name: "Pinned quote" }).locator("blockquote").evaluate((quote) => { quote.scrollTop = quote.scrollHeight; quote.dispatchEvent(new Event("scroll")); });
  await expect(page).toHaveScreenshot("edge-film-scrolled.png");
  await open(page, `/?edge${BOOK}`);
  await expect(page).toHaveScreenshot("edge-book.png");
  await open(page, "/?edge#/library");
  await expect(page.getByText("Today's quote").first()).toBeVisible();
  await expect(page).toHaveScreenshot("edge-library.png");
});

test("keeps a work's header where it is, however long its pinned quote", async ({ page }) => {
  await open(page, `/${FILM}`);
  const steady = await coverTop(page);
  await open(page, `/?edge=quote${FILM}`);
  const pull = page.getByRole("figure", { name: "Pinned quote" });
  await expect(pull.locator("blockquote")).toContainText("thousand times");
  expect(await coverTop(page)).toBe(steady);
  // Beside the cover, the card never outgrows it; the rest of the quote scrolls inside, reachable by keyboard.
  const cover = await page.locator('[class*="heroCover"]').first().boundingBox();
  const card = await pull.boundingBox();
  if (card!.y < cover!.y + cover!.height) expect(card!.height).toBeLessThanOrEqual(cover!.height + 24);
  // The way to the quote in the list hides until the card is pointed at or tabbed into.
  const reveal = pull.getByRole("button", { name: "Show this quote in the list" });
  await page.mouse.move(0, 0);
  await expect(reveal).toHaveCSS("opacity", "0");
  await pull.hover();
  await expect(reveal).toHaveCSS("opacity", "1");
  const quote = pull.locator("blockquote");
  await expect(quote).toHaveAttribute("tabindex", "0");
  await quote.focus();
  await page.keyboard.press("End");
  await expect.poll(() => quote.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect((await pull.boundingBox())!.height).toBeLessThanOrEqual(card!.height + 1);
  expect(await coverTop(page)).toBe(steady);
});

test("keeps long titles, names and credits inside the window", async ({ page }) => {
  for (const url of [`/?edge${FILM}`, `/?edge${BOOK}`, "/?edge#/library"]) {
    await open(page, url);
    expect(await overflow(page), `${url} spills sideways`).toBeLessThanOrEqual(0);
    // Every heading and byline stays within the window's width.
    const outside = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll("h1, [data-byline], figure, [role='tablist']")]
        .filter((element) => element.getBoundingClientRect().right > width + 1)
        .map((element) => element.tagName);
    });
    expect(outside, `${url} has text past the edge`).toEqual([]);
  }
});

test("reflows the book page when the reader narrows the workspace", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Uses the desktop split reader");
  await open(page, `/?reader=epub&edge=quote${BOOK}`);
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Reading context" })).toBeVisible();

  const header = page.getByRole("region", { name: "About this book" });
  const actions = header.getByRole("button", { name: "Read", exact: true });
  const quote = header.getByRole("figure", { name: "Pinned quote" });
  const writing = page.getByRole("region", { name: "Book highlights" });
  const details = page.getByRole("complementary", { name: "Book details" });
  const box = async (locator: typeof header) => {
    const rect = await locator.boundingBox();
    if (!rect) throw new Error("Expected the book page element to be laid out");
    return rect;
  };

  const resize = page.getByRole("separator", { name: "Resize context panel" });
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await resize.press("End");
    const [action, pull, writingPanel, detailsPanel, pane] = await Promise.all([
      box(actions), box(quote), box(writing), box(details), box(page.locator("#content")),
    ]);
    expect(pull.y).toBeGreaterThanOrEqual(action.y + action.height);
    // One column: the details come first, so they never scroll away below a long list.
    expect(writingPanel.y).toBeGreaterThanOrEqual(detailsPanel.y + detailsPanel.height);
    expect(pull.x + pull.width).toBeLessThanOrEqual(pane.x + pane.width);
  }
});

test("one artwork wash spans both panes and survives expanding the reader", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "Uses the desktop split reader");
  await open(page, `/?reader=epub&edge=quote${BOOK}`);
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Reading context" });
  const workspace = page.locator("[data-artwork-workspace]");
  const stage = workspace.locator("[data-shared-art-stage]");
  await expect(stage).toHaveCount(1);
  await expect(page.locator("[data-art-stage]")).toHaveCount(0);
  const bounds = await workspace.boundingBox();
  const wash = await stage.boundingBox();
  expect(wash?.x).toBe(bounds?.x);
  expect(wash?.width).toBe(bounds?.width);
  await expect(panel).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.getByRole("button", { name: "Expand context panel", exact: true }).click();
  await expect(page.locator("#content")).toBeHidden();
  // Expanded, the panel takes the whole page column: the window minus the sidebar the wash also spans.
  const rail = await page.getByRole("navigation", { name: "Main navigation" }).boundingBox();
  expect((await panel.boundingBox())?.width).toBe((bounds?.width ?? 0) - (rail?.width ?? 0));
});

test("the compact context panel keeps the shared artwork without page content showing through", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "compact", "Uses the compact overlay reader");
  await open(page, `/?reader=epub${BOOK}`);
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Reading context" })).toBeVisible();
  await expect(page.locator("#content")).toHaveCSS("visibility", "hidden");
  await expect(page.locator("[data-shared-art-stage]")).toHaveCount(1);
  await page.getByRole("button", { name: "Close context panel", exact: true }).click();
  await expect(page.locator("#content")).toBeVisible();
});
