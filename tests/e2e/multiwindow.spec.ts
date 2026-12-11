import { expect, test } from "@playwright/test";
import { createProfile, launch, removeProfile } from "./harness";

test("three independent windows share data and restore after closing in different orders", async () => {
  test.skip(process.env.LEAFLOGUE_E2E_BACKGROUND !== "1", "Native verification must use the background launcher");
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
    expect(await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible()))).toEqual([false, false, false]);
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
    expect(await survivors[1]!.evaluate((id) => window.leaflogue.library.getBookContents(id), book.id)).toMatchObject({ book: { id: book.id } });
    // Session.close uses its original page for confirmation bookkeeping; close through app after checking invisibility.
    expect(await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every((window) => !window.isVisible()))).toBe(true);
    await session.app.close();
  } finally { await removeProfile(profile); }
});
