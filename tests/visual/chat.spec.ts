import { expect, test, type Page } from "@playwright/test";

test("empty chat keeps model controls and its composer visible through a conversation", async ({ page }) => {
  await page.goto("/#/highlights");
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await page.getByRole("tab", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Reading context" });
  const draft = panel.getByRole("textbox", { name: "Message Assistant", exact: true });
  await expect(draft).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Answer with: / })).toBeVisible();
  // AI is switched on in one place, Settings; do what saving it there does.
  await page.evaluate(async () => {
    const ai = (window as unknown as { leaflogue: { ai: { describe(): Promise<{ selectedConnection?: string; connections: { id: string }[] }>; save(input: { enabled: boolean; selectedConnection: string }): Promise<unknown> } } }).leaflogue.ai;
    const summary = await ai.describe();
    await ai.save({ enabled: true, selectedConnection: summary.selectedConnection ?? summary.connections[0]!.id });
    window.dispatchEvent(new Event("leaflogue:ai-saved"));
  });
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
  expect(Math.abs(controlsBox!.y + controlsBox!.height - panelBox!.y - panelBox!.height)).toBeLessThanOrEqual(16);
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

test("keeps quote context and expired-login errors compact", async ({ page }, testInfo) => {
  page.on("dialog", dialog => dialog.accept());
  await page.goto("/?ai-error=expired#/settings");
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Optional AI", exact: true }).click();
  await page.getByRole("switch", { name: "Enable AI features" }).check();
  await page.getByRole("button", { name: "Save AI settings" }).click();
  await expect(page.getByText("AI preferences saved.", { exact: false })).toBeVisible();
  await page.evaluate(() => { location.hash = "#/library/bd809783-25e1-4d95-80a0-d03442a57d5c"; });
  await page.getByRole("heading", { name: "Piranesi", exact: true }).waitFor();
  await page.getByRole("article", { name: "Highlight from Piranesi" }).first().getByRole("button", { name: "Explain this passage" }).click();
  const panel = page.getByRole("complementary", { name: "Reading context" });
  await expect(panel.getByText("This connection needs you to sign in again", { exact: true })).toBeVisible();
  const context = panel.locator("details").filter({ has: page.locator("summary", { hasText: "Context · Piranesi" }) });
  await context.evaluate(element => {
    const text = "A long saved passage should stay readable without taking over the conversation. ".repeat(80);
    element.querySelector("summary span:last-child")!.textContent = text;
    element.querySelector("blockquote")!.textContent = text;
  });
  expect((await context.boundingBox())!.height).toBeLessThan(110);
  await context.locator("summary").click();
  expect((await context.boundingBox())!.height).toBeLessThan(240);
  await context.locator("summary").click();
  await expect(panel.locator("pre")).toBeHidden();
  await expect(panel.getByRole("textbox", { name: "Ask about this passage", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("assistant-expired.png") });
});


test("sidebar keeps its tools as tabs and preserves dictionary results across them", async ({ page }, testInfo) => {
  await page.goto("/#/library");
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Reading context" });
  // A page without a work has nothing to read, so the panel opens on the Assistant.
  await expect(panel.getByRole("tab", { name: "Reader", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("tab", { name: "Assistant", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: testInfo.outputPath("sidebar-tabs.png") });
  await panel.getByRole("tab", { name: "Dictionary", exact: true }).click();
  const field = panel.getByRole("textbox", { name: "Word or phrase", exact: true });
  await field.fill("haven"); await field.press("Enter");
  await expect(panel.getByRole("heading", { name: "haven", exact: true })).toBeVisible();
  await panel.getByRole("tab", { name: "Assistant", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Message Assistant", exact: true })).toBeVisible();
  await expect(panel.locator("#context-dictionary")).toBeHidden();
  await panel.getByRole("tab", { name: "Dictionary", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "haven", exact: true })).toBeVisible();
  await expect(field).toHaveValue("haven");
  await expect(panel.locator("#context-reader")).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("dictionary-sidebar.png") });
});

/** Opens the Assistant at `url` with AI on, as saving it in Settings does, and asks `question`. */
async function askAt(page: Page, url: string, question: string) {
  await page.goto(url);
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await page.getByRole("tab", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Reading context" });
  await page.evaluate(async () => {
    const ai = (window as unknown as { leaflogue: { ai: { describe(): Promise<{ selectedConnection?: string; connections: { id: string }[] }>; save(input: { enabled: boolean; selectedConnection: string }): Promise<unknown> } } }).leaflogue.ai;
    const summary = await ai.describe();
    await ai.save({ enabled: true, selectedConnection: summary.selectedConnection ?? summary.connections[0]!.id });
    window.dispatchEvent(new Event("leaflogue:ai-saved"));
  });
  const consent = panel.getByRole("button", { name: /^Use / });
  if (await consent.isVisible()) await consent.click();
  await panel.getByRole("textbox", { name: "Message Assistant", exact: true }).fill(question);
  await panel.getByRole("button", { name: "Send question", exact: true }).click();
  return panel;
}

test("washes every card an answer shows with its works' covers, all but statistics", async ({ page }, testInfo) => {
  const panel = await askAt(page, "/?ai-cards=1&thread-works=1&covers#/highlights", "Show me Piranesi");
  const reply = panel.locator(".ui-companion-markdown").last();
  const washed = {
    "one work": reply.getByRole("article", { name: "Piranesi", exact: true }),
    "quote strip": reply.locator("blockquote [data-quote-wash]"),
    "list of one medium": reply.locator(".ll-art-wash").filter({ has: page.getByText("Jonathan Strange & Mr Norrell", { exact: true }) }).first(),
    "shelf of mixed media": reply.locator(".ll-art-wash").filter({ has: page.getByRole("link", { name: "Mushishi Watching", exact: true }) }),
    "thread": reply.getByRole("article", { name: "Thread: Impossible architecture" }),
    "picks": reply.locator(".ll-art-wash").filter({ has: page.getByRole("list", { name: "Picks from your library" }) }),
  };
  for (const [name, card] of Object.entries(washed)) {
    // Covers load once near the screen, so each card is brought into view before its wash is checked.
    await card.scrollIntoViewIfNeeded();
    await expect(card, name).toHaveClass(/ll-art-wash/u);
    await expect(card, name).toHaveAttribute("data-art", "");
    await expect(card, name).toHaveAttribute("style", /--art: url\("data:image\/svg/u);
  }
  // No card washes without being listed above, and statistics stay plain.
  await expect(reply.locator(".ll-art-wash")).toHaveCount(Object.keys(washed).length);
  await expect(reply.getByRole("article", { name: "Statistics, all time", exact: true })).not.toHaveClass(/ll-art-wash/u);
  await reply.getByRole("article", { name: "Piranesi", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("assistant-cards-washed-top.png") });
  await washed.picks.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("assistant-cards-washed-bottom.png") });
});

test("shows the works and thread an answer names as cards, and suggestions with a tick and a cross", async ({ page }, testInfo) => {
  let panel = await askAt(page, "/?ai-cards=1&thread-works=1#/highlights", "Show me Piranesi");
  // One work as its card, three media as a shelf, and the thread with its works as filters.
  await expect(panel.getByRole("article", { name: "Piranesi", exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Mushishi Watching", exact: true })).toBeVisible();
  const thread = panel.getByRole("article", { name: "Thread: Impossible architecture" });
  await expect(thread.getByRole("button", { name: /^Only quotes from / })).toHaveCount(2);
  await thread.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("assistant-cards.png") });
  // All-time statistics, from the preview's own figures, and two picks with their reasons.
  const stats = panel.getByRole("article", { name: "Statistics, all time", exact: true });
  await expect(stats.getByRole("link", { name: "Open Statistics", exact: true })).toBeVisible();
  await expect(stats.getByRole("list", { name: "Finished, by medium" })).toBeVisible();
  const picks = panel.getByRole("list", { name: "Picks from your library" });
  await expect(picks.getByRole("listitem")).toHaveCount(2);
  await expect(picks.getByRole("link", { name: "Open Outer Wilds", exact: true })).toBeVisible();
  await picks.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("assistant-stats-picks.png") });
  // Tabbing from the statistics card reaches the first pick's open action, with a focus ring.
  await stats.getByRole("link", { name: "Open Statistics", exact: true }).focus();
  await page.keyboard.press("Tab");
  const open = picks.getByRole("link", { name: "Open Mushishi", exact: true });
  await expect(open).toBeFocused();
  await expect(open).toHaveCSS("outline-style", "solid");
  await page.screenshot({ path: testInfo.outputPath("assistant-picks-focus.png") });
  await panel.locator("[data-chat-scroll]").evaluate((element) => { element.scrollTop = 0; });
  await page.screenshot({ path: testInfo.outputPath("assistant-cards-top.png") });

  panel = await askAt(page, "/?ai-proposals=1#/highlights", "What should I do with Piranesi?");
  const suggestions = panel.getByRole("list", { name: "Suggested changes" });
  await expect(suggestions.getByRole("button", { name: "Confirm", exact: true })).toHaveCount(2);
  await expect(suggestions.getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("assistant-suggestions.png") });
});
