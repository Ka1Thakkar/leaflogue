/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { BookId, HighlightId, HighlightListEntry } from "@leaflogue/contracts";

const rendered = vi.hoisted(() => ({ count: 0 }));
vi.mock("./shared", async (original) => {
  const actual = await original<typeof import("./shared")>();
  return { ...actual, PassageText: ({ text }: { text: string }) => { rendered.count++; return <p>{text}</p>; } };
});
const { HighlightList } = await import("./Highlights");
const { CommandRegistryProvider } = await import("../palette/commands");

const bookId = "12345678-1234-4234-8234-000000000001" as BookId;
const quote = (index: number): HighlightListEntry => ({
  id: `12345678-1234-4234-8234-${String(index).padStart(12, "0")}` as HighlightId, bookId, bookTitle: "Piranesi", authors: [],
  text: `Passage ${index}`, createdAt: index, updatedAt: index, revision: 1, notes: [], imported: false, tagIds: [],
});

it("re-renders only the cards whose focus changed", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const entries = Array.from({ length: 20 }, (_, index) => quote(index + 1));
  vi.stubGlobal("leaflogue", { library: { listHighlights: vi.fn().mockResolvedValue({ entries, hasMore: false }) } });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<CommandRegistryProvider>
    <HighlightList bookId={bookId} filters={{ search: "", dateKind: "created", sort: "oldest", density: "compact" }} tags={[]} />
  </CommandRegistryProvider>));
  await act(async () => { await Promise.resolve(); });
  const cards = host.querySelectorAll("article");
  expect(cards).toHaveLength(20);
  rendered.count = 0;
  await act(async () => { cards[0]!.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  expect(rendered.count).toBeLessThanOrEqual(2);
  rendered.count = 0;
  await act(async () => { cards[1]!.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  expect(rendered.count).toBeLessThanOrEqual(4);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
