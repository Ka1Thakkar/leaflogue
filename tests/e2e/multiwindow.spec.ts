import { expect, test } from "@playwright/test";
import { createProfile, launch, removeProfile } from "./harness";

test("three independent windows share data and restore after closing in different orders", async () => {
  // The background launcher keeps windows off screen on a workstation; CI shows them under a virtual display.
  const shown = process.env.LEAFLOGUE_E2E_BACKGROUND !== "1";
  const profile = createProfile();
  try {
    let session = await launch(profile);
    const first = session.page;
    await first.getByRole("button", { name: "Set up later" }).click();
    const book = await first.evaluate(() => window.leaflogue.library.createBook({ title: "Three windows", authors: [] }));
    await first.evaluate((id) => { location.hash = `#/library/${id}`; }, book.id);
    await expect(first.getByRole("heading", { level: 1, name: book.title })).toBeVisible();
    const secondPromise = session.app.waitForEvent("window");
    await first.evaluate((id) => window.leaflogue.windows!.open(`#/library/${id}`), book.id);
    const second = await secondPromise;
    await expect(second.getByRole("heading", { level: 1, name: book.title })).toBeVisible();
    const thirdPromise = session.app.waitForEvent("window");
    await second.evaluate(() => window.leaflogue.windows!.open("#/library"));
    const third = await thirdPromise;
    await expect.poll(() => session.app.windows().length).toBe(3);
    await expect(third.getByRole("link", { name: `Open ${book.title}`, exact: true })).toBeVisible();
    await expect.poll(() => session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible()))).toEqual([shown, shown, shown]);
    // A draft remains open while another window writes the shared book.
    await second.getByRole("button", { name: "Write reflection", exact: true }).first().click();
    await second.getByRole("textbox", { name: "Your reflection" }).fill("Independent draft in window two");
    await first.evaluate((id) => window.leaflogue.library.createHighlight({ bookId: id, text: "Shared across all windows" }), book.id);
    await expect(second.getByRole("textbox", { name: "Your reflection" })).toHaveValue("Independent draft in window two");
    await expect(second.getByRole("article").filter({ hasText: "Shared across all windows" })).toBeVisible();
    await third.evaluate(() => { location.hash = "#/threads"; });
    expect(await first.evaluate(() => location.hash)).toBe(`#/library/${book.id}`);
    await first.evaluate(() => window.leaflogue.windows!.restoration(true));
    // Close the middle window; original and third remain usable.
    await second.close();
    await expect.poll(() => session.app.windows().length).toBe(2);
    const reopenedPromise = session.app.waitForEvent("window");
    await third.evaluate(() => window.leaflogue.windows!.reopen());
    const reopened = await reopenedPromise;
    await expect(reopened.getByRole("heading", { level: 1, name: book.title })).toBeVisible();
    await session.close();
    session = await launch(profile);
    await expect.poll(() => session.app.windows().length).toBe(3);
    const destinations = await Promise.all(session.app.windows().map((page) => page.evaluate(() => location.hash)));
    expect(destinations.filter((hash) => hash === `#/library/${book.id}`)).toHaveLength(2);
    expect(destinations).toContain("#/threads");
    // Close the original restored window and verify surviving subscriber writes still propagate.
    const original = session.page;
    await original.close();
    const survivors = session.app.windows();
    await survivors[0]!.evaluate((id) => window.leaflogue.library.createNote({ bookId: id, markdown: "After original close" }), book.id);
    await expect.poll(async () => (await survivors[1]!.evaluate((id) => window.leaflogue.library.getBookContents(id), book.id))?.standaloneNotes.map((note) => note.markdown)).toContain("After original close");
    // The surviving window showing this book hears the change and shows the new reflection.
    const showing = (await Promise.all(survivors.map(async (page) => [page, await page.evaluate(() => location.hash)] as const))).find(([, hash]) => hash === `#/library/${book.id}`)![0];
    await expect(showing.getByText("After original close")).toBeVisible();
    // Session.close uses its original page for confirmation bookkeeping, which this test closed; close through the app.
    await session.app.close();
  } finally { await removeProfile(profile); }
});

test("pops the side reader out into a window that shows only the panel", async () => {
  const profile = createProfile();
  try {
    const session = await launch(profile);
    const page = session.page;
    await page.getByRole("button", { name: "Set up later" }).click();
    const book = await page.evaluate(() => window.leaflogue.library.createBook({ title: "Popped reader", authors: [] }));
    await page.evaluate((id) => { location.hash = `#/library/${id}?reader=1`; }, book.id);
    const panel = page.getByRole("complementary", { name: "Reading context" });
    await expect(panel.getByRole("tab", { name: "Reader", exact: true })).toHaveAttribute("aria-selected", "true");
    const popped = session.app.waitForEvent("window");
    await panel.getByRole("button", { name: "Open reader in new window" }).click();
    const reader = await popped;
    // This window shows the panel and nothing else: no sidebar, no page, no way to split or close the panel.
    const own = reader.getByRole("complementary", { name: "Reading context" });
    await expect(own.getByRole("tab", { name: "Reader", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(reader.getByRole("navigation", { name: "Main navigation" })).toBeHidden();
    await expect(reader.getByRole("heading", { level: 1, name: book.title })).toBeHidden();
    await expect(own.getByRole("button", { name: /Expand context panel|Restore split view|Close context panel|Open reader in new window/u })).toHaveCount(0);
    expect(await reader.evaluate(() => window.innerWidth)).toBeLessThan(900);
    // The window it came from goes back to the book page alone.
    await expect(panel).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: book.title })).toBeVisible();
    await session.app.close();
  } finally { await removeProfile(profile); }
});
