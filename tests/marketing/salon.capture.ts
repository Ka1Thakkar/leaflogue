import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ACCENT_SAMPLE_SIZE, accentFromBitmap } from "../../apps/desktop/src/main/cover-accent";
import { createProfile, launch, removeProfile, type Session } from "../e2e/harness";
import { completeLocalSetup } from "../e2e/packaged-process";
import { openBook, openImport, openRail, passage } from "../e2e/steps";
// Plain JavaScript, shared with scripts/capture-marketing.mjs.
import { coverName, marketingLibrary } from "./library.mjs";

/**
 * The app screenshots on the docs site and in the README
 * (apps/docs/public/salon/app/<shot>-<accent>-<mode>.webp): the built desktop
 * app, hidden on a throwaway profile, holding the published books in
 * books.json. Covers come from covers/ through the app's own cover cache, so
 * nothing is fetched. Run with `npm run capture:salon`.
 */

const ACCENTS = ["red", "blue", "gold", "green", "purple"] as const;
const MODES = ["light", "dark"] as const;
const output = resolve(__dirname, "../../apps/docs/public/salon/app");

interface MarketingBook { readonly title: string; readonly coverUrl: string }

/** Fill the app's cover cache as if each cover had been downloaded, accent and all. */
async function seedCovers(session: Session, books: readonly MarketingBook[]): Promise<void> {
  const { storagePaths } = await session.page.evaluate(() => window.leaflogue.system.getCapabilities());
  const directory = join(storagePaths.cacheDirectory, "covers", "v1");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const { coverUrl } of books) {
    const bytes = readFileSync(join(__dirname, "covers", coverName(coverUrl)));
    const bitmap = await session.app.evaluate(({ nativeImage }, { base64, size }) => [
      ...nativeImage.createFromBuffer(Buffer.from(base64, "base64")).resize({ width: size, height: size, quality: "good" }).toBitmap(),
    ], { base64: bytes.toString("base64"), size: ACCENT_SAMPLE_SIZE });
    const accent = accentFromBitmap(Uint8Array.from(bitmap));
    const key = createHash("sha256").update(new URL(coverUrl).toString()).digest("hex");
    writeFileSync(join(directory, `${key}.image`), bytes, { mode: 0o600 });
    writeFileSync(join(directory, `${key}.json`), `${JSON.stringify({ contentType: "image/jpeg", byteLength: bytes.byteLength, ...(accent ? { accent } : {}) })}\n`, { mode: 0o600 });
  }
}

async function importLibrary(session: Session, path: string): Promise<void> {
  const page = await openImport(session.page);
  await session.chooseFile(path);
  await page.getByRole("button", { name: "Choose file" }).click();  await page.getByLabel("Name this source").fill("Marketing library");
  await page.getByRole("button", { name: "Import library" }).click();
  await expect(page.getByRole("status")).toContainText("Import complete:");
}

/** Every visible image decoded, fonts in, the pointer off anything it could hover. */
async function settle(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => [...document.images]
    .filter(image => image.getBoundingClientRect().width > 0)
    .every(image => image.complete && image.naturalWidth > 0))).toBe(true);
}

async function shoot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  await settle(page);
  const png = join(test.info().outputDir, `${name}.png`);
  // One image pixel per CSS pixel keeps the site's thirty captures light.
  await page.screenshot({ path: png, scale: "css", ...(clip ? { clip } : {}) });
  execFileSync("cwebp", ["-quiet", "-q", "91", png, "-o", join(output, `${name}.webp`)]);
}

/** The passage search and the first matching quote, with a margin round them. */
async function noteClip(toolbar: Locator, quote: Locator) {
  const top = await toolbar.boundingBox();
  const card = await quote.boundingBox();
  if (!top || !card) throw new Error("The quote to capture is not on screen");
  const margin = 20;
  return { x: card.x - margin, y: top.y - margin, width: card.width + margin * 2, height: card.y + card.height - top.y + margin * 2 };
}

test("captures the docs and README screenshots", async () => {
  test.setTimeout(600_000);
  const { books, document } = marketingLibrary(JSON.parse(readFileSync(join(__dirname, "books.json"), "utf8"))) as { books: readonly MarketingBook[]; document: unknown };
  const profile = createProfile();
  try {
    const session = await launch(profile);
    const { page } = session;
    await completeLocalSetup(page);
    // Six books fill one row: the window is as tall as the library they make.
    await session.resize(1600, 760);
    await seedCovers(session, books);
    const file = join(profile.files, "marketing-library.json");
    writeFileSync(file, JSON.stringify(document));
    await importLibrary(session, file);
    const { themeId } = await page.evaluate(() => window.leaflogue.appearance.describe());

    for (const mode of MODES) for (const accent of ACCENTS) {
      await page.evaluate((input) => window.leaflogue.appearance.save(input), { themeId, mode, accent, artwork: "immersive" as const });
      const suffix = `${accent}-${mode}`;

      await openRail(page, "Library");
      // The last round's book search stays in the box.
      await page.getByRole("searchbox", { name: "Search your library" }).fill("");
      await expect(page.getByRole("link", { name: "Open The Great Gatsby", exact: true })).toBeVisible();
      await shoot(page, `library-${suffix}`);

      await openBook(page, "The Great Gatsby");
      await shoot(page, `work-${suffix}`, { x: 0, y: 0, width: 1600, height: 717 });

      await openBook(page, "Walden");
      const search = page.getByPlaceholder("Find a word you kept…");
      await search.fill("live simply");
      const quote = passage(page, "live simply and wisely");
      await expect(quote).toHaveCount(1);
      await shoot(page, `note-${suffix}`, await noteClip(search.locator("xpath=.."), quote));
    }
    await session.close();
  } finally {
    await removeProfile(profile);
  }
});
