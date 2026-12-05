import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { createProfile, launch, removeProfile, type Profile } from "./harness";
import { chooseSettingsSection } from "./steps";

/**
 * Keyboard shortcuts through the real window: one dispatcher, ⌘W closing what
 * is on top before the window, and changed keys kept in the profile's config.
 */

let profile: Profile;
test.beforeEach(() => { profile = createProfile(); });
test.afterEach(async () => { await removeProfile(profile); });

const mac = process.platform === "darwin";
const mod = mac ? "Meta" : "Control";

test("opens the side panel with ⌥⌘B, closes what's on top with ⌘W, and keeps changed keys", async () => {
  const session = await launch(profile);
  const { page } = session;
  await page.getByRole("button", { name: "Set up later" }).click();
  const panel = page.locator("#reading-context");
  await expect(panel).toBeHidden();

  await page.keyboard.press(`${mod}+Alt+KeyB`);
  await expect(panel).toBeVisible();

  // ⌘/ lists every shortcut; ⌘W closes the sheet first, then the panel, leaving the window.
  await page.keyboard.press(`${mod}+Slash`);
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(mac ? "⌥⌘B" : "Ctrl+Alt+B");
  await page.keyboard.press(`${mod}+KeyW`);
  await expect(sheet).toBeHidden();
  await expect(panel).toBeVisible();
  await page.keyboard.press(`${mod}+KeyW`);
  await expect(panel).toBeHidden();
  expect(page.isClosed()).toBe(false);

  // Give the panel new keys in Settings; they are saved to the config file and work at once.
  await page.keyboard.press(`${mod}+Comma`);
  await chooseSettingsSection(page, "Keyboard shortcuts");
  const row = page.locator('[data-shortcut="panel.toggle"]');
  await row.getByRole("button", { name: /^Open or close the side panel:/u }).click();
  await page.keyboard.press(`${mod}+Alt+KeyP`);
  await expect(row.getByRole("button").first()).toHaveText(mac ? "⌥⌘P" : "Ctrl+Alt+P");
  const { configFile } = (await page.evaluate(() => window.leaflogue.system.getCapabilities())).storagePaths;
  const config = JSON.parse(readFileSync(configFile, "utf8")) as { readonly shortcuts?: unknown };
  expect(config.shortcuts).toEqual({ "panel.toggle": "Mod+Alt+P" });
  await page.keyboard.press(`${mod}+Alt+KeyB`);
  await expect(panel).toBeHidden();
  await page.keyboard.press(`${mod}+Alt+KeyP`);
  await expect(panel).toBeVisible();

  // Keys pressed while typing in a field stay with the field.
  await page.keyboard.press(`${mod}+KeyW`);
  await page.keyboard.press(`${mod}+Digit1`);
  const search = page.locator("#content [data-page-search]");
  await search.click();
  await page.keyboard.press(`${mod}+Digit2`);
  await expect(page).toHaveURL(/#\/library/u);

  await session.close();
});

test("closes the window with ⌘W once nothing else is open", async () => {
  const session = await launch(profile);
  const { page } = session;
  await page.getByRole("button", { name: "Set up later" }).click();
  // Setup closes once its choice is saved; until then ⌘W asks setup, which stays.
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("#reading-context")).toBeHidden();
  // The window closes on the key going down, before its release can be sent.
  await Promise.all([page.waitForEvent("close"), page.keyboard.press(`${mod}+KeyW`).catch(() => undefined)]);
  expect(page.isClosed()).toBe(true);
});

test("bookmarks, finds and keeps quotes from inside the reader's pages", async () => {
  const session = await launch(profile);
  const { page } = session;
  await page.getByRole("button", { name: "Set up later" }).click();
  const id = await page.evaluate(async () => (await window.leaflogue.library.createBook({ title: "Shortcut fixture", authors: [] })).id);
  await page.evaluate((bookId) => { location.hash = `#/library/${bookId}`; }, id);
  await page.keyboard.press(`${mod}+Alt+Digit1`);
  await expect(page.getByRole("tab", { name: "Reader", exact: true })).toHaveAttribute("aria-selected", "true");
  await session.chooseFile(resolve(__dirname, "../fixtures/local-reader.epub"));
  await page.getByRole("button", { name: "Attach book file", exact: true }).click();
  const reader = page.frameLocator('iframe[title="EPUB pages"]');
  await expect(reader.getByRole("article", { name: "A quiet beginning" })).toContainText("We read deliberately.");

  // Keys pressed inside the book's own pages reach the app's shortcuts.
  await reader.locator("body").click();
  await page.keyboard.press(`${mod}+KeyD`);
  await expect.poll(async () => page.evaluate(async (bookId) => (await window.leaflogue.reader!.open(bookId))?.bookmarks?.length, id)).toBe(1);

  await reader.locator("body").click();
  await page.keyboard.press(`${mod}+KeyF`);
  await expect(page.getByRole("searchbox", { name: "Search this book" })).toBeFocused();
  await page.keyboard.press("Escape");

  // Select a phrase and keep it with ⌘E.
  await reader.getByText("We read deliberately.").first().evaluate((element) => {
    const range = element.ownerDocument.createRange();
    const text = element.firstChild!;
    const start = text.textContent!.indexOf("We read deliberately.");
    range.setStart(text, start);
    range.setEnd(text, start + "We read deliberately.".length);
    const selection = element.ownerDocument.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await expect(page.getByRole("toolbar", { name: "Selected text actions" })).toBeVisible();
  await reader.locator("body").press(`${mod}+KeyE`);
  await expect.poll(async () => page.evaluate(async (bookId) => (await window.leaflogue.library.getBookContents(bookId))?.highlights.map(({ text }) => text), id))
    .toEqual(["We read deliberately."]);
  await session.close();
});
