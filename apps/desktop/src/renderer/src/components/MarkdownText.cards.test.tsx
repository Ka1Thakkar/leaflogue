/** @vitest-environment happy-dom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeaflogueBridge, LibraryStatistics, ThreadDetails, Work } from "@leaflogue/contracts";
import { MarkdownText } from "./MarkdownText";

const ids = {
  piranesi: "11111111-1111-4111-8111-111111111111",
  dune: "22222222-2222-4222-8222-222222222222",
  arrival: "33333333-3333-4333-8333-333333333333",
  gone: "44444444-4444-4444-8444-444444444444",
  thread: "55555555-5555-4555-8555-555555555555",
} as const;

const work = (id: string, title: string, medium: Work["medium"], extra: Partial<Work> = {}) => ({
  id, title, medium, authors: medium === "book" ? ["An Author"] : [], details: {}, highlightCount: 0,
  archived: false, createdAt: 0, updatedAt: 0, revision: 1, ...extra,
}) as unknown as Work;

const library = [
  work(ids.piranesi, "Piranesi", "book", { status: "finished", highlightCount: 12, releaseYear: 2020 } as Partial<Work>),
  work(ids.dune, "Dune", "book", { status: "reading" } as Partial<Work>),
  work(ids.arrival, "Arrival", "film", { status: "finished" } as Partial<Work>),
];

const passage = (n: number, bookId: string, bookTitle: string, text = `Quote ${n}`) => ({
  highlightId: `9999999${n}-9999-4999-8999-999999999999`, bookId, bookTitle, authors: ["An Author"], text, notes: [], addedAt: n,
});

const thread: ThreadDetails = {
  thread: { id: ids.thread, name: "Houses", passageCount: 4, createdAt: 0, updatedAt: 0, revision: 1 },
  passages: [
    passage(1, ids.piranesi, "Piranesi", "The Beauty of the House is immeasurable; its Kindness infinite. ".repeat(6)),
    passage(2, ids.dune, "Dune"),
    passage(3, ids.piranesi, "Piranesi"),
    passage(4, ids.piranesi, "Piranesi"),
  ],
} as unknown as ThreadDetails;

/** One period of one tab, with only what the stats card reads. */
const slice = (quotes: number, reflections: number, finished: readonly [string, number][], voices: readonly [string, number][] = []) => ({
  quotes, reflections, finished: finished.map(([medium, count]) => ({ medium, count })),
  voices: voices.map(([name, count]) => ({ name, roles: ["Author"], media: ["book"], quotes: count })),
});
const statistics = {
  media: {
    media: ["book", "film"], gaps: [],
    scopes: {
      all: { year: slice(1903, 42, [["book", 13], ["film", 4]], [["Matt Dinniman", 1085], ["Susanna Clarke", 292]]), all: slice(5000, 90, [["book", 60], ["film", 20]]) },
      book: { year: slice(1800, 40, [["book", 13]]), all: slice(4800, 88, [["book", 60]]) },
    },
  },
} as unknown as LibraryStatistics;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  (window as { leaflogue?: unknown }).leaflogue = {
    works: {
      getMany: vi.fn(async (wanted: readonly string[]) => library.filter((item) => wanted.includes(item.id))),
      get: vi.fn(),
    },
    threads: { get: vi.fn(async (id: string) => id === ids.thread ? thread : undefined) },
    covers: { resolve: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined) },
    statistics: { get: vi.fn(async () => statistics) },
  } as unknown as LeaflogueBridge;
});
afterEach(() => { delete (window as { leaflogue?: unknown }).leaflogue; });

async function render(text: string): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<MarkdownText text={text} />); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return container;
}

const link = (title: string, kind: "work" | "thread", id: string) => `[${title}](leaflogue://${kind}/${id})`;

