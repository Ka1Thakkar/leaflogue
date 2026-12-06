import { expect, test, type Page } from "@playwright/test";

const shots = "/private/tmp/claude-502/-Users-kavan-thakkar-Development-personal-leaflogue/a3012e80-29da-4a18-a706-3e2236f35c97/scratchpad/shots";

async function openAssistant(page: Page, query: string) {
  await page.goto(`/${query}#/library/bd809783-25e1-4d95-80a0-d03442a57d5c`);
  await page.getByRole("heading", { name: "Piranesi", exact: true }).waitFor();
  await page.evaluate(async () => {
    const ai = (window as unknown as { leaflogue: { ai: { save(input: { enabled: boolean; selectedConnection: string }): Promise<unknown> } } }).leaflogue.ai;
    await ai.save({ enabled: true, selectedConnection: "anthropic" });
    window.dispatchEvent(new Event("leaflogue:ai-saved"));
  });
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  await page.getByRole("tab", { name: "Assistant", exact: true }).click();
  return page.getByRole("complementary", { name: "Reading context" });
}

test("access prompt", async ({ page }, info) => {
  const panel = await openAssistant(page, "?ai-assistant=unasked");
  await expect(panel.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/access-prompt-${info.project.name}.png` });
  await panel.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Allow", exact: true })).toBeHidden();
});

test("proposal cards", async ({ page }, info) => {
  const panel = await openAssistant(page, "?ai-proposals=1");
  await panel.getByRole("textbox", { name: "Message Assistant", exact: true }).fill("What should I do with this book?");
  await panel.getByRole("button", { name: "Send question", exact: true }).click();
  await expect(panel.getByRole("list", { name: "Suggested changes" })).toBeVisible();
  await page.screenshot({ path: `${shots}/proposals-${info.project.name}.png` });
});

test("effort picker", async ({ page }, info) => {
  const panel = await openAssistant(page, "");
  await panel.getByRole("button", { name: /^Answer with: / }).click();
  await page.getByRole("button", { name: "Claude subscription", exact: true }).click();
  await page.getByRole("option", { name: "Opus (CLI alias)", exact: true }).click();
  if (!(await page.getByRole("radiogroup", { name: /effort/i }).isVisible())) await panel.getByRole("button", { name: /^Answer with: / }).click();
  await expect(page.getByRole("radiogroup", { name: /effort/i })).toBeVisible();
  await page.getByRole("radio", { name: "High", exact: true }).click();
  await page.screenshot({ path: `${shots}/effort-open-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: /^Answer with: .*High/ })).toBeVisible();
  await page.screenshot({ path: `${shots}/effort-trigger-${info.project.name}.png` });
});

test("library header", async ({ page }, info) => {
  await page.goto("/#/library");
  await page.getByRole("heading", { name: "Your library" }).waitFor();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/library-${info.project.name}.png` });
  const box = await page.getByRole("button", { name: /Collections/ }).first().boundingBox();
  console.log("collections box", info.project.name, JSON.stringify(box));
});

test("library header css", async ({ page }) => {
  await page.goto("/#/library");
  await page.getByRole("heading", { name: "Your library" }).waitFor();
  const info = await page.getByRole("button", { name: /Collections/ }).first().evaluate((el) => {
    const s = getComputedStyle(el);
    const rules: string[] = [];
    for (const sheet of [...document.styleSheets]) { try { for (const r of [...sheet.cssRules]) { const walk = (rule: CSSRule) => { if (rule instanceof CSSStyleRule && el.matches(rule.selectorText)) rules.push(rule.cssText.slice(0, 200)); if ("cssRules" in rule) for (const c of [...(rule as CSSGroupingRule).cssRules]) walk(c); }; walk(r); } } catch { /* */ } }
    return { cls: el.className, html: el.outerHTML.slice(0, 300), aspect: s.aspectRatio, h: s.height, rules };
  });
  console.log(JSON.stringify(info, null, 1));
});

test("message details", async ({ page }, info) => {
  const panel = await openAssistant(page, "");
  for (const q of ["What is this book about?", "And its themes?"]) {
    await panel.getByRole("textbox", { name: "Message Assistant", exact: true }).fill(q);
    await panel.getByRole("button", { name: "Send question", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Send question", exact: true })).toBeVisible();
  }
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/details-rest-${info.project.name}.png` });
  await panel.locator("article[aria-label=Assistant]").last().hover();
  await page.screenshot({ path: `${shots}/details-hover-${info.project.name}.png` });
  await panel.locator("article").first().hover();
  await page.screenshot({ path: `${shots}/details-hover-question-${info.project.name}.png` });
});

