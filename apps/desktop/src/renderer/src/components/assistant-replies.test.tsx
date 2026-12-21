/** @vitest-environment happy-dom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeaflogueBridge, Work } from "@leaflogue/contracts";
import { citeQuotes, linkCards, type CitedQuote, type NamedCard } from "@leaflogue/library-tools";
import { MarkdownText } from "./MarkdownText";

/**
 * Replies models really wrote, taken whole through what the app does with
 * them: quotes cited, [[Title]] names linked, then drawn as cards. When a
 * model writes something new that shows badly, its reply goes here.
 */

const book = (n: number, title: string, author: string): Work => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, medium: "book", title, authors: [author], details: {}, highlightCount: 0,
  archived: false, createdAt: 0, updatedAt: 0, revision: 1, coverUrl: `https://covers.test/${n}.jpg`,
}) as unknown as Work;

const library = [
  book(1, "Empire of Silence", "Christopher Ruocchio"),
  book(2, "Red Rising", "Pierce Brown"),
  book(3, "Dungeon Crawler Carl", "Matt Dinniman"),
  book(4, "Carl’s Doomsday Scenario", "Matt Dinniman"),
  book(5, "The Dungeon Anarchist’s Cookbook", "Matt Dinniman"),
  book(6, "The Gate of the Feral Gods", "Matt Dinniman"),
];
/** What list_works noted for the reply, as the tools do. */
const listed: NamedCard[] = library.map((work) => ({ title: work.title, link: `leaflogue://work/${work.id}`, medium: "book", kind: "Book" }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  (window as { leaflogue?: unknown }).leaflogue = {
    works: { getMany: vi.fn(async (wanted: readonly string[]) => library.filter((item) => wanted.includes(item.id))), get: vi.fn() },
    covers: { resolve: vi.fn(async (url: string) => ({ url: url.replace("https://covers.test/", "leaflogue://cover/") })), cancel: vi.fn(async () => undefined) },
    library: { getBookContents: vi.fn(async () => undefined) },
  } as unknown as LeaflogueBridge;
  // Covers load once on screen; without an observer they count as on screen at once.
  vi.stubGlobal("IntersectionObserver", undefined);
});
afterEach(() => {
  delete (window as { leaflogue?: unknown }).leaflogue;
  vi.unstubAllGlobals();
});

/** A reply as the app shows it: cited, linked, rendered, with its covers read. */
async function shown(reply: string, cards: readonly NamedCard[], quotes: readonly CitedQuote[] = []): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<MarkdownText text={linkCards(citeQuotes(reply, quotes), cards)} />); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return container;
}

describe("replies models wrote", () => {
  // A real reply, 20 Dec: "Can you list things I have been consuming across media". It gave each
  // work its author as a reason, which drew picks with the author twice.
  const sonnetAcrossMedia = [
    "Your library covers books, a show, a game and a lot of music. I found no films. The overall list is longer than the first page I read, so some songs may be missing.",
    "",
    "**Books**",
    "",
    "Reading now:",
    "",
    "[[Empire of Silence]] — Christopher Ruocchio",
    "[[Red Rising]] — Pierce Brown",
    "",
    "Finished:",
    "",
    "[[Dungeon Crawler Carl]] — Matt Dinniman",
    "[[Carl's Doomsday Scenario]] — Matt Dinniman",
    "[[The Dungeon Anarchist's Cookbook]] — Matt Dinniman",
    "[[The Gate of the Feral Gods]] — Matt Dinniman",
  ].join("\n");

  it("shows works listed with their author as lists of works, washed, the author once", async () => {
    const container = await shown(sonnetAcrossMedia, listed);
    // Straight apostrophes find the library's curly ones, and nothing is left as [[…]].
    expect(container.textContent).not.toContain("[[");
    expect(container.querySelector("ul[aria-label='Picks from your library']")).toBeNull();
    const lists = [...container.querySelectorAll<HTMLElement>(".ll-art-wash")];
    expect(lists.map((list) => [...list.querySelectorAll("li b")].map((title) => title.textContent))).toEqual([
      ["Empire of Silence", "Red Rising"],
      ["Dungeon Crawler Carl", "Carl’s Doomsday Scenario", "The Dungeon Anarchist’s Cookbook", "The Gate of the Feral Gods"],
    ]);
    expect(lists.every((list) => list.hasAttribute("data-art"))).toBe(true);
    // Each row is its title and its author, once: no reason repeating the author.
    expect(container.querySelector("[data-why]")).toBeNull();
    expect([...lists[0]!.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["Empire of SilenceChristopher Ruocchio", "Red RisingPierce Brown"]);
  });
});
