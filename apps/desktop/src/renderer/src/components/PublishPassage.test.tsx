/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BookId, HighlightId, HighlightListEntry, PassagePublication } from "@leaflogue/contracts";
import { PublishPassage } from "./PublishPassage";

const highlight: HighlightListEntry = {
  id: "12345678-1234-4234-8234-000000000002" as HighlightId, bookId: "12345678-1234-4234-8234-000000000001" as BookId,
  bookTitle: "Piranesi", authors: [], text: "The Beauty of the House is immeasurable.", createdAt: 1, updatedAt: 1, revision: 1,
  notes: [
    { id: "note-1", markdown: "Kindness as a way of seeing.", origin: "reader" },
    { id: "note-2", markdown: "Private aside.", origin: "reader" },
  ] as unknown as HighlightListEntry["notes"],
  imported: false, tagIds: [],
};

let host: HTMLDivElement;
let root: Root;
let stored: PassagePublication | null;
const publishing = {
  passageUrl: (id: string) => `https://libredex.example/p/${id}`,
  embedUrl: (id: string) => `https://libredex.example/embed/${id}`,
  settings: vi.fn(async () => stored),
  publish: vi.fn(async () => { stored = { publicId: "abc123", active: true, noteIds: ["note-1"], needsReview: false }; return { publicId: "abc123" }; }),
  withdraw: vi.fn(async () => { stored = stored && { ...stored, active: false }; }),
};

const button = (name: string) => [...host.querySelectorAll("button")].find((element) => element.textContent?.includes(name));
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stored = null;
  vi.clearAllMocks();
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<PublishPassage publishing={publishing} highlight={highlight} onClose={() => undefined} />));
  await flush();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("publishes the chosen reflections and then offers the link", async () => {
  expect(host.querySelector("a")).toBeNull();
  const [first, , rights] = host.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
  await act(async () => { first!.click(); rights!.click(); });
  await act(async () => { host.querySelector("form")!.requestSubmit(); });
  await flush();
  expect(publishing.publish).toHaveBeenCalledWith({ highlightId: highlight.id, noteIds: ["note-1"], rightsConfirmed: true });
  expect(host.querySelector("a")?.getAttribute("href")).toBe("https://libredex.example/p/abc123");
  expect(button("Update public snapshot")).toBeDefined();
});

it("withdraws the link only after the reader confirms", async () => {
  stored = { publicId: "abc123", active: true, noteIds: [], needsReview: false };
  await act(async () => root.render(<PublishPassage publishing={{ ...publishing }} highlight={highlight} onClose={() => undefined} />));
  await flush();
  await act(async () => { button("Withdraw link")!.click(); });
  expect(publishing.withdraw).not.toHaveBeenCalled();
  await act(async () => { [...host.querySelectorAll("dialog button")].find((element) => element.textContent === "Withdraw link")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await flush();
  expect(publishing.withdraw).toHaveBeenCalledWith("abc123");
  expect(host.querySelector("a")).toBeNull();
});

it("hides a link whose passage changed until it is published again", async () => {
  stored = { publicId: "abc123", active: true, noteIds: [], needsReview: true };
  await act(async () => root.render(<PublishPassage publishing={{ ...publishing }} highlight={highlight} onClose={() => undefined} />));
  await flush();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("changed after you published it");
  expect(host.querySelector("a")).toBeNull();
  expect(button("Copy link")).toBeUndefined();
  expect(button("Publish passage")).toBeDefined();
  // It can still be taken down without publishing the changed version.
  await act(async () => { button("Withdraw link")!.click(); });
  await act(async () => { [...host.querySelectorAll("dialog button")].find((element) => element.textContent === "Withdraw link")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await flush();
  expect(publishing.withdraw).toHaveBeenCalledWith("abc123");
  expect(publishing.publish).not.toHaveBeenCalled();
});

it("builds embed code from the chosen appearance and previews it", async () => {
  stored = { publicId: "abc123", active: true, noteIds: ["note-1"], needsReview: false };
  await act(async () => root.render(<PublishPassage publishing={{ ...publishing }} highlight={highlight} onClose={() => undefined} />));
  await flush();
  const code = () => host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Embed code']")!.value;
  const radio = (name: string, value: string) => host.querySelector<HTMLInputElement>(`input[name=${name}][value=${value}]`)!;
  expect(code()).toContain('src="https://libredex.example/embed/abc123"');

  await act(async () => { radio("embed-theme", "dark").click(); radio("embed-background", "transparent").click(); radio("embed-size", "large").click(); });
  await act(async () => { [...host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((input) => input.parentElement?.textContent?.includes("Show published reflections"))!.click(); });
  expect(code()).toContain('src="https://libredex.example/embed/abc123?theme=dark&amp;background=transparent&amp;notes=1&amp;size=large"');
  const card = host.querySelector(".ll-passage-embed")!;
  expect(card.getAttribute("data-theme")).toBe("dark");
  expect(card.getAttribute("data-background")).toBe("transparent");
  expect(card.textContent).toContain("Kindness as a way of seeing.");
  expect(card.textContent).not.toContain("Private aside.");

  // Custom colours start from Leaflogue's light card and go into the address.
  await act(async () => { radio("embed-theme", "custom").click(); });
  expect(code()).toContain("theme=light");
  expect(code()).toContain("card=fffdf8&amp;text=1d1a16&amp;accent=8a7f70");
  expect(card.getAttribute("data-custom")).toBe("");
});
