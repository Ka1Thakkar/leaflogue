/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookId, HighlightId, HighlightListEntry, LeaflogueBridge, NoteId, SystemHost, Work, WorkContents } from "@leaflogue/contracts";
import { HostContext } from "../host";
import { WorkPage } from "./WorkPage";

const workId = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b" as BookId;
const film: Work = {
  id: workId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], releaseYear: 2023, details: { durationSeconds: 7_440 },
  status: "finished", archived: false, createdAt: 1, updatedAt: 1, revision: 2, highlightCount: 1,
};
const quote: HighlightListEntry = {
  id: "98da45c8-a8ea-42fc-aaae-8d75ec12dc16" as HighlightId, bookId: workId, bookTitle: film.title, authors: film.authors, medium: "film",
  text: "Next time is next time. Now is now.", location: { version: 1, kind: "time", at: 754 },
  createdAt: 1, updatedAt: 1, revision: 1, notes: [], imported: false, tagIds: [],
};
const contents: WorkContents = {
  work: film,
  highlights: [quote],
  standaloneNotes: [{ id: "e0b6c1a4-5c0e-4a39-9f53-2f1c5f43b0a1" as NoteId, bookId: workId, markdown: "On routine.", origin: "reader", createdAt: 1, updatedAt: 1, revision: 1 }],
};

let root: Root;
let container: HTMLDivElement;
let works: Record<string, ReturnType<typeof vi.fn>>;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { await act(async () => { for (let i = 0; i < 6; i += 1) await tick(); }); };
const labels = () => Array.from(container.querySelectorAll("button, select")).map((element) => element.getAttribute("aria-label") ?? element.textContent?.trim());

async function render(host: SystemHost) {
  await act(async () => { root.render(<HostContext.Provider value={host}><WorkPage workId={workId} /></HostContext.Provider>); });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: undefined });
  works = {
    getContents: vi.fn().mockResolvedValue(contents),
    get: vi.fn().mockResolvedValue(film),
    listLinks: vi.fn().mockResolvedValue({ items: [], hasMore: false }),
  };
  Object.defineProperty(window, "leaflogue", { configurable: true, value: {
    works,
    library: { listHighlights: vi.fn().mockResolvedValue({ entries: [quote], hasMore: false }) },
    organization: {
      getBook: vi.fn().mockResolvedValue({ bookId: workId, collectionIds: [], tagIds: ["a4f12f7f-ea09-45e3-a92a-d414ae8d4019"], highlightTags: [] }),
      listCollections: vi.fn().mockResolvedValue([]),
      listTags: vi.fn().mockResolvedValue([{ id: "a4f12f7f-ea09-45e3-a92a-d414ae8d4019", name: "Routines" }]),
    },
    covers: { resolve: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined) },
    threads: { list: vi.fn().mockResolvedValue([]), getHighlightMembership: vi.fn().mockResolvedValue([]) },
    ai: { describe: vi.fn().mockResolvedValue({ enabled: false, providers: [] }) },
  } as unknown as LeaflogueBridge });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (window as { leaflogue?: LeaflogueBridge }).leaflogue;
});

describe("a film's page", () => {
  it("offers writing, editing and linking in the desktop app", async () => {
    await render({ kind: "desktop" });
    expect(labels()).toEqual(expect.arrayContaining(["Add quote", "Write reflection", "Edit details", "Change medium", "Link a work", "More film actions", "More passage actions"]));
    expect(container.querySelector("[aria-label='Status']")).not.toBeNull();
    expect(works.listLinks).toHaveBeenCalled();
  });

  it("changes a film on the web with Convex as on the desktop", async () => {
    await render({ kind: "web", backend: "convex" });
    for (const action of ["Add quote", "Edit details", "Link a work"]) expect(labels()).toContain(action);
    expect(container.querySelector("[aria-label='Status']")).not.toBeNull();
  });

  it("only reads where the web's backend holds books alone: its quotes, reflections, details and tags, with nothing to change", async () => {
    await render({ kind: "web", backend: "server" });
    const page = container.textContent ?? "";
    expect(container.querySelector("h1")?.textContent).toBe("Perfect Days");
    expect(page).toContain("Next time is next time. Now is now.");
    expect(page).toContain("On routine.");
    expect(page).toContain("Watched");
    expect(page).toContain("Routines");
    for (const action of ["Add quote", "Write reflection", "Edit details", "Change medium", "Link a work", "More passage actions", "Add to thematic thread", "More film actions"]) {
      expect(labels()).not.toContain(action);
    }
    expect(container.querySelector("[aria-label='Status']")).toBeNull();
    // Links are read from the backend; a film with none shows no empty related-works panel.
    expect(works.listLinks).toHaveBeenCalled();
    expect(page).not.toContain("Related works");
  });
});