describe("works and threads in the Assistant's replies", () => {
  it("shows a work on a line of its own as its card, from the library rather than the link", async () => {
    const container = await render(`Here it is:\n\n${link("Piranesi (the novel)", "work", ids.piranesi)}\n\nYou kept twelve quotes.`);
    const card = container.querySelector("article")!;
    expect(card.getAttribute("aria-label")).toBe("Piranesi");
    expect(card.querySelector("h4")?.textContent).toBe("Piranesi");
    // In the medium's own words, as a fact under the title, not a pill: a finished book is "Read".
    expect([...card.querySelectorAll("p > span")].map((fact) => fact.textContent)).toEqual(["Read", "12 quotes"]);
    expect(card.textContent).toContain("12 quotes");
    expect(card.querySelector("a[aria-label='Open Piranesi']")?.getAttribute("href")).toBe(`#/works/${ids.piranesi}`);
    expect([...container.querySelectorAll(":scope > div > p")].map((line) => line.textContent)).toEqual(["Here it is:", "You kept twelve quotes."]);
  });

  it("makes works on lines one after another one list, and a list of mixed media a shelf", async () => {
    const books = await render([link("Piranesi", "work", ids.piranesi), link("Dune", "work", ids.dune)].join("\n"));
    expect([...books.querySelectorAll("ul a")].map((row) => row.getAttribute("href"))).toEqual([`#/works/${ids.piranesi}`, `#/works/${ids.dune}`]);
    expect(books.textContent).toContain("2 books");

    const mixed = await render(`- ${link("Piranesi", "work", ids.piranesi)}\n- ${link("Arrival", "work", ids.arrival)}`);
    expect(mixed.querySelectorAll("li a b").length).toBe(2);
    expect(mixed.textContent).toContain("2 works");
    expect(mixed.textContent).toContain("Watched");
  });

  it("blends the covers of a list's first works across its top, skipping a work with none", async () => {
    const covered = (id: string, title: string) => work(id, title, "book", { coverUrl: `https://covers.test/${title}.jpg` } as Partial<Work>);
    const extra = ["55555555-5555-4555-8555-55555555555a", "55555555-5555-4555-8555-55555555555b", "55555555-5555-4555-8555-55555555555c", "55555555-5555-4555-8555-55555555555d"];
    library.push(covered(extra[0]!, "One"), work(extra[1]!, "Bare", "book"), covered(extra[2]!, "Three"), covered(extra[3]!, "Four"));
    const resolve = vi.fn(async (url: string) => ({ url: url.replace("https://covers.test/", "leaflogue://cover/") }));
    (window.leaflogue as unknown as { covers: { resolve: typeof resolve } }).covers.resolve = resolve;
    // Covers load once on screen; without an observer they count as on screen at once.
    vi.stubGlobal("IntersectionObserver", undefined);
    try {
      const container = await render([extra[0]!, extra[1]!, extra[2]!, extra[3]!, ids.dune].map((id) => link("A book", "work", id)).join("\n"));
      await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
      const card = container.querySelector<HTMLElement>(".ll-art-wash")!;
      expect(card.hasAttribute("data-art")).toBe(true);
      // The first four rows give the band; the one with no cover leaves it to the other three, in order.
      expect(card.style.getPropertyValue("--art")).toBe(["One", "Three", "Four"].map((name) => `url("leaflogue://cover/${name}.jpg")`).join(", "));
      expect(card.style.getPropertyValue("--art-position")).toBe("0% 0, 50% 0, 100% 0");
    } finally {
      library.splice(3);
      vi.unstubAllGlobals();
    }
  });

  it("says when a work the Assistant named is no longer there", async () => {
    const container = await render(link("Lost Book", "work", ids.gone));
    expect(container.textContent).toContain("Lost Book");
    expect(container.textContent).toContain("No longer in your library");
    expect(container.querySelector("article")).toBeNull();
  });

  it("keeps a work named inside a sentence as a link to its page", async () => {
    const container = await render(`I liked ${link("Dune", "work", ids.dune)} more.`);
    expect(container.querySelector("article")).toBeNull();
    expect(container.querySelector("p a")?.getAttribute("href")).toBe(`#/works/${ids.dune}`);
  });

  it("shows a thread's first quotes, each with its source, and filters them by work", async () => {
    const container = await render(link("Houses", "thread", ids.thread));
    const card = container.querySelector("article")!;
    expect(card.getAttribute("aria-label")).toBe("Thread: Houses");
    expect(card.textContent).toContain("4 quotes · from 2 works");
    const quotes = () => [...card.querySelectorAll("ol > li")];
    expect(quotes()).toHaveLength(2);
    expect(quotes()[1]?.querySelector("strong")?.textContent).toBe("Dune");

    // A long quote shows its start, with the rest a click away.
    const showAll = [...card.querySelectorAll("button")].find((button) => button.textContent === "Show all")!;
    expect(quotes()[0]?.querySelector("[data-clipped]")).not.toBeNull();
    await act(async () => { showAll.click(); });
    expect(quotes()[0]?.querySelector("[data-clipped]")).toBeNull();

    const onlyDune = card.querySelector<HTMLButtonElement>("button[aria-label='Only quotes from Dune']")!;
    await act(async () => { onlyDune.click(); });
    expect(onlyDune.getAttribute("aria-pressed")).toBe("true");
    expect(quotes().map((quote) => quote.querySelector("strong")?.textContent)).toEqual(["Dune"]);
    await act(async () => { onlyDune.click(); });

    const more = [...card.querySelectorAll("button")].find((button) => button.textContent?.startsWith("2 more quotes"))!;
    await act(async () => { more.click(); });
    expect(quotes()).toHaveLength(4);
  });
});

