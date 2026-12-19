import type { LeaflogueBridge } from "@leaflogue/contracts";
import { expect, test, type Page } from "@playwright/test";

test("three browser tabs share durable data while preserving drafts and native links", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByRole("status").filter({ hasText: "Saved online" })).toBeVisible();
  // Its own title each attempt: a retry runs against the same server, where the last attempt's book remains.
  const title = `Three web destinations ${crypto.randomUUID().slice(0, 8)}`;
  const book = await page.evaluate((title) => (window as unknown as { leaflogue: LeaflogueBridge }).leaflogue.library.createBook({ title, authors: [] }), title);
  await page.goto(`/#/library/${book.id}`);
  await expect(page.getByRole("heading", { level: 1, name: book.title })).toBeVisible();
  const second = await context.newPage(); await second.goto(`/#/library/${book.id}`);
  await expect(second.getByRole("heading", { level: 1, name: book.title })).toBeVisible();
  const third = await context.newPage(); await third.goto("/");
  await expect(third.getByRole("link", { name: `Open ${book.title}`, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Write reflection", exact: true }).click();
  await page.getByRole("textbox", { name: "Your reflection" }).fill("Keep this independent web draft");
  await page.evaluate(() => { (window as unknown as { __changes: number }).__changes = 0; (window as unknown as { leaflogue: LeaflogueBridge }).leaflogue.changes!.onChanged(() => { (window as unknown as { __changes: number }).__changes++; }); });
  await second.evaluate((id) => (window as unknown as { leaflogue: LeaflogueBridge }).leaflogue.library.createHighlight({ bookId: id, text: "A change from another tab" }), book.id);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __changes: number }).__changes)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(async (id) => (await (window as unknown as { leaflogue: LeaflogueBridge }).leaflogue.library.getBookContents(id))?.highlights.length, book.id)).toBe(1);
  await expect(page.getByRole("article").filter({ hasText: "A change from another tab" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Your reflection" })).toHaveValue("Keep this independent web draft");
  await third.goto("/#/threads");
  expect(new URL(page.url()).hash).toBe(`#/library/${book.id}`);
  // The app must leave the browser's window/tab shortcuts alone.
  expect(await page.evaluate(() => ["n", "t"].map((key) => {
    const event = new KeyboardEvent("keydown", { key, metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(event); return event.defaultPrevented;
  }))).toEqual([false, false]);
  // Ordinary links keep the browser's own new-tab behaviour.
  await second.goto("/");
  // The library re-renders as it loads, and a click on a link being replaced opens nothing; click again
  // until a tab opens. An app that swallowed modified clicks would fail every time.
  let linked: Page | undefined;
  await expect(async () => {
    const newTab = context.waitForEvent("page", { timeout: 5_000 });
    await second.getByRole("link", { name: `Open ${book.title}`, exact: true }).click({ modifiers: ["ControlOrMeta"] });
    linked = await newTab;
  }).toPass({ timeout: 20_000 });
  if (!linked) throw new Error("No tab opened");
  await linked.waitForLoadState();
  expect(new URL(linked.url()).hash).toBe(`#/library/${book.id}`);
  await linked.close();
  await page.reload();
  await page.getByRole("button", { name: "Write reflection", exact: true }).click();
  await page.getByRole("button", { name: /Recover draft 1/ }).click();
  await expect(page.getByRole("textbox", { name: "Your reflection" })).toHaveValue("Keep this independent web draft");
  await second.goto(`/#/library/${book.id}?reader=1&edition=${"a".repeat(64)}&chapter=0&paragraph=0&offset=0`);
  await expect(second.getByRole("status").filter({ hasText: "does not store or deliver EPUB/PDF files" })).toBeVisible();
  await second.close();
  await expect(page.getByRole("textbox", { name: "Your reflection" })).toHaveValue("Keep this independent web draft");
});
