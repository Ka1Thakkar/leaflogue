import { appendFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createProfile, launch, removeProfile } from "./harness";
import { KINDLE_BOOK, writeKindleClippings } from "./fixtures";
import { openImport, openSettings } from "./steps";

const NEW_PASSAGE = "A harbour remembers every boat that came home late.";

test("imports from an approved reader by itself each time it is connected", async () => {
  test.setTimeout(120_000);
  const profile = createProfile();
  // A folder standing in for where the system mounts drives, with a Kindle "plugged in".
  const mounts = join(profile.root, "mounts");
  const kindle = join(mounts, "Kindle");
  const unplugged = join(profile.root, "unplugged-kindle");
  mkdirSync(join(kindle, "documents"), { recursive: true });
  const clippings = writeKindleClippings(join(kindle, "documents"));
  try {
    const session = await launch(profile, { env: { LEAFLOGUE_E2E_READER_MOUNTS: mounts } });
    const { page } = session;
    await page.getByRole("button", { name: "Set up later" }).click();

    // The first import is by hand; approving the reader is offered afterwards.
    const review = await openImport(page);
    await review.getByRole("button", { name: "Import from Kindle", exact: true }).click();
    await review.getByLabel("Name this source").fill("My Kindle");
    await review.getByRole("button", { name: "Import highlights and reflections", exact: true }).click();
    await expect(review.getByRole("status").first()).toContainText("Import complete");
    await review.getByRole("button", { name: "Import from Kindle automatically", exact: true }).click();
    await expect(review.getByText("Kindle imports automatically whenever it's connected while Leaflogue is open.")).toBeVisible();

    // Unplug, read on the Kindle, plug back in: the new highlight arrives without asking.
    renameSync(kindle, unplugged);
    await expect(review.getByRole("button", { name: "Import from Kindle", exact: true })).toBeHidden({ timeout: 15_000 });
    appendFileSync(clippings.replace(kindle, unplugged), [
      KINDLE_BOOK,
      "- Your Highlight on Location 200-201 | Added on Tuesday, January 6, 2026 8:00:00 PM",
      "",
      NEW_PASSAGE,
      "==========",
      "",
    ].join("\r\n"));
    renameSync(unplugged, kindle);

    const bell = page.locator("summary[title='Notifications']");
    await expect.poll(async () => page.evaluate(async (text) => {
      const highlights = await window.leaflogue.library.listHighlights({ limit: 50 });
      return highlights.entries.some((highlight) => highlight.text === text);
    }, NEW_PASSAGE), { timeout: 45_000 }).toBe(true);
    await bell.click();
    await expect(page.getByRole("region", { name: "Import notifications" })).toContainText("Imported automatically: 1 added");

    // Settings lists the approved reader, and stopping it is one click.
    await page.keyboard.press("Escape");
    await openSettings(page, "Backups and your data");
    const approved = page.getByRole("list", { name: "Readers that import automatically" });
    await expect(approved).toContainText("Kindle");
    await expect(approved).toContainText("into My Kindle");
    await approved.getByRole("button", { name: "Stop importing from Kindle automatically" }).click();
    await expect(page.getByText("No readers import automatically.")).toBeVisible();
    await session.close();
  } finally {
    await removeProfile(profile);
  }
});
