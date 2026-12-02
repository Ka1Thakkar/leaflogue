import { expect, test } from "@playwright/test";

test("empty chat keeps model controls and its composer visible through a conversation", async ({ page }) => {
  await page.goto("/#/highlights");
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await page.getByRole("tab", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Reading context" });
  const draft = panel.getByRole("textbox", { name: "Message Assistant", exact: true });
  await expect(draft).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "AI model", exact: true })).toBeVisible();
  const enable = panel.getByRole("button", { name: "Enable AI", exact: true });
  if (await enable.isVisible()) await enable.click();
  const consent = panel.getByRole("button", { name: /^Use / });
  if (await consent.isVisible()) await consent.click();
  for (let i = 0; i < 6; i++) {
    await draft.fill(`Question ${i + 1}: discuss a memorable work.`);
    await panel.getByRole("button", { name: "Send question", exact: true }).click();
    await expect(panel.getByText("A preview reply.", { exact: false })).toHaveCount(i + 1);
  }
  const controls = panel.locator("[data-chat-controls]");
  const panelBox = await panel.boundingBox();
  const controlsBox = await controls.boundingBox();
  expect(controlsBox!.y + controlsBox!.height).toBeLessThanOrEqual(panelBox!.y + panelBox!.height + 1);
  expect(Math.abs(controlsBox!.y + controlsBox!.height - panelBox!.y - panelBox!.height)).toBeLessThanOrEqual(1);
  const scroll = panel.locator("[data-chat-scroll]");
  await scroll.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await expect(panel.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await expect(draft).toBeVisible();
  await draft.fill("One more question");
  await panel.getByRole("button", { name: "Send question", exact: true }).click();
  await scroll.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await expect(panel.getByText("A preview reply.", { exact: false })).toHaveCount(7);
  expect(await scroll.evaluate(element => element.scrollTop)).toBe(0);
  await panel.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(panel.getByText("A preview reply.", { exact: false })).toHaveCount(0);
  await expect(draft).toHaveValue("");
});
