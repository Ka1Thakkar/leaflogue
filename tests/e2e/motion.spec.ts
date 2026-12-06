import { expect, test, type Page } from "@playwright/test";
import { createProfile, launch, removeProfile } from "./harness";
import { openSettings } from "./steps";

const pageAnimation = (page: Page) => page.locator(".ll-page").evaluate((element) => getComputedStyle(element).animationName);

test("pages animate in, and Reduce motion stops it from the system or from Settings", async () => {
  const profile = createProfile();
  try {
    const session = await launch(profile);
    const { page } = session;
    // The harness runs with the system's Reduce motion on; this test starts with it off.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("button", { name: "Set up later" }).click();
    expect(await pageAnimation(page)).toBe("ll-page-in");

    // The system's setting alone stops it.
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await pageAnimation(page)).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // Leaflogue's own switch stops it even when the system allows motion, and is remembered.
    await openSettings(page, "Appearance");
    const reduce = page.getByRole("switch", { name: "Reduce motion", exact: true });
    await expect(reduce).not.toBeChecked();
    await reduce.click();
    await expect(reduce).toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
    expect(await pageAnimation(page)).toBe("none");
    expect((await page.evaluate(() => window.leaflogue.appearance.describe())).reduceMotion).toBe(true);

    await reduce.click();
    await expect(reduce).not.toBeChecked();
    await expect(page.locator("html")).not.toHaveAttribute("data-motion", /.*/);
    expect(await pageAnimation(page)).toBe("ll-page-in");
    await session.close();
  } finally { await removeProfile(profile); }
});