describe("statistics in the Assistant's replies", () => {
  it("draws the card from the library's own figures, never from numbers the reply wrote", async () => {
    const container = await render("You kept a lot this year.\n\n[Statistics: 99 quotes, 99 finished](leaflogue://stats/year)\n\nMost of it was in July.");
    const card = container.querySelector("article")!;
    expect(card.getAttribute("aria-label")).toBe("Statistics, this year");
    const tiles = [...card.querySelectorAll("dl > div")].map((tile) => [tile.querySelector("dt")?.textContent, tile.querySelector("dd")?.textContent]);
    expect(tiles).toEqual([["Quotes", "1,903"], ["Reflections", "42"], ["Finished", "17"]]);
    expect(card.textContent).not.toContain("99");
    // Finished works by medium, each counted in its medium's own words, then who was quoted most.
    const finished = card.querySelector("ul[aria-label='Finished, by medium']")!;
    expect([...finished.querySelectorAll("li")].map((row) => row.getAttribute("aria-label"))).toEqual(["13 books finished", "4 films watched"]);
    expect([...card.querySelectorAll("ul[aria-label='Who you quoted most'] li")].map((row) => row.textContent)).toEqual(["Matt Dinniman1,085", "Susanna Clarke292"]);
    expect(card.querySelector("a[aria-label='Open Statistics']")?.getAttribute("href")).toBe("#/statistics");
    expect([...container.querySelectorAll(":scope > div > p")].map((line) => line.textContent)).toEqual(["You kept a lot this year.", "Most of it was in July."]);
  });

  it("counts one medium for all time, and says when the figures can't be read", async () => {
    const books = await render("[Statistics](leaflogue://stats/all/book)");
    expect(books.querySelector("article")?.getAttribute("aria-label")).toBe("Statistics, books, all time");
    expect(books.querySelector("dl")?.textContent).toContain("4,800");

    (window.leaflogue.statistics.get as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("no"));
    const failed = await render("[Statistics](leaflogue://stats/year)");
    expect(failed.querySelector("article")).toBeNull();
    expect(failed.textContent).toContain("Statistics aren't available");
  });

  it("keeps a statistics link inside a sentence as a link to the Statistics page", async () => {
    const container = await render("See [your statistics](leaflogue://stats/year) for more.");
    expect(container.querySelector("article")).toBeNull();
    expect(container.querySelector("p a")?.getAttribute("href")).toBe("#/statistics");
  });
});

describe("recommendations in the Assistant's replies", () => {
  const pick = (title: string, id: string, why: string) => `${link(title, "work", id)} — ${why}`;

  it("lists picks from the library with their cover, maker, reason and an open action", async () => {
    const container = await render(`Two you haven't finished:\n\n${pick("Dune", ids.dune, "Another *desert* of rules and ritual.")}\n${pick("Arrival", ids.arrival, "Language that changes how time feels.")}`);
    const picks = container.querySelector("ul[aria-label='Picks from your library']")!;
    const rows = [...picks.querySelectorAll(":scope > li")];
    expect(rows.map((row) => row.querySelector("b")?.textContent)).toEqual(["Dune", "Arrival"]);
    expect(rows[0]!.querySelector("small")?.textContent).toBe("An Author");
    expect(rows.map((row) => row.querySelector("[data-why]")?.textContent)).toEqual(["Another desert of rules and ritual.", "Language that changes how time feels."]);
    expect(rows[1]!.querySelector("a[aria-label='Open Arrival']")?.getAttribute("href")).toBe(`#/works/${ids.arrival}`);
    expect(rows[0]!.querySelector("[data-thumb]")?.getAttribute("aria-hidden")).toBe("true");
    // Picks wash their covers across the top, as a list of works does.
    expect(picks.closest(".ll-art-wash")).not.toBeNull();
  });

  it("shows works whose only reason is their maker as a list of works, not picks", async () => {
    const container = await render(`Reading now:\n\n${pick("Dune", ids.dune, "An Author")}\n${pick("Piranesi", ids.piranesi, "by An Author.")}`);
    expect(container.querySelector("ul[aria-label='Picks from your library']")).toBeNull();
    expect(container.querySelector("[data-why]")).toBeNull();
    expect([...container.querySelectorAll(".ll-art-wash li b")].map((title) => title.textContent)).toEqual(["Dune", "Piranesi"]);
    expect(container.textContent).toContain("2 books");
  });

  it("leaves out a work that isn't in the library, so nothing invented shows as a pick", async () => {
    const container = await render(`- ${pick("Dune", ids.dune, "Unfinished.")}\n- ${pick("Invented Book", ids.gone, "Made up.")}`);
    const rows = [...container.querySelectorAll("ul[aria-label='Picks from your library'] > li")];
    expect(rows.map((row) => row.querySelector("b")?.textContent)).toEqual(["Dune"]);
    expect(container.textContent).not.toContain("Invented Book");

    const none = await render(pick("Invented Book", ids.gone, "Made up."));
    expect(none.querySelector("ul[aria-label='Picks from your library']")).toBeNull();
    expect(none.textContent).toContain("No longer in your library");
  });

  it("keeps a work and a dash in the middle of a sentence as words", async () => {
    const container = await render(`I liked ${link("Dune", "work", ids.dune)} — a lot.`);
    expect(container.querySelector("ul")).toBeNull();
    expect(container.querySelector("p a")?.getAttribute("href")).toBe(`#/works/${ids.dune}`);
  });
});
