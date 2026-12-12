/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Work } from "@leaflogue/contracts";
import { WorkForm } from "./WorkForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const film = { id: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41", medium: "film", title: "Arrival", authors: [], status: "watched", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1 } as unknown as Work;
let root: Root;
let container: HTMLDivElement;

beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it("refuses a save over a rename made in another window while the form was open", async () => {
  // Another window renamed the film: revision 2 carries the new title.
  const renamed = { ...film, title: "Story of Your Life", revision: 2 } as Work;
  const updateMetadata = vi.fn(async ({ expectedRevision }: { expectedRevision: number }) => {
    if (expectedRevision !== renamed.revision) throw new Error("This work changed elsewhere or no longer exists");
    return renamed;
  });
  (window as unknown as { leaflogue: unknown }).leaflogue = { works: { updateMetadata, get: vi.fn(async () => renamed) } };
  const onSaved = vi.fn();
  const form = (work: Work) => <WorkForm medium="film" work={work} onClose={() => undefined} onSaved={onSaved} />;
  await act(async () => { root.render(form(film)); await tick(); });
  // The page behind the form refreshes and hands it the newer work; the form keeps what it opened on.
  await act(async () => { root.render(form(renamed)); await tick(); });
  expect(container.querySelector<HTMLInputElement>("input[name='title']")!.value).toBe("Arrival");
  await act(async () => { container.querySelector("form")!.requestSubmit(); await tick(); });
  expect(updateMetadata).toHaveBeenCalledTimes(1);
  expect(updateMetadata).toHaveBeenCalledWith(expect.objectContaining({ title: "Arrival", expectedRevision: 1 }));
  expect(onSaved).not.toHaveBeenCalled();
  expect(container.textContent).toContain("This changed while the editor was open.");
});
