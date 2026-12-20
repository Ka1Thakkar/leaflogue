/** @vitest-environment happy-dom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { MarkdownText } from "./MarkdownText";

async function render(text: string): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<MarkdownText text={text} />); });
  return container;
}

const citationOf = (container: HTMLElement) => container.querySelector("blockquote .ui-quote-citation");

describe("quotes in the Assistant's replies", () => {
  it("sets a quote's attribution apart from its words", async () => {
    const container = await render("Two quotes:\n\n> \"But I am no Gold. I am a Red.\"\n>\n> — Pierce Brown, Red Rising");
    const quote = container.querySelector("blockquote")!;
    expect(quote.querySelector("p:not(.ui-quote-citation)")?.textContent).toBe("\"But I am no Gold. I am a Red.\"");
    expect(citationOf(container)?.textContent).toBe("— Pierce Brown, Red Rising");
  });

  it("finds the attribution on the line right after the words", async () => {
    const container = await render("> \"I would have lived in peace.\"\n> — Pierce Brown, Red Rising");
    const paragraphs = [...container.querySelectorAll("blockquote p")];
    expect(paragraphs.map((paragraph) => paragraph.textContent?.trim())).toEqual(["\"I would have lived in peace.\"", "— Pierce Brown, Red Rising"]);
    expect(paragraphs[1]?.classList.contains("ui-quote-citation")).toBe(true);
  });

  it("takes in an attribution written just after the quote", async () => {
    const container = await render("> \"The gods are not kind.\"\n\n— Matt Dinniman, The Gate of the Feral Gods\n\nA closing line.");
    expect(citationOf(container)?.textContent).toBe("— Matt Dinniman, The Gate of the Feral Gods");
    expect([...container.querySelectorAll(":scope > div > p")].map((paragraph) => paragraph.textContent)).toEqual(["A closing line."]);
  });

  it("leaves a quote without an attribution, and a dash in the middle of a line, as words", async () => {
    const container = await render("> Words — and more words.\n>\n> A second paragraph.");
    expect(citationOf(container)).toBeNull();
  });
});
