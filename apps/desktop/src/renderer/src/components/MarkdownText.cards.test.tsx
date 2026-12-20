/** @vitest-environment happy-dom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeaflogueBridge, ThreadDetails, Work } from "@leaflogue/contracts";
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

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  (window as { leaflogue?: unknown }).leaflogue = {
    works: {
      getMany: vi.fn(async (wanted: readonly string[]) => library.filter((item) => wanted.includes(item.id))),
      get: vi.fn(),
    },
    threads: { get: vi.fn(async (id: string) => id === ids.thread ? thread : undefined) },
    covers: { resolve: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined) },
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
    // In the medium's own words: a finished book is "Read".
    expect(card.querySelector("h4")?.previousElementSibling?.textContent).toBe("Read");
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
