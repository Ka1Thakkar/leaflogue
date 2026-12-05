import { expect, test } from "@playwright/test";
import { createProfile, launch, removeProfile } from "./harness";

/**
 * A show's episodes through the built app: added from TVmaze (answered by
 * a stub in the main process, so nothing leaves the machine), ticked off as
 * watched with the show following, and their quotes gathered on the show's
 * page.
 */
test("adds a show's episodes from TVmaze, tracks them watched and gathers their quotes", async () => {
  const profile = createProfile();
  try {
    const session = await launch(profile);
    const { page } = session;
    await session.app.evaluate(() => {
      const episodes = [
        { id: 1, name: "The Green Seat", season: 1, number: 1, type: "regular", airdate: "2005-10-22", runtime: 25 },
        { id: 2, name: "The Light of the Eyelid", season: 1, number: 2, type: "regular", airdate: "2005-10-29", runtime: 25 },
        { id: 3, name: "Drops of Bells", season: 1, number: null, type: "significant_special", airdate: "2005-12-31", runtime: 47 },
      ];
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url === "https://api.tvmaze.com/search/shows?q=Mushishi") {
          return new Response(JSON.stringify([
            { score: 1, show: { id: 3521, name: "Mushishi", premiered: "2005-10-22", network: { name: "Fuji TV" } } },
            { score: 0.5, show: { id: 7001, name: "Mushishi Zoku Shou", premiered: "2014-04-05", network: null } },
          ]), { status: 200 });
        }
        if (url === "https://api.tvmaze.com/shows/3521/episodes?specials=1") return new Response(JSON.stringify(episodes), { status: 200 });
        throw new Error(`Unexpected request ${url}`);
      };
    });
    await page.getByRole("button", { name: "Set up later" }).click();
    const show = await page.evaluate(() => window.leaflogue.works.create({ medium: "show", title: "Mushishi", releaseYear: 2005 }));
    await page.evaluate((id) => { location.hash = `#/works/${id}`; }, show.id);
    const panel = page.getByRole("region", { name: "Episodes" });

    await test.step("find the show on TVmaze, confirm it, and add its episodes once", async () => {
      for (const expected of [/Added 3 episodes from TVmaze/u, /No new episodes on TVmaze/u]) {
        await panel.getByRole("button", { name: "Add from TVmaze" }).click();
        const dialog = page.getByRole("dialog", { name: "Add episodes of Mushishi from TVmaze" });
        await dialog.getByRole("button", { name: "Find on TVmaze" }).click();
        // The likely match is chosen, but nothing is added until the reader confirms.
        await expect(dialog.getByRole("radio", { name: /^Mushishi 2005 · Fuji TV/u })).toBeChecked();
        await dialog.getByRole("button", { name: "Add episodes" }).click();
        await expect(panel.getByRole("status")).toHaveText(expected);
      }
      await expect(panel.getByRole("link", { name: /The Light of the Eyelid/u })).toBeVisible();
      await expect(panel.getByRole("heading", { name: "Specials" })).toBeVisible();
      await expect(panel.getByText("0 of 3 watched")).toBeVisible();
    });

    await test.step("watching episodes starts the show, and the last one finishes it", async () => {
      // The box follows the saved status, so it changes once the save lands.
      const tick = async (name: string, watched: boolean) => {
        const box = panel.getByRole("checkbox", { name });
        await box.click();
        await expect(box).toBeChecked({ checked: watched });
      };
      await tick("Watched S1·E1 The Green Seat", true);
      await expect(panel.getByText("1 of 3 watched")).toBeVisible();
      await expect(page.locator("[data-details]").getByRole("combobox", { name: "Status" })).toHaveText(/Watching/u);
      await tick("Watched S1·E2 The Light of the Eyelid", true);
      await tick("Watched Special 1 Drops of Bells", true);
      await expect(page.locator("[data-details]").getByRole("combobox", { name: "Status" })).toHaveText(/Watched/u);
      // Unticking an episode never moves the show back.
      await tick("Watched Special 1 Drops of Bells", false);
      await expect(panel.getByText("2 of 3 watched")).toBeVisible();
      await expect(page.locator("[data-details]").getByRole("combobox", { name: "Status" })).toHaveText(/Watched/u);
      const history = await page.evaluate(async (id) => (await window.leaflogue.library.listReadingStatusHistory(id)).events.map(({ status, source }) => `${status}:${source}`), show.id);
      expect(history).toEqual(["finished:reader", "reading:reader"]);
    });

    await test.step("an episode's quotes show on the show's page, marked with the episode", async () => {
      await page.evaluate(async (id) => {
        const links = await window.leaflogue.works.listLinks(id);
        const first = links.items.find((link) => link.season === 1 && link.number === 1)!;
        await window.leaflogue.library.createHighlight({ bookId: first.toWorkId, text: "A line from the first episode." });
      }, show.id);
      // Opening the show's page again reads its writing afresh.
      await page.evaluate(() => { location.hash = "#/library"; });
      await page.evaluate((id) => { location.hash = `#/works/${id}`; }, show.id);
      const writing = page.getByRole("region", { name: "Quotes and reflections" });
      await expect(writing.getByRole("tab", { name: "Quotes 1" })).toBeVisible();
      await expect(writing.getByText("A line from the first episode.")).toBeVisible();
      await expect(writing.getByRole("link", { name: "S1·E1 · The Green Seat" })).toBeVisible();
      // The quote still belongs to the episode, not the show.
      expect(await page.evaluate(async (id) => (await window.leaflogue.works.get(id))!.highlightCount, show.id)).toBe(0);
    });
    await session.close();
  } finally { await removeProfile(profile); }
});
