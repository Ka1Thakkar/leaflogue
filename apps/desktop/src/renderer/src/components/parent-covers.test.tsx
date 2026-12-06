/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkId } from "@leaflogue/contracts";
import { Cover } from "./shared";
import { resetParentCovers } from "./parent-covers";

const show = "12345678-1234-4234-8234-000000000001" as WorkId;
const episode = "12345678-1234-4234-8234-000000000002" as WorkId;
afterEach(() => { vi.unstubAllGlobals(); resetParentCovers(); });

async function renderCover(book: Parameters<typeof Cover>[0]["book"]) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const resolve = vi.fn(async (url: string) => ({ url: `resolved:${url}` }));
  const listContainsLinks = vi.fn(async () => [{ fromWorkId: show, toWorkId: episode }]);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("leaflogue", {
    covers: { resolve, cancel: vi.fn(async () => undefined) },
    works: { listContainsLinks, getMany: vi.fn(async () => [{ id: show, coverUrl: "https://example.test/show.jpg" }]) },
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<Cover book={book} />));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return { host, resolve, root, listContainsLinks };
}

it("dresses an episode without its own art in its show's cover", async () => {
  const { host, resolve, root } = await renderCover({ id: episode, medium: "episode", title: "The Green Seat", authors: [] });
  expect(resolve).toHaveBeenCalledWith("https://example.test/show.jpg", expect.any(String));
  expect(host.querySelector("img")?.getAttribute("src")).toBe("resolved:https://example.test/show.jpg");
  await act(async () => root.unmount());
});

it("keeps an episode's own cover", async () => {
  const { resolve, root, listContainsLinks } = await renderCover({ id: episode, medium: "episode", title: "Chosen", authors: [], coverUrl: "https://example.test/own.jpg" });
  expect(resolve).toHaveBeenCalledWith("https://example.test/own.jpg", expect.any(String));
  expect(listContainsLinks).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