for (const mode of ["dark", "light"] as const) test(`bright cover chat ${mode}`, async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: mode });
  const panel = await openAssistant(page, `?cover=bright&mode=${mode}&ai-proposals=1`);
  for (const q of ["What is this book about?", "What should I do with it?"]) {
    await panel.getByRole("textbox", { name: "Message Assistant", exact: true }).fill(q);
    await panel.getByRole("button", { name: "Send question", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Send question", exact: true })).toBeVisible();
  }
  await panel.locator("article[aria-label=Assistant]").first().hover();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/bright-${mode}-${info.project.name}.png` });
});

test("key hints", async ({ page }, info) => {
  test.skip(info.project.name !== "wide");
  await page.goto("/#/library");
  await page.getByRole("heading", { name: "Your library" }).waitFor();
  await page.getByRole("button", { name: "Open context panel", exact: true }).click();
  const visible = () => page.evaluate(() => [...document.querySelectorAll(".ui-key-hint")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.textContent).join(" "));
  for (const combo of [["Meta"], ["Shift"], ["Alt"], ["Meta", "Shift"], ["Alt", "Meta"]]) {
    for (const k of combo) await page.keyboard.down(k);
    await page.waitForTimeout(450);
    console.log(combo.join("+"), "->", await visible());
    if (combo.join() === "Shift") await page.screenshot({ path: `${shots}/hints-shift.png` });
    for (const k of combo) await page.keyboard.up(k);
  }
});

for (const mode of ["light", "dark"] as const) test(`leaflogue palette ${mode}`, async ({ page }, info) => {
  test.skip(info.project.name !== "wide");
  const tag = process.env.PALETTE_TAG ?? "after";
  await page.emulateMedia({ colorScheme: mode });
  await page.goto(`/?theme=leaflogue&mode=${mode}&cover=bright#/library/bd809783-25e1-4d95-80a0-d03442a57d5c`);
  await page.getByRole("heading", { name: "Piranesi", exact: true }).waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/palette-${tag}-${mode}-book.png` });
  await page.goto(`/?theme=leaflogue&mode=${mode}#/highlights`);
  await page.getByRole("heading", { name: "Writing" }).waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/palette-${tag}-${mode}-writing.png` });
  await page.goto(`/?theme=leaflogue&mode=${mode}#/settings`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shots}/palette-${tag}-${mode}-settings.png` });
});

for (const mode of ["light", "dark"] as const) test(`highlight family ${mode}`, async ({ page }, info) => {
  test.skip(info.project.name !== "wide");
  await page.emulateMedia({ colorScheme: mode });
  await page.goto(`/?theme=leaflogue&mode=${mode}#/highlights`);
  await page.getByRole("heading", { name: "Writing" }).waitFor();
  const cards = page.getByRole("article").filter({ has: page.getByRole("radiogroup", { name: "Highlight colour", includeHidden: true }) });
  await cards.first().waitFor();
  console.log(mode, "cards", await cards.count());
  const names = ["Yellow", "Red", "Blue", "Green", "Purple"];
  for (let i = 0; i < Math.min(5, await cards.count()); i++) { await cards.nth(i).hover(); await cards.nth(i).getByRole("radio", { name: names[i]!, exact: true }).check(); await page.waitForTimeout(250); }
  await cards.nth(1).hover();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/family-${mode}-writing.png` });
});

for (const mode of ["dark", "light"] as const) test(`assistant steps ${mode}`, async ({ page }, info) => {
  test.skip(info.project.name === "compact" && mode === "light");
  await page.emulateMedia({ colorScheme: mode });
  const panel = await openAssistant(page, `?ai-steps=1&ai-step-ms=500&reader=epub&mode=${mode}`);
  await panel.getByRole("textbox", { name: "Message Assistant", exact: true }).fill("Can you get me a good quote from the gate of the feral gods please");
  await panel.getByRole("button", { name: "Send question", exact: true }).click();
  await expect(panel.getByText("Read about The Gate of the Feral Gods")).toBeVisible();
  await page.screenshot({ path: `${shots}/steps-live-${mode}-${info.project.name}.png` });
  await expect(panel.getByRole("button", { name: /Looked through your library · 4 steps/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/steps-done-${mode}-${info.project.name}.png` });
  await panel.getByRole("button", { name: /Looked through your library · 4 steps/ }).click();
  await page.screenshot({ path: `${shots}/steps-open-${mode}-${info.project.name}.png` });
  await panel.getByRole("link", { name: "Matt Dinniman, The Gate of the Feral Gods" }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${shots}/steps-reader-${mode}-${info.project.name}.png` });
});

for (const mode of ["dark", "light"] as const) test(`thread work filter ${mode}`, async ({ page }, info) => {
  test.skip(info.project.name !== "wide");
  await page.emulateMedia({ colorScheme: mode });
  await page.goto(`/?thread-works=1&cover=bright&theme=leaflogue&mode=${mode}#/threads/737b142b-13a4-424c-a909-55901c759eff`);
  const works = page.getByRole("list", { name: "Show quotes from one work" });
  await works.waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/thread-all-${mode}.png` });
  await works.getByRole("button", { name: "Jonathan Strange & Mr Norrell, 2 quotes" }).click();
  await expect(page.locator("ol blockquote")).toHaveCount(2);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/thread-one-${mode}.png` });
  await works.getByRole("button", { name: "Jonathan Strange & Mr Norrell, 2 quotes" }).click();
  await expect(page.locator("ol blockquote")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Open in Piranesi" }).first()).toBeVisible();
});

test("reader problem is a toast", async ({ page }, info) => {
  test.skip(info.project.name !== "wide");
  const panel = await openAssistant(page, `?ai-steps=1&ai-step-ms=50&reader=epub&mode=dark`);
  await panel.getByRole("textbox", { name: "Message Assistant", exact: true }).fill("quote");
  await panel.getByRole("button", { name: "Send question", exact: true }).click();
  await panel.getByRole("link", { name: "Matt Dinniman, The Gate of the Feral Gods" }).click();
  await expect(page.getByRole("status").getByText(/could not be uniquely matched/)).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Reading context" }).getByText(/could not be uniquely matched/)).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/reader-toast-dark.png` });
});
