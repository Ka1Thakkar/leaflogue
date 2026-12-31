import { selectOption } from "../shared/select";
import { expect, type Page } from "@playwright/test";
import type { Session } from "./harness";

/** Reader-level steps shared by the end-to-end specs. */

export async function openRail(page: Page, name: "Library" | "Writing" | "Settings"): Promise<void> {
  // Settings is a modal overlay: close it, as a reader would, before using the rail beneath.
  const overlay = page.getByRole("dialog", { name: "Settings" });
  if (await overlay.isVisible()) {
    if (name === "Settings") return;
    await page.keyboard.press("Escape");
    await expect(overlay).toBeHidden();
  }
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("link", { name: new RegExp(`^${name}`, "u") }).click();
}

export type SettingsSection = "Appearance" | "Keyboard shortcuts" | "Sync" | "Agent access" | "Optional AI" | "Backups and your data" | "Automatic import";

/** Settings opens over the page; each section is chosen from its own list. */
export async function openSettings(page: Page, section?: SettingsSection): Promise<void> {
  const overlay = page.getByRole("dialog", { name: "Settings" });
  if (!await overlay.isVisible()) await openRail(page, "Settings");
  await chooseSettingsSection(page, section);
}

/** Pick a section in the Settings overlay that is already open. */
export async function chooseSettingsSection(page: Page, section?: SettingsSection): Promise<void> {
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  await expect(sections).toBeVisible();
  if (section) await sections.getByRole("button", { name: section, exact: true }).click();
}

/** Import is its own page, opened from the rail. */
export async function openImport(page: Page) {
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Import/u }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Import" })).toBeVisible();
  return page.locator("main");
}

export interface ImportReview {
  readonly fileLabel: RegExp;
  readonly books: number;
  readonly annotations: number;
  readonly sourceName: string;
  readonly titles: readonly string[];
  /** KOReader highlights are chosen as a folder rather than a file. */
  readonly folder?: boolean;
  readonly separateCopies?: readonly string[];
}

/** Choose a file (or folder), check the review, name a new source, commit, and close. */
export async function importFile(session: Session, path: string, review: ImportReview): Promise<string> {
  const dialog = await openImport(session.page);
  await session.chooseFile(path);
  await dialog.getByRole("button", { name: review.folder ? "Choose folder" : /^Choose (file|a different file)$/u }).click();
  await expect(dialog.getByText(review.fileLabel)).toBeVisible();
  const tile = (label: string) => dialog.locator(".ui-tile").filter({ hasText: label });
  await expect(tile("Books to import").locator(".ui-figure")).toHaveText(String(review.books));
  await expect(tile("With a highlight date").locator(".ui-sub")).toHaveText(`of ${review.annotations.toLocaleString("en")} annotation${review.annotations === 1 ? "" : "s"}`);
  const listed = dialog.getByRole("table", { name: "Books to import" });
  for (const title of review.titles) await expect(listed.getByText(title, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Import source" })).toContainText("Create a new source");
  for (const title of review.separateCopies ?? []) await selectOption(dialog.getByRole("combobox", { name: `Import ${title} into`, exact: true }), "new");
  await dialog.getByLabel("Name this source").fill(review.sourceName);
  // A Leaflogue export imports a whole library; reader files import passages.
  await dialog.getByRole("button", { name: /^Import (highlights and reflections|library)$/u }).click();
  await expect(dialog.getByRole("status")).toContainText("Import complete:");
  const receipt = await dialog.getByRole("status").innerText();
  await openRail(session.page, "Library");
  return receipt;
}

/** Find a book by title from the library search; `highlightCount` separates duplicates. */
export async function openBook(page: Page, title: string, highlightCount?: number): Promise<void> {
  await openRail(page, "Library");
  await page.getByRole("searchbox", { name: "Search your library" }).fill(title);
  const links = page.getByRole("link", { name: `Open ${title}`, exact: true });
  const link = highlightCount === undefined
    ? links.first()
    // The tile's quote fact is a hidden "2 quotes" beside the number shown, so no word boundary follows it.
    : links.filter({ hasText: new RegExp(`(?<!\\d)${highlightCount} quotes?(?!\\p{L})`, "u") });
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

export function passage(page: Page, text: string) {
  return page.getByRole("article").filter({ hasText: text });
}
