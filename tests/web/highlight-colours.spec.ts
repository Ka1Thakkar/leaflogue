import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** The ink a card is washed in, from the colour it was kept in. */
function ink(card: Locator) {
  return card.evaluate((node) => getComputedStyle(node).getPropertyValue("--passage-colour"));
}

/** The strip's dot opens the colours; picking one changes the quote at once. */
async function chooseColour(page: Page, card: Locator, name: string) {
  await card.getByRole("button", { name: /^Highlight colour: / }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
  await expect(card.getByRole("button", { name: `Highlight colour: ${name}`, exact: true })).toBeVisible();
}

test("changes a passage colour from its strip and keeps it on another device and after reload", async ({ page, browser }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add to library", exact: true }).click();
  const book = page.getByRole("dialog", { name: "Add to your library", exact: true });
  await book.getByLabel("Title", { exact: true }).fill("Colour acceptance fixture");
  await book.getByRole("button", { name: "Add book", exact: true }).click();
  await page.getByRole("button", { name: "Add quote", exact: true }).click();
  const passage = page.getByRole("dialog", { name: "Keep a quote", exact: true });
  await passage.getByRole("textbox", { name: "Quote", exact: true }).fill("A colourful line kept for later.");
  await passage.getByRole("button", { name: "Add quote", exact: true }).click();
  await expect(passage).not.toBeVisible();
  const card = page.getByRole("article").filter({ hasText: "A colourful line kept for later." });
  const before = await ink(card);
  await chooseColour(page, card, "Green");
  await expect.poll(() => ink(card)).not.toBe(before);
  const green = await ink(card);
  // A different browser profile has none of the first device's local storage, so it sees only what was saved.
  const other = await browser.newContext();
  try {
    const second = await other.newPage();
    const secondCard = second.getByRole("article").filter({ hasText: "A colourful line kept for later." });
    await expect(async () => {
      await second.goto(page.url());
      await expect(secondCard.getByRole("button", { name: "Highlight colour: Green", exact: true })).toBeVisible({ timeout: 2_000 });
    }).toPass();
    await chooseColour(second, secondCard, "Blue");
  } finally { await other.close(); }
  await expect(async () => {
    await page.reload();
    await expect(card.getByRole("button", { name: "Highlight colour: Blue", exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass();
  expect(await ink(card)).not.toBe(green);
});
