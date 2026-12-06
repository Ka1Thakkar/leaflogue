import { expect, test } from "@playwright/test";

for (const mode of ["light", "dark"] as const) {
  test(`marketing and guides share the UI in ${mode}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: mode });
    for (const path of ["/", "/start/install/", "/widgets/plugins/", "/web/convex/", "/blog/"]) {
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
