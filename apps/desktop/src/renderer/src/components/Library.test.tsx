/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Book, BookId, LeaflogueBridge, WorkQuery } from "@leaflogue/contracts";
import { LibraryPage } from "./Library";
import { ImportDialogProvider } from "./shared";
import { NativeDestinationLinks } from "./WindowTools";

let root: Root;
let container: HTMLDivElement;
const cards = () => Array.from(container.querySelectorAll<HTMLAnchorElement>('a[aria-label^="Open Book"]'));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function click(name: string) {
  const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === name);
  if (!button) throw new Error(`Missing ${name}`);
  await act(async () => { button.click(); await tick(); });
}
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const books: Book[] = Array.from({ length: 125 }, (_, i) => ({ id: `book-${i}` as BookId, title: `Book ${String(i).padStart(3, '0')}`, authors: [], status: i === 124 ? 'reading' : 'unread', archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 }));
  Object.defineProperty(window, 'leaflogue', { configurable: true, value: {
    library: { findDuplicates: vi.fn().mockResolvedValue({ books: [] }) },
    works: { list: vi.fn().mockImplementation(async ({ limit = 50, offset = 0 }: WorkQuery = {}) => ({
      items: books.slice(offset, offset + limit).map((book) => ({ ...book, medium: 'book', details: {} })),
      hasMore: offset + limit < books.length,
    })) },
    organization: { listCollections: vi.fn().mockResolvedValue([]), listTags: vi.fn().mockResolvedValue([]), getBook: vi.fn().mockResolvedValue(undefined) },
    dashboards: { describe: vi.fn().mockRejectedValue(new Error('unavailable')) },
    statistics: { get: vi.fn().mockRejectedValue(new Error('unavailable')) },
    covers: { resolve: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined) },
  } as unknown as LeaflogueBridge });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => { root.render(<ImportDialogProvider value={() => undefined}><LibraryPage /></ImportDialogProvider>); await tick(); await tick(); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); delete (window as { leaflogue?: LeaflogueBridge }).leaflogue; });

it('bounds rendered cards while keeping every book reachable in order', async () => {
  expect(cards()).toHaveLength(60);
  expect(cards()[0]?.textContent).toContain('Book 000');
  // A shelf may mix books with films and albums, so the pager names no medium.
  expect(container.querySelector('nav[aria-label="Library pages"] [role="status"]')?.textContent).toBe('1–60 of 125 · Page 1 of 3');
  await click('Next page');
  expect(cards()).toHaveLength(60);
  expect(cards()[0]?.textContent).toContain('Book 060');
  expect(document.activeElement).toBe(cards()[0]);
  await click('Next page');
  expect(cards()).toHaveLength(5);
  expect(cards()[4]?.textContent).toContain('Book 124');
  const next = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Next page');
  expect(next?.disabled).toBe(true);
  await click('Previous page');
  expect(cards()[0]?.textContent).toContain('Book 060');
});

it('names a books-only shelf\'s statuses in a book\'s own words, as its covers do', async () => {
  const tabs = Array.from(container.querySelectorAll('[role="tablist"][aria-label="Status"] [role="tab"]')).map((tab) => tab.textContent);
  expect(tabs).toEqual(['All 125', 'Reading 1', 'Want to read 124']);
});

it('filters the whole shelf and resets to the first page rather than filtering only visible cards', async () => {
  await click('Next page');
  await click('Reading 1');
  expect(cards()).toHaveLength(1);
  expect(cards()[0]?.textContent).toContain('Book 124');
  expect(container.querySelector('nav[aria-label="Library pages"]')).toBeNull();
  await click('All 125');
  expect(cards()).toHaveLength(60);
  expect(cards()[0]?.textContent).toContain('Book 000');
});

it('searches books beyond the displayed page and restores the first page when cleared', async () => {
  await click('Next page');
  const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  async function search(value: string) {
    await act(async () => { descriptor.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); await tick(); });
  }
  await search('Book 124');
  expect(cards()).toHaveLength(1);
  expect(cards()[0]?.textContent).toContain('Book 124');
  await search('');
  expect(cards()).toHaveLength(60);
  expect(cards()[0]?.textContent).toContain('Book 000');
});

it('opens a work\'s menu where its tile is right-clicked, in that work\'s own words', async () => {
  await act(async () => {
    cards()[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
    await tick();
  });
  const menu = document.body.querySelector('[role="menu"][aria-label="Book 000 actions"]');
  expect(menu).not.toBeNull();
  const items = Array.from(menu!.querySelectorAll('[role="menuitem"]')).map((item) => item.textContent);
  expect(items).toEqual(['Open', 'Want to read', 'Reading', 'Read', 'Paused', 'Copy title', 'Archive', 'Delete']);
  // The current status is the one marked.
  expect(menu!.querySelector('[aria-label="Current status"]')?.closest('[role="menuitem"]')?.textContent).toBe('Want to read');
});

it('shows only the tile\'s menu on right-click, with opening in a new window inside it', async () => {
  const open = vi.fn().mockResolvedValue(undefined);
  (window.leaflogue as unknown as { windows: unknown }).windows = { open };
  await act(async () => {
    root.render(<ImportDialogProvider value={() => undefined}><NativeDestinationLinks /><LibraryPage /></ImportDialogProvider>);
    await tick();
  });
  await act(async () => {
    cards()[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
    await tick();
  });
  // The app-wide link menu stands aside: one menu, the tile's.
  expect(document.body.querySelector('[role="menu"][aria-label="Open destination"]')).toBeNull();
  const menu = document.body.querySelector('[role="menu"][aria-label="Book 000 actions"]')!;
  const item = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((entry) => entry.textContent === 'Open in new window')!;
  await act(async () => { item.click(); await tick(); });
  expect(open).toHaveBeenCalledWith('#/library/book-0');
});

it('opens the same menu from the keyboard with Shift+F10 on a focused tile', async () => {
  cards()[1]!.focus();
  await act(async () => {
    cards()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    await tick();
  });
  expect(document.body.querySelector('[role="menu"][aria-label="Book 001 actions"]')).not.toBeNull();
});
