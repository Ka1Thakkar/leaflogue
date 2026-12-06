import { expect, test } from "@playwright/test";
import { BUILT_IN_THEMES } from "@leaflogue/appearance";

const leaflogue = BUILT_IN_THEMES.find(theme => theme.id === "leaflogue")!;
const accents = leaflogue.accents ?? [];

test("the site's accents are the app's Leaflogue accents", async ({ page }) => {
  expect(accents.map(accent => accent.id)).toEqual(["blue", "red", "gold", "green", "purple"]);
  await page.goto("/");
  for (const accent of accents) {
    const highlight = Object.values(leaflogue.highlights ?? {}).find(slot => slot.name === accent.name)!;
    const css = await page.evaluate(id => {
      document.documentElement.dataset.accent = id;
      const style = getComputedStyle(document.documentElement);
      return ["--acc-deep", "--acc-bright", "--acc-pale", "--acc-night"].map(name => style.getPropertyValue(name).trim().toLowerCase());
    }, accent.id);
    expect(css, accent.id).toEqual([accent.light, accent.dark, highlight.light.fill, highlight.dark.fill].map(value => value.toLowerCase()));
  }
});

test("choosing an accent recolours the page and its screenshots, and is remembered", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The picker is the same on every width.");
  for (const mode of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: mode });
    await page.goto("/");
    await page.getByRole("button", { name: /Accent colour/ }).click();
    await page.getByRole("radio", { name: "Green" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-accent", "green");
    for (const figure of await page.locator("figure:has(.app-shot)").all()) {
      const visible = figure.locator(".app-shot:visible");
      await expect(visible).toHaveCount(1);
      await expect(visible).toHaveAttribute("src", new RegExp(`-green-${mode}\\.webp$`));
    }
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-accent", "green");
    await page.evaluate(() => localStorage.removeItem("leaflogue-accent"));
  }
});
