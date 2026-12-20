/** @vitest-environment happy-dom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { MarkdownText } from "./MarkdownText";

async function render(text: string): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<MarkdownText text={text} />); });
  return container;
}

const citationOf = (container: HTMLElement) => container.querySelector("blockquote .ui-quote-citation");

describe("quotes in the Assistant's replies", () => {
  it("sets a quote's source apart from its words, with the title in bold", async () => {
    const container = await render("Two quotes:\n\n> \"But I am no Gold. I am a Red.\"\n>\n> — Red Rising · Pierce Brown");
    const quote = container.querySelector("blockquote")!;
    expect(quote.querySelector("p:not(.ui-quote-citation)")?.textContent).toBe("\"But I am no Gold. I am a Red.\"");
    expect(citationOf(container)?.textContent).toBe("Red Rising · Pierce Brown");
    expect(citationOf(container)?.querySelector("strong")?.textContent).toBe("Red Rising");
  });

  it("turns the link to the quote's place into an Open at the end of the source", async () => {
    const link = "leaflogue://read/11111111-1111-4111-8111-111111111111?highlight=22222222-2222-4222-8222-222222222222";
    const container = await render(`> "But I am no Gold."\n>\n> — [Red Rising · Pierce Brown](${link})`);
    const citation = citationOf(container)!;
    expect(citation.querySelector(".ui-quote-source")?.textContent).toBe("Red Rising · Pierce Brown");
    // Without a reader to open (as here, and on the web), there is nothing to offer.
    expect(citation.textContent).not.toContain("Open");
  });

  it("draws a cited quote's source from the library: cover, title, maker, readable place and a way to it", async () => {
    const work = { id: "11111111-1111-4111-8111-111111111111", medium: "book", title: "Red Rising", authors: ["Pierce Brown"] };
    const quote = { id: "22222222-2222-4222-8222-222222222222", bookId: work.id, text: "But I am no Gold.", sourceLocation: "Chapter 4" };
    const was = window.leaflogue;
    Object.assign(window, { leaflogue: {
      works: { get: () => Promise.resolve(work), getMany: () => Promise.resolve([work]) },
      library: { getBookContents: () => Promise.resolve({ book: work, highlights: [quote], standaloneNotes: [] }) },
    } });
    try {
      const container = await render(`> "But I am no Gold."\n>\n> — [Red Rising · Pierce B.](leaflogue://quote/${work.id}/${quote.id})`);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      const citation = citationOf(container)!;
      expect(citation.querySelector(".ui-quote-source")?.textContent).toBe("Red Rising · Pierce Brown · Chapter 4");
      expect(citation.querySelector("[data-thumb]")).not.toBeNull();
      // No reader here, so the way to it is the work's page at the quote.
      expect(citation.querySelector("a")?.getAttribute("href")).toContain(`highlight=${quote.id}`);
    } finally { Object.assign(window, { leaflogue: was }); }
  });

  it("washes a cited quote's source strip with its work's cover", async () => {
    const work = { id: "11111111-1111-4111-8111-111111111111", medium: "book", title: "Red Rising", authors: ["Pierce Brown"], coverUrl: "https://covers.test/red-rising.jpg" };
    const quote = { id: "22222222-2222-4222-8222-222222222222", bookId: work.id, text: "But I am no Gold." };
    const was = window.leaflogue;
    Object.assign(window, { leaflogue: {
      works: { get: () => Promise.resolve(work), getMany: () => Promise.resolve([work]) },
      library: { getBookContents: () => Promise.resolve({ book: work, highlights: [quote], standaloneNotes: [] }) },
      covers: { resolve: (url: string) => Promise.resolve({ url: url.replace("https://covers.test/", "leaflogue://cover/") }) },
    } });
    // Covers load once on screen; without an observer they count as on screen at once.
    vi.stubGlobal("IntersectionObserver", undefined);
    try {
      const container = await render(`> "But I am no Gold."\n>\n> — [Red Rising · Pierce Brown](leaflogue://quote/${work.id}/${quote.id})`);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      const wash = citationOf(container)!.querySelector<HTMLElement>("[data-quote-wash]")!;
      expect(wash.classList.contains("ll-art-wash")).toBe(true);
      expect(wash.getAttribute("aria-hidden")).toBe("true");
      expect(wash.style.getPropertyValue("--art")).toBe("url(\"leaflogue://cover/red-rising.jpg\")");
    } finally {
      Object.assign(window, { leaflogue: was });
      vi.unstubAllGlobals();
    }
  });

  it("finds the attribution on the line right after the words", async () => {
    const container = await render("> \"I would have lived in peace.\"\n> — Red Rising · Pierce Brown");
    const paragraphs = [...container.querySelectorAll("blockquote p")];
    expect(paragraphs.map((paragraph) => paragraph.textContent?.trim())).toEqual(["\"I would have lived in peace.\"", "Red Rising · Pierce Brown"]);
    expect(paragraphs[1]?.classList.contains("ui-quote-citation")).toBe(true);
  });

  it("takes in an attribution written just after the quote", async () => {
    const container = await render("> \"The gods are not kind.\"\n\n— Matt Dinniman, The Gate of the Feral Gods\n\nA closing line.");
    expect(citationOf(container)?.textContent).toBe("Matt Dinniman, The Gate of the Feral Gods");
    expect([...container.querySelectorAll(":scope > div > p")].map((paragraph) => paragraph.textContent)).toEqual(["A closing line."]);
  });

  it("leaves a quote without an attribution, and a dash in the middle of a line, as words", async () => {
    const container = await render("> Words — and more words.\n>\n> A second paragraph.");
    expect(citationOf(container)).toBeNull();
  });
});
