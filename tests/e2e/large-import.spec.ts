import { expect, test } from "@playwright/test";
import { writeLargeKindleClippings } from "./fixtures";
import { createProfile, launch, removeProfile } from "./harness";
import { importFile, openImport } from "./steps";

const BOOKS = 20;
const HIGHLIGHTS = 4_000;
const file = { fileLabel: /My Clippings\.txt \(Kindle My Clippings\.txt\)/u, books: BOOKS, annotations: HIGHLIGHTS, sourceName: "Old Kindle", titles: ["Harbour Volume 1 (Tomas Reyes)"] };

test("a large import is saved whole and is there straight away", async () => {
  const profile = createProfile();
  try {
    const session = await launch(profile);
    await session.page.getByRole("button", { name: "Set up later" }).click();
    const path = writeLargeKindleClippings(profile.files, BOOKS, HIGHLIGHTS / BOOKS);
    const receipt = await importFile(session, path, file);
    expect(receipt).toContain(`${HIGHLIGHTS.toLocaleString("en")} added`);

    // The window's own library connection sees what the worker saved.
    const saved = await session.page.evaluate(async () => {
      const books = await window.leaflogue.library.listBooks();
      const contents = await Promise.all(books.map(({ id }) => window.leaflogue.library.getBookContents(id)));
      return { books: books.length, highlights: contents.reduce((total, book) => total + (book?.highlights.length ?? 0), 0) };
    });
    expect(saved).toEqual({ books: BOOKS, highlights: HIGHLIGHTS });

    // And it can still write, with the worker's connection gone.
    await session.page.evaluate(() => window.leaflogue.library.createBook({ title: "Added afterwards", authors: [] }));

    const review = await openImport(session.page);
    await session.chooseFile(path);
    await review.getByRole("button", { name: /^Choose file$/u }).click();
    await review.getByRole("button", { name: "Import highlights and reflections", exact: true }).click();
    await expect(review.getByRole("status")).toContainText("0 added, 0 updated");
    await session.close();
  } finally { await removeProfile(profile); }
});

test("quitting while a large import is being saved keeps the whole import", async () => {
  const profile = createProfile();
  try {
    let session = await launch(profile);
    await session.page.getByRole("button", { name: "Set up later" }).click();
    const review = await openImport(session.page);
    await session.chooseFile(writeLargeKindleClippings(profile.files, BOOKS, HIGHLIGHTS / BOOKS));
    await review.getByRole("button", { name: /^Choose file$/u }).click();
    await review.getByLabel("Name this source").fill("Old Kindle");
    const closed = session.app.waitForEvent("close");
    await review.getByRole("button", { name: "Import highlights and reflections", exact: true }).click();
    await session.app.evaluate(({ app }) => { app.quit(); }).catch(() => undefined);
    await closed;

    session = await launch(profile);
    const highlights = await session.page.evaluate(async () => {
      const books = await window.leaflogue.library.listBooks();
      const contents = await Promise.all(books.map(({ id }) => window.leaflogue.library.getBookContents(id)));
      return contents.reduce((total, book) => total + (book?.highlights.length ?? 0), 0);
    });
    expect(highlights).toBe(HIGHLIGHTS);
    await session.close();
  } finally { await removeProfile(profile); }
});
