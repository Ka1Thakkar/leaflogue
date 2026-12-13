import { expect, test } from "@playwright/test";

for (const mode of ["light", "dark"] as const) {
  test(`marketing and guides share the UI in ${mode}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: mode });
    for (const path of ["/", "/start/install/", "/customise/widget-gallery/", "/web/convex/", "/blog/"]) {
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
      const header = page.locator("header").first();
      if (path !== "/") expect(await header.evaluate(element => element.getBoundingClientRect().height)).toBe(info.project.name === "desktop" ? 64 : 56);
      expect(await page.locator("h1").evaluate(element => getComputedStyle(element).fontFamily)).toContain("Gloock");
      if (path === "/") {
        expect(await page.locator("main img:visible").count()).toBeGreaterThan(4);
        for (const image of await page.locator("main img:visible").all()) {
          await image.scrollIntoViewIfNeeded();
          await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
          expect(await image.getAttribute("alt")).toBeTruthy();

        }
      }
      await page.screenshot({ path: `/tmp/leaflogue-docs-${info.project.name}-${mode}-${path.replaceAll("/", "_") || "home"}.png`, fullPage: false, animations: "disabled" });
    }
  });
}

for (const mode of ["light", "dark"] as const) {
  test(`guides read clearly in ${mode}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: mode });
    await page.goto("/library/search/");
    await page.evaluate(() => document.fonts.ready);
    // The header stays solid so the page doesn't show through it while scrolling.
    const headerAlpha = await page.locator("header.header").evaluate(element => getComputedStyle(element).backgroundColor);
    expect(headerAlpha, "header background").not.toMatch(/^rgba\(.*,\s*0\)$|^transparent$/);
    // Section titles use the display serif; running text and sub-headings use the sans.
    const font = (selector: string) => page.locator(selector).first().evaluate(element => getComputedStyle(element).fontFamily);
    expect(await font(".sl-markdown-content h2")).toContain("Gloock");
    expect(await font(".sl-markdown-content > p")).toContain("Instrument Sans");
    expect(await font(".sl-markdown-content h3")).toContain("Instrument Sans");
    if (info.project.name !== "desktop") return;
    // The current page is marked by colour and the rail, without a filled pill.
    const current = page.locator('.sidebar-content a[aria-current="page"]');
    expect(await current.evaluate(element => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    // Sidebar, guide and table of contents start on the same line.
    const top = (selector: string) => page.locator(selector).first().evaluate(element => Math.round(element.getBoundingClientRect().top));
    const sidebar = await top(".sidebar-content summary");
    expect(Math.abs(sidebar - await top(".sl-markdown-content h2"))).toBeLessThanOrEqual(2);
    expect(Math.abs(sidebar - await top("starlight-toc h2"))).toBeLessThanOrEqual(2);
  });
}

test("the blog is in the header and keeps drafts unpublished", async ({ page }) => {
  await page.goto("/start/install/");
  await expect(page.locator('header nav a[href="/blog/"]')).toHaveText("Blog");
  await page.goto("/");
  await expect(page.locator('header nav a[href="/blog/"]')).toHaveText("Blog");
  await page.goto("/blog/");
  await expect(page.getByRole("heading", { level: 1, name: "Blog" })).toBeVisible();
  await expect(page.getByRole("link", { name: /An example post/ })).toHaveCount(0);
  expect((await page.goto("/blog/example-post/"))!.status()).toBe(404);
});

test("guides suggest related guides from the same section", async ({ page }) => {
  await page.goto("/sync/convex/");
  const related = page.getByRole("complementary", { name: "Related guides" });
  await expect(related.getByRole("link")).toHaveCount(3);
  for (const link of await related.getByRole("link").all()) expect(await link.getAttribute("href")).toMatch(/^\/sync\//);
});

test("guide search and theme selection remain usable", async ({ page }) => {
  await page.goto("/start/install/");
  await page.getByRole("button", { name: /Search/ }).click();
  const search = page.getByRole("textbox", { name: "Search", exact: true });
  await search.fill("Convex");
  await expect(page.getByRole("dialog", { name: "Search", exact: true }).getByRole("link", { name: /Convex/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("the 404 page fits the screen without sideways scrolling", async ({ page }) => {
  for (const mode of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: mode });
    await page.goto("/no-such-page/");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByRole("heading", { level: 1, name: "Not quite touching." })).toBeVisible();
    // The page body is its own scroll box, so check it as well as the document.
    const fits = await page.evaluate(() => [document.documentElement, document.querySelector(".lost")!]
      .every(element => element.scrollWidth <= element.clientWidth));
    expect(fits, mode).toBe(true);
  }
});
