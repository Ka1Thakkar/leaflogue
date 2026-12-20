import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
    await openSettings(page, "Automatic import");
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

/** One book's highlights as NeoReader on a Boox exports them. */
function booxExport(title: string, passage: string): string {
  return `Reading Notes | <<${title}>>Imogen Vale\n\nThe Orchard\n\n2024-10-27 07:56  |  Page No.: 14\n\n"${passage}"\n\n-------------------\n`;
}

test("watches a folder of Boox exports and imports a new export by itself", async () => {
  test.setTimeout(120_000);
  const profile = createProfile();
  // No drives are plugged in; the exports arrive in a folder, as a synced cloud folder would fill.
  const mounts = join(profile.root, "mounts");
  const exports = join(profile.root, "Boox exports");
  mkdirSync(mounts, { recursive: true });
  mkdirSync(exports, { recursive: true });
  writeFileSync(join(exports, "The Glass Orchard.txt"), booxExport("The Glass Orchard", "Every pane held a season."));
  try {
    const session = await launch(profile, { env: { LEAFLOGUE_E2E_READER_MOUNTS: mounts } });
    const { page } = session;
    await page.getByRole("button", { name: "Set up later" }).click();

    const review = await openImport(page);
    await session.chooseFile(exports);
    await review.getByRole("button", { name: "Watch a Boox folder", exact: true }).click();
    await review.getByLabel("Name this source").fill("My Boox");
    await review.getByRole("button", { name: "Import highlights and reflections", exact: true }).click();
    await expect(review.getByRole("status").first()).toContainText("Import complete");
    await review.getByRole("button", { name: "Import from Boox exports automatically", exact: true }).click();

    // A new export lands in the folder: it's imported without a click.
    writeFileSync(join(exports, "Harbour.txt"), booxExport("Harbour", NEW_PASSAGE));
    await expect.poll(async () => page.evaluate(async (text) => {
      const highlights = await window.leaflogue.library.listHighlights({ limit: 50 });
      return highlights.entries.some((highlight) => highlight.text === text);
    }, NEW_PASSAGE), { timeout: 45_000 }).toBe(true);

    // Settings lists the folder; forgetting it stops it importing.
    await page.keyboard.press("Escape");
    await openSettings(page, "Automatic import");
    const watched = page.getByRole("list", { name: "Watched Boox folders" });
    await expect(watched).toContainText("Boox exports");
    await watched.getByRole("button", { name: "Forget Boox exports", exact: true }).click();
    await expect(page.getByText("None yet. Choose Watch a Boox folder on the Import page")).toBeVisible();
    await expect(page.getByText("No readers import automatically.")).toBeVisible();
    await session.close();
  } finally {
    await removeProfile(profile);
  }
});

/** Whether the library on disk holds a passage, read without a window. */
function libraryHolds(libraryFile: string, text: string): boolean {
  const database = new DatabaseSync(libraryFile, { readOnly: true });
  try {
    return database.prepare("SELECT 1 FROM highlights WHERE text = ?").get(text) !== undefined;
  } finally {
    database.close();
  }
}

test("keeps importing with every window closed when set to keep running, and lists it in the next window", async () => {
  test.setTimeout(120_000);
  const profile = createProfile();
  const mounts = join(profile.root, "mounts");
  const kindle = join(mounts, "Kindle");
  const unplugged = join(profile.root, "unplugged-kindle");
  mkdirSync(join(kindle, "documents"), { recursive: true });
  const clippings = writeKindleClippings(join(kindle, "documents"));
  try {
    const session = await launch(profile, { env: { LEAFLOGUE_E2E_READER_MOUNTS: mounts } });
    const { app, page } = session;
    await page.getByRole("button", { name: "Set up later" }).click();
    const review = await openImport(page);
    await review.getByRole("button", { name: "Import from Kindle", exact: true }).click();
    await review.getByLabel("Name this source").fill("My Kindle");
    await review.getByRole("button", { name: "Import highlights and reflections", exact: true }).click();
    await expect(review.getByRole("status").first()).toContainText("Import complete");
    await review.getByRole("button", { name: "Import from Kindle automatically", exact: true }).click();

    await page.keyboard.press("Escape");
    await openSettings(page, "Automatic import");
    await page.getByRole("switch", { name: /^Keep running in the (menu bar|tray)$/u }).check();
    await expect(page.getByRole("switch", { name: /^Keep running/u })).toBeChecked();

    renameSync(kindle, unplugged);
    await expect.poll(() => page.evaluate(async () => (await window.leaflogue.imports.listReaders()).length), { timeout: 15_000 }).toBe(0);

    // Every window closed: Leaflogue keeps running, and a reader plugged in now is still imported.
    await app.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); });
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    appendFileSync(clippings.replace(kindle, unplugged), [
      KINDLE_BOOK,
      "- Your Highlight on Location 200-201 | Added on Tuesday, January 6, 2026 8:00:00 PM",
      "",
      NEW_PASSAGE,
      "==========",
      "",
    ].join("\r\n"));
    renameSync(unplugged, kindle);
    await expect.poll(() => libraryHolds(session.libraryFile, NEW_PASSAGE), { timeout: 45_000 }).toBe(true);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);

    // Opening Leaflogue again lists what was imported while it was closed.
    const reopened = app.waitForEvent("window");
    await app.evaluate(({ app: electron }) => { electron.emit("activate"); });
    const next = await reopened;
    await next.locator("summary[title='Notifications']").click();
    await expect(next.getByRole("region", { name: "Import notifications" })).toContainText("Imported automatically: 1 added");
    await session.close();
  } finally {
    await removeProfile(profile);
  }
});
