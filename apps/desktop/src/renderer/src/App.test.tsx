/** @vitest-environment happy-dom */

import { clearToasts } from "./components/toasts";
import { flushDeletes } from "./components/undo";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiConfigurationSummary, AppearanceSettingsInput, Book, BookContents, BookId, Highlight, WorkContents, CollectionId, HighlightId, HighlightListEntry, HighlightQuery, LeaflogueBridge, NoteId, NewHighlight, NewWork, ReadingStatusEvent, SetBookCompletionDate, SetBookReadingStatus, TagId, ThreadId, UpdateBookMetadata, UpdateWorkMetadata, Work, WorkId, WorkSource } from "@leaflogue/contracts";
import { LIBRARY_BEING_READ } from "@leaflogue/contracts";
import { appearanceConfiguration } from "@leaflogue/appearance";
import { mediaStatistics } from "@leaflogue/domain";
import { App } from "./App";
// The app loads these pages on first use; loading them up front keeps each test's waits short.
import "./components/Settings";
import "./components/Statistics";
import "./components/Threads";
import "./components/SyncConflicts";
import "./components/Reader";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let describeRemote: ReturnType<typeof vi.fn>;
let checkRemote: ReturnType<typeof vi.fn>;
let createExport: ReturnType<typeof vi.fn>;
let describeAppearance: ReturnType<typeof vi.fn>;
let saveAppearance: ReturnType<typeof vi.fn>;
let appearanceListeners: ((configuration: ReturnType<typeof appearanceConfiguration>) => void)[];

const firstBookId = "bd809783-25e1-4d95-80a0-d03442a57d5c" as BookId;
const secondBookId = "ad97b895-7fd8-46af-8de1-c12b1ca284af" as BookId;
const collectionId = "ba043082-c430-4ec1-a0dd-29fd80792fbd" as CollectionId;
const tagId = "a4f12f7f-ea09-45e3-a92a-d414ae8d4019" as TagId;
const threadId = "c3283cdd-4bc3-492f-bb69-99daef715610" as ThreadId;
const highlightId = "98da45c8-a8ea-42fc-aaae-8d75ec12dc16" as HighlightId;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function bridge(): LeaflogueBridge {
  return window.leaflogue;
}

/** A library's statistics for every medium, counted by the app's own code. */
function counted(books: readonly BookContents[], works: readonly WorkContents[] = []): ReturnType<typeof mediaStatistics> {
  const now = new Date();
  return mediaStatistics({
    format: "leaflogue-library", formatVersion: 5, exportedAt: now.toISOString(), books, works,
    workLinks: [], noteMemberships: [], dailyMedia: { media: ["book"] }, collections: [], tags: [], organizations: [], readingStatusEvents: [],
    threads: [], threadHighlightMemberships: [], dailySelections: [],
  }, now);
}

/** A quote kept on the first of this month, with or without a reflection. */
function keptQuote(id: string, workId: BookId, reflected: boolean): Highlight {
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), 1, 12).getTime();
  return {
    id: id as HighlightId, bookId: workId, text: "The Beauty of the House is immeasurable.", createdAt: at, updatedAt: at, revision: 1,
    notes: reflected ? [{ id: `${id.slice(0, -1)}9` as NoteId, bookId: workId, markdown: "Mine", origin: "reader" as const, createdAt: at, updatedAt: at, revision: 1 }] : [],
  };
}

/** Piranesi with two quotes this month, one with a reflection. */
function piranesiMedia(): ReturnType<typeof mediaStatistics> {
  const book: Book = { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false, createdAt: 0, updatedAt: 0, revision: 1, highlightCount: 2 };
  return counted([{ book, highlights: [keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc11", firstBookId, true), keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc12", firstBookId, false)], standaloneNotes: [] }]);
}

function override(patch: { readonly [K in keyof LeaflogueBridge]?: Partial<LeaflogueBridge[K]> }): void {
  const current = bridge() as unknown as Record<string, Record<string, unknown>>;
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) next[key] = { ...current[key], ...value };
  Object.defineProperty(window, "leaflogue", { configurable: true, value: next });
}

/**
 * A book's quotes as its page reads them with its contents: the ones the
 * test's listHighlights returns, as the real library keeps both in step.
 */
async function listed(bookId: BookId): Promise<Highlight[]> {
  // Read through the mock's implementation, so the list's own call counts stay the page's.
  type List = (query: HighlightQuery) => Promise<{ readonly entries: readonly HighlightListEntry[] }>;
  const list: unknown = Reflect.get(bridge().library, "listHighlights");
  const read = (vi.isMockFunction(list) ? list.getMockImplementation() as List | undefined : undefined)
    ?? ((query: HighlightQuery) => bridge().library.listHighlights(query));
  const page = await read({ bookId } as HighlightQuery);
  return [...page.entries];
}

/** A book's own page, where a quote's actions live; its list comes from the test's listHighlights. */
async function renderBookPage(): Promise<void> {
  {
    override({ library: { getBookContents: vi.fn().mockImplementation(async () => ({
      book: { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 },
      highlights: await listed(firstBookId), standaloneNotes: [],
    })) } });
  }
  await render(`#/library/${firstBookId}`);
}

async function render(hash = "#/library"): Promise<void> {
  window.history.replaceState(null, "", hash);
  await act(async () => {
    root?.render(<App />);
    await tick();
    await tick();
  });
}

async function visit(hash: string): Promise<void> {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await tick();
    await tick();
  });
}

async function click(element: Element | null | undefined): Promise<void> {
  if (!(element instanceof HTMLElement)) throw new Error("Element to click is missing");
  await act(async () => {
    if (element.getAttribute("aria-haspopup") === "menu") element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else element.click();
    await tick();
    await tick();
  });
}

/** Type into a controlled input the way React notices. */
async function type(input: HTMLInputElement | null | undefined, value: string): Promise<void> {
  if (!input) throw new Error("Input is missing");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
  });
}

async function typeArea(label: string, value: string): Promise<void> {
  const input = document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true })); await tick();
  });
}

/** AI settings that remember what the sidebar saves, as the main process does. */
function statefulAi(initial: AiConfigurationSummary) {
  let config = initial;
  return {
    describe: vi.fn(async () => config),
    save: vi.fn(async ({ enabled, selectedConnection }: { enabled: boolean; selectedConnection: string }) => (config = { ...config, enabled, selectedConnection })),
    saveConnection: vi.fn(async ({ id, model }: { id?: string; model: string }) => {
      config = { ...config, connections: config.connections.map((connection) => connection.id === id ? { ...connection, selectedModel: model } : connection) };
      return { connectionId: id!, summary: config };
    }),
  };
}

async function selectSidebar(tool: "reader" | "assistant" | "dictionary"): Promise<void> {
  await click(document.querySelector<HTMLElement>(`#context-${tool}-tab`));
}

async function choose(select: HTMLElement | null | undefined, value: string): Promise<void> {
  if (!select) throw new Error("Select is missing");
  await act(async () => {
    if (select.getAttribute("aria-expanded") !== "true") {
      select.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick();
      await tick();
    }
    const option = Array.from(document.querySelectorAll<HTMLElement>("[role='option']"))
      .find(item => item.dataset.value === value);
    if (!option) throw new Error(`Option ${value} is missing`);
    option.focus();
    option.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    await tick();
  });
}

async function selectOptions(select: HTMLElement | null | undefined): Promise<{ value: string; text: string }[]> {
  if (!select) throw new Error("Select is missing");
  let options: { value: string; text: string }[] = [];
  await act(async () => {
    select.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    await tick();
    options = Array.from(document.querySelectorAll<HTMLElement>("[role='option']"))
      .map(option => ({ value: option.dataset.value ?? "", text: option.textContent?.replace("✓", "").trim() ?? "" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
  });
  return options;
}

function button(name: string, scope: ParentNode = document): HTMLButtonElement | undefined {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>("button"))
    .find((candidate) => candidate.getAttribute("aria-label") === name || candidate.textContent?.trim() === name);
}

/** A quote's action from its ⋯ menu, which renders its rows only once opened. */
async function passageAction(name: string): Promise<HTMLButtonElement | undefined> {
  await click(button("More passage actions"));
  return button(name);
}

/** The in-app confirmation that replaced window.confirm, if one is open. */
function confirmation(): HTMLDialogElement | undefined {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open][aria-describedby$='-message']")).at(-1);
}

/** The theme card currently chosen in Settings. */
function chosenTheme(): string | undefined {
  return document.querySelector<HTMLInputElement>("input[type='radio'][name='Theme']:checked")?.value;
}

async function pickTheme(id: string): Promise<void> {
  const card = document.querySelector<HTMLInputElement>(`input[type='radio'][name='Theme'][value='${id}']`);
  if (!card) throw new Error(`Theme card ${id} is missing`);
  await click(card);
}

/** The model picker's button: one per composer, or Settings' default. */
function aiPicker(): HTMLButtonElement | undefined {
  return document.querySelector<HTMLButtonElement>("button[data-ai-choice]") ?? undefined;
}

async function openAiPicker(): Promise<void> {
  const picker = aiPicker();
  if (!picker) throw new Error("Model picker is missing");
  if (picker.getAttribute("aria-expanded") !== "true") await click(picker);
}

/** The models the picker lists for the account it shows. */
async function aiModels(): Promise<{ connection: string; model: string; text: string }[]> {
  await openAiPicker();
  return Array.from(document.querySelectorAll<HTMLElement>("[role='listbox'][aria-label='Models'] [role='option']"))
    .map((option) => ({ connection: option.dataset.connection ?? "", model: option.dataset.value ?? "", text: option.textContent?.replace(/(⌘|Ctrl )\d$/, "").trim() ?? "" }));
}

/** Pick a model, switching to `account` (its rail label) first when given. */
async function chooseAi(model: string, account?: string): Promise<void> {
  await openAiPicker();
  if (account) await click(button(account, document.querySelector("[role='group'][aria-label='Accounts']")!));
  const option = Array.from(document.querySelectorAll<HTMLElement>("[role='option']")).find((item) => item.dataset.value === model);
  if (!option) throw new Error(`Model ${model} is missing`);
  await click(option);
}

function labelledSelect(name: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>("[role='combobox']"))
    .find((select) => select.getAttribute("aria-label") === name || select.closest("label")?.querySelector(".sr-only, [class*='srOnly']")?.textContent === name);
}

function entry(overrides: Partial<HighlightListEntry> = {}): HighlightListEntry {
  return {
    id: highlightId,
    bookId: firstBookId,
    bookTitle: "Piranesi",
    authors: ["Susanna Clarke"],
    text: "Every room of the House keeps its weather.",
    createdAt: 1,
    updatedAt: 1,
    revision: 3,
    notes: [],
    imported: false,
    tagIds: [],
    ...overrides,
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    clear: () => stored.clear(),
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
    key: (index: number) => [...stored.keys()][index] ?? null,
    get length() { return stored.size; },
  } satisfies Storage });
  // Each test starts a fresh session: nothing remembered from the one before.
  const session = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    clear: () => session.clear(),
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => session.set(key, value),
    removeItem: (key: string) => session.delete(key),
    key: (index: number) => [...session.keys()][index] ?? null,
    get length() { return session.size; },
  } satisfies Storage });
  describeRemote =vi.fn().mockResolvedValue({ configured: false });
  checkRemote = vi.fn().mockResolvedValue({ configured: false, reachable: false, initialized: false });
  createExport = vi.fn().mockResolvedValue({ fileName: "Leaflogue-library.json", booksExported: 2, worksExported: 5, highlightsExported: 3, notesExported: 4 });
  describeAppearance = vi.fn().mockResolvedValue(appearanceConfiguration());
  saveAppearance = vi.fn().mockImplementation(async (input: AppearanceSettingsInput) => appearanceConfiguration(input));
  appearanceListeners = [];
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) });
  // Unit tests have no viewport; the component's fallback resolves covers
  // immediately while real Chromium exercises IntersectionObserver laziness.
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: undefined });
  Object.defineProperty(window, "confirm", { configurable: true, value: vi.fn().mockReturnValue(true) });
  const value = {
    system: {
      describeMcp: vi.fn().mockResolvedValue({ enabled: false, suggestions: false, clientConfiguration: "{}" }),
      configureMcp: vi.fn().mockImplementation(async (enabled: boolean, suggestions?: boolean) => ({ enabled, suggestions: enabled && Boolean(suggestions), clientConfiguration: "{}" })),
      listAgentSuggestions: vi.fn().mockResolvedValue([]),
      resolveAgentSuggestion: vi.fn().mockResolvedValue(undefined),
      getCapabilities: vi.fn().mockResolvedValue({
      appVersion: "test",
      databaseSchemaVersion: 12,
      features: { ai: false, metadata: false, sync: true },
      persistenceAvailable: true,
      setupRequired: false,
      platform: "linux",
      storagePaths: {
        configFile: "/home/reader/.config/leaflogue/config.json",
        libraryFile: "/home/reader/.local/share/leaflogue/library.sqlite",
        cacheDirectory: "/home/reader/.cache/leaflogue",
        stateDirectory: "/home/reader/.local/state/leaflogue",
      },
    }), completeSetup: vi.fn().mockImplementation(async () => ({
      appVersion: "test", databaseSchemaVersion: 12,
      features: { ai: false, metadata: false, sync: true }, persistenceAvailable: true, setupRequired: false, platform: "linux",
      storagePaths: {
        configFile: "/home/reader/.config/leaflogue/config.json", libraryFile: "/home/reader/.local/share/leaflogue/library.sqlite",
        cacheDirectory: "/home/reader/.cache/leaflogue", stateDirectory: "/home/reader/.local/state/leaflogue",
      },
    })) },
    library: {
      findDuplicates: vi.fn().mockResolvedValue({ books: [], passages: [] }),
      listBooks: vi.fn().mockResolvedValue([]),
      getBookContents: vi.fn().mockResolvedValue(undefined),
      getMetadataSource: vi.fn().mockResolvedValue(undefined),
      listHighlights: vi.fn().mockResolvedValue({ entries: [], hasMore: false }),
      listReadingStatusHistory: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    },
    // Book-only tests keep mocking listBooks; the works view of the same shelf follows it.
    works: {
      list: vi.fn().mockImplementation(async (query?: { includeArchived?: boolean }) => {
        const shelf = await window.leaflogue.library.listBooks(query?.includeArchived ? { includeArchived: true } : undefined);
        return { items: shelf.map((book) => ({ ...book, medium: "book", details: {} })), hasMore: false };
      }),
      // Contained works follow the test's own links and works, as the library joins them.
      listContained: vi.fn().mockImplementation(async (id: WorkId) => {
        const { works } = window.leaflogue;
        const { items } = await works.listLinks(id);
        const entries = await Promise.all(items.filter((link) => link.kind === "contains" && link.fromWorkId === id).map(async (link) => {
          const work = await works.get(link.toWorkId);
          return work ? [{ link, work }] : [];
        }));
        return entries.flat();
      }),
    },
    covers: { resolve: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined) },
    organization: {
      listCollections: vi.fn().mockResolvedValue([]),
      listTags: vi.fn().mockResolvedValue([]),
      getBook: vi.fn().mockResolvedValue(undefined),
    },
    threads: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn().mockResolvedValue(undefined),
      getHighlightMembership: vi.fn().mockResolvedValue([]),
    },
    daily: { get: vi.fn().mockResolvedValue(undefined), ensure: vi.fn().mockResolvedValue(undefined) },
    imports: {
      listConflicts: vi.fn().mockResolvedValue([]),
      listReaders: vi.fn().mockResolvedValue([]),
      chooseReader: vi.fn(),
      chooseFolder: vi.fn(),
      onReadersChanged: vi.fn().mockReturnValue(() => undefined),
      listApprovals: vi.fn().mockResolvedValue([]),
      removeApproval: vi.fn(),
    },
    sync: {
      listConflicts: vi.fn().mockResolvedValue({ conflicts: [], total: 0 }),
      resolveConflict: vi.fn(),
      run: vi.fn().mockResolvedValue({ status: "complete", bootstrapped: 0, pushed: 0, superseded: 0, pulled: 0 }),
      status: vi.fn().mockResolvedValue({ state: "off" }),
      onStatus: vi.fn().mockReturnValue(() => undefined),
    },
    exports: { create: createExport },
    backups: { create: vi.fn(), restore: vi.fn() },
    remote: {
      describe: describeRemote,
      check: checkRemote,
      initialize: vi.fn().mockResolvedValue({ configured: false, reachable: false, initialized: false }),
    },
    ai: {
      describe: vi.fn().mockResolvedValue({ enabled: false, connections: [], providers: [] }),
      saveConnection: vi.fn(),
      removeConnection: vi.fn(),
      localClaude: vi.fn().mockResolvedValue({ state: "missing" }),
      acceptTerms: vi.fn(),
      chat: vi.fn(),
      describeExplainTask: vi.fn(),
      explainPassage: vi.fn(),
      cancel: vi.fn(),
    },
    statistics: {
      get: vi.fn().mockResolvedValue({
        totals: { books: 1, reading: 1, finished: 0, highlights: 2, notes: 1, threads: 0 },
        finishedByYear: [{ year: 2026, books: 0 }],
        highlightsByMonth: [{ month: "2026-10", highlights: 2 }],
        topBooks: [{ bookId: firstBookId, title: "Piranesi", highlights: 2 }],
        topAuthors: [{ name: "Susanna Clarke", highlights: 2, books: 1 }],
        books: [{ bookId: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", highlights: 2, notes: 1, activeDays: 1, averageLength: 40 }],
        series: [],
        averageLength: 120,
        highlightsWithNotes: 1,
        longestLength: 200,
        media: piranesiMedia(),
      }),
    },
    dashboards: {
      describe: vi.fn().mockResolvedValue({}),
      save: vi.fn().mockImplementation(async (dashboard: string, layout: unknown) => (layout ? { [dashboard]: layout } : {})),
    },
    widgets: {
      save: vi.fn().mockImplementation(async (widget: unknown) => ({ widgets: [widget] })),
      delete: vi.fn().mockResolvedValue({}),
      evaluate: vi.fn().mockImplementation(async (widgets: readonly unknown[]) => widgets.map(() => ({ kind: "number", value: 0 }))),
      export: vi.fn().mockResolvedValue(undefined),
      import: vi.fn().mockResolvedValue(undefined),
    },
    updates: {
      check: vi.fn().mockResolvedValue({ state: "up-to-date", currentVersion: "0.1.0" }),
      install: vi.fn(),
      describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "stable", buildChannel: "stable" }),
      setAutomaticCheck: vi.fn().mockImplementation(async (enabled: boolean) => ({ automaticCheck: enabled, channel: "stable", buildChannel: "stable" })),
      setChannel: vi.fn(),
      onAvailable: vi.fn().mockReturnValue(() => undefined),
    },
    appearance: {
      describe: describeAppearance,
      save: saveAppearance,
      openThemesFolder: vi.fn().mockResolvedValue("/home/reader/.config/leaflogue/themes"),
      onChanged: vi.fn().mockImplementation((listener) => {
        appearanceListeners.push(listener as (typeof appearanceListeners)[number]);
        return () => { appearanceListeners = appearanceListeners.filter((candidate) => candidate !== listener); };
      }),
    },
  } as unknown as LeaflogueBridge;
  Object.defineProperty(window, "leaflogue", { configurable: true, value });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  // Toasts outlive a test's page; send whatever delete one left waiting and
  // clear the rest so the next test starts with none.
  flushDeletes();
  clearToasts();
  if (root) act(() => root?.unmount());
  container?.remove();
  window.history.replaceState(null, "", "#");
  delete (window as { leaflogue?: LeaflogueBridge }).leaflogue;
  delete (globalThis as { localStorage?: Storage }).localStorage;
});

describe("application shell", () => {
  it("expands, resizes, and remembers the sidebar", async () => {
    await render();
    const navigation = () => document.querySelector<HTMLElement>("[aria-label='Main navigation']")!;
    // Shown by default; hiding it moves the toggle into the page header.
    expect(navigation().hasAttribute("data-expanded")).toBe(true);
    await click(button("Hide sidebar"));
    expect(navigation().hasAttribute("data-expanded")).toBe(false);
    expect(document.querySelector(".ui-header [aria-label='Show sidebar']")).not.toBeNull();
    await click(button("Show sidebar"));
    expect(navigation().hasAttribute("data-expanded")).toBe(true);
    expect(navigation().style.getPropertyValue("--ui-rail-expanded")).toBe("240px");
    const edge = navigation().querySelector<HTMLElement>("[role='separator']")!;
    await act(async () => { edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); await tick(); });
    expect(navigation().style.getPropertyValue("--ui-rail-expanded")).toBe("256px");
    expect(JSON.parse(localStorage.getItem("leaflogue.sidebar")!)).toEqual({ expanded: true, width: 256 });
    // Ctrl+B (⌘B on a Mac) folds it back from anywhere.
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", code: "KeyB", ctrlKey: true })); await tick(); });
    expect(navigation().hasAttribute("data-expanded")).toBe(false);
  });

  it("offers the reference destinations, marks the current one, and has no separate daily page", async () => {
    await render();
    const navigation = document.querySelector("[aria-label='Main navigation']");
    const links = Array.from(navigation?.querySelectorAll("a.ui-rail-item") ?? []);
    expect(links.map((link) => link.querySelector("span")?.textContent)).toEqual(["Library", "Writing", "Threads", "Statistics", "Import", "Settings"]);
    // Each destination with a shortcut carries its keys, shown while the modifier is held.
    expect(links.map((link) => link.querySelector(".ui-key-hint")?.textContent ?? null)).toEqual(["Ctrl+1", "Ctrl+2", "Ctrl+3", "Ctrl+4", null, "Ctrl+,"]);
    expect(links[0]?.getAttribute("aria-current")).toBe("page");
    expect(links.at(-1)?.getAttribute("href")).toBe("#/settings");
    expect(document.body.textContent).not.toContain("Daily highlight");

    await visit("#/highlights");
    expect(links[1]?.getAttribute("aria-current")).toBe("page");
    expect(links[0]?.hasAttribute("aria-current")).toBe(false);
    expect(document.querySelector("h1")?.textContent).toBe("Writing");
    expect(document.title).toBe("Writing | Leaflogue");
  });

  it("sets reflections on whole works among the quotes on Writing, by date", async () => {
    const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
    const reflection = { id: "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d" as NoteId, bookId: filmId, bookTitle: "Arrival", authors: [], medium: "film" as const,
      markdown: "Second watch, knowing the ending.", origin: "reader" as const, createdAt: 2_000, updatedAt: 2_000, revision: 1 };
    const listReflections = vi.fn().mockResolvedValue({ entries: [reflection], hasMore: false });
    override({ library: {
      listHighlights: vi.fn().mockResolvedValue({ entries: [entry({ createdAt: 3_000 }), entry({ id: "98da45c8-a8ea-42fc-aaae-8d75ec12dc17" as HighlightId, text: "An older line.", createdAt: 1_000 })], hasMore: false }),
      listReflections,
    } });
    await render("#/highlights");
    expect(listReflections).toHaveBeenCalledWith(expect.objectContaining({ medium: "any" }));
    const cards = Array.from(document.querySelectorAll("[data-passages] > article")).map((card) => card.getAttribute("aria-label"));
    expect(cards).toEqual(["Highlight from Piranesi", "Reflection on Arrival", "Highlight from Piranesi"]);
    expect(document.body.textContent).toContain("Second watch, knowing the ending.");
    // A search looks through quotes; reflections step aside.
    await type(document.querySelector<HTMLInputElement>('input[placeholder="Find a word you kept…"]'), "house");
    await act(async () => { await tick(); await tick(); });
    expect(document.querySelector("article[aria-label='Reflection on Arrival']")).toBeNull();
  });

  it("keeps Writing's tab when the reader comes back to it", async () => {
    const film = { id: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId, medium: "film" as const, title: "Arrival", authors: [], status: "watched", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 3 };
    const listHighlights = vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false });
    override({
      library: { listHighlights },
      works: { list: vi.fn().mockResolvedValue({ items: [{ ...film, id: firstBookId, medium: "book" as const, title: "Piranesi", highlightCount: 2 }, film], hasMore: false }) },
    });
    await render("#/highlights");
    const tab = (name: string) => Array.from(document.querySelectorAll("[role='tablist'][aria-label='Medium'] [role='tab']")).find((candidate) => candidate.textContent?.startsWith(name));
    await click(tab("Films"));
    await visit("#/library");
    await visit("#/highlights");
    expect(tab("Films")?.getAttribute("aria-selected")).toBe("true");
    expect(listHighlights).toHaveBeenLastCalledWith(expect.objectContaining({ medium: "film" }));
  });

  it("gathers every quote on Writing, newest first, with a tab for each medium", async () => {
    const film = { id: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId, medium: "film" as const, title: "Arrival", authors: ["Denis Villeneuve"], status: "watched", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 3 };
    const listHighlights = vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false });
    override({
      library: { listHighlights },
      works: { list: vi.fn().mockResolvedValue({ items: [{ ...film, id: firstBookId, medium: "book" as const, title: "Piranesi", status: "reading", highlightCount: 2 }, film], hasMore: false }) },
    });
    await render("#/highlights");
    expect(document.querySelector("h1")?.textContent).toBe("Writing");
    // Statistics live on their own page; Writing is for reading what you kept.
    expect(document.querySelector("aside[aria-label='Narrow passages']")).toBeNull();
    expect(listHighlights).toHaveBeenLastCalledWith(expect.objectContaining({ medium: "any", sort: "newest" }));
    const tabs = () => Array.from(document.querySelectorAll("[role='tablist'][aria-label='Medium'] [role='tab']"));
    expect(tabs().map((tab) => tab.textContent)).toEqual(["All 5", "Books 2", "Films 3"]);
    await click(tabs()[2]);
    expect(listHighlights).toHaveBeenLastCalledWith(expect.objectContaining({ medium: "film" }));
  });

  it("opens Import as its own page from the rail and from the library", async () => {
    await render();
    expect(document.querySelector("[aria-label='Main navigation'] a[href='#/import']")).not.toBeNull();
    await click(button("Import"));
    expect(window.location.hash).toBe("#/import");
    expect(document.querySelector("h1")?.textContent).toBe("Import");
    expect(document.querySelector("[aria-label='Main navigation'] a[href='#/import']")?.getAttribute("aria-current")).toBe("page");
  });

  it("applies a validated appearance pushed by the main-process file watcher", async () => {
    await render();
    await act(async () => appearanceListeners.forEach((listener) => listener(appearanceConfiguration({ themeId: "rose-pine", mode: "dark" }))));
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    expect(document.documentElement.dataset.appearance).toBe("dark");
  });

  it("reports background sync in the header and reloads the page when changes arrive", async () => {
    let push: (status: unknown) => void = () => undefined;
    const run = vi.fn().mockResolvedValue({ status: "complete", bootstrapped: 0, pushed: 0, superseded: 0, pulled: 0 });
    const listBooks = vi.fn().mockResolvedValue([]);
    override({
      sync: { run, status: vi.fn().mockResolvedValue({ state: "idle" }), onStatus: (listener) => { push = listener as typeof push; return () => undefined; } },
      library: { listBooks },
    });
    await render();
    const state = () => document.querySelector(".ui-header [role='status']");
    const button = () => document.querySelector<HTMLButtonElement>(".ui-header .ll-sync-button");
    expect(state()?.textContent).toBe("Ready to sync");
    expect(button()?.getAttribute("aria-label")).toBe("Ready to sync");

    // The one sync icon syncs now when pressed.
    await click(button());
    expect(run).toHaveBeenCalledTimes(1);

    await act(async () => { push({ state: "syncing" }); await tick(); });
    expect(state()?.textContent).toBe("Syncing…");
    expect(button()?.getAttribute("aria-busy")).toBe("true");

    const loads = listBooks.mock.calls.length;
    await act(async () => {
      push({ state: "idle", lastFinishedAt: 1, lastResult: { status: "complete", bootstrapped: 0, pushed: 0, superseded: 0, pulled: 3 } });
      await tick();
      await tick();
    });
    expect(state()?.textContent).toBe("Synced");
    expect(listBooks.mock.calls.length).toBeGreaterThan(loads);

    await act(async () => { push({ state: "idle", lastFinishedAt: 2, lastResult: { status: "failed", bootstrapped: 0, pushed: 0, superseded: 0, pulled: 0, problem: { phase: "connect", kind: "stopped", message: "The provider rejected the credentials." } } }); await tick(); });
    expect(state()?.textContent).toBe("Sync failed");
    expect(button()?.getAttribute("title")).toContain("The provider rejected the credentials.");
    expect(button()?.dataset.tone).toBe("bad");
  });

  it("keeps the local-only line when no sync provider is set up", async () => {
    await render();
    expect(document.querySelector(".ui-header [role='status']")?.textContent).toBe("Saved locally");
    // Pressing it opens sync's settings instead of syncing.
    await click(document.querySelector(".ui-header .ll-sync-button"));
    expect(window.location.hash).toBe("#/settings");
  });
});

describe("keyboard shortcuts", () => {
  const key = (init: KeyboardEventInit, target: EventTarget = window) => act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    await tick();
    await tick();
  });
  const panel = () => document.querySelector<HTMLElement>("#reading-context")!;

  it("opens the side panel and its tabs, fills the workspace, and closes what's on top with ⌘W", async () => {
    const closeWindow = vi.fn().mockResolvedValue(undefined);
    override({ system: { closeWindow } });
    await render("#/library");
    expect(panel().hidden).toBe(true);
    await key({ key: "∫", code: "KeyB", ctrlKey: true, altKey: true });
    expect(panel().hidden).toBe(false);
    await key({ key: "2", code: "Digit2", ctrlKey: true, altKey: true });
    expect(panel().querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label")).toBe("Assistant");
    await key({ key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true });
    expect(panel().dataset.expanded).toBe("true");
    await key({ key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true });
    expect(panel().dataset.expanded).toBe("false");
    // ⌘W: the panel first, and the window only once nothing else is open.
    await key({ key: "w", code: "KeyW", ctrlKey: true });
    expect(panel().hidden).toBe(true);
    expect(closeWindow).not.toHaveBeenCalled();
    await key({ key: "w", code: "KeyW", ctrlKey: true });
    expect(closeWindow).toHaveBeenCalledTimes(1);
  });

  it("goes to pages, and leaves typing in a field alone", async () => {
    await render("#/library");
    const search = document.querySelector<HTMLInputElement>("#content [data-page-search]");
    expect(search).not.toBeNull();
    await key({ key: "3", code: "Digit3", ctrlKey: true }, search!);
    expect(window.location.hash).toBe("#/library");
    await key({ key: "3", code: "Digit3", ctrlKey: true });
    expect(window.location.hash).toBe("#/threads");
    await key({ key: ",", code: "Comma", ctrlKey: true });
    expect(window.location.hash).toBe("#/settings");
  });

  it("lists every shortcut on ⌘/, even from a field, with the way to change them", async () => {
    await render("#/library");
    await key({ key: "/", code: "Slash", ctrlKey: true }, document.querySelector("#content [data-page-search]")!);
    const sheet = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).find((dialog) => dialog.querySelector("h2")?.textContent === "Keyboard shortcuts");
    expect(sheet).toBeDefined();
    expect(sheet?.textContent).toContain("Open or close the side panel");
    expect(sheet?.textContent).toContain("Ctrl+Alt+B");
  });

  it("offers Keyboard shortcuts in Settings and the palette", async () => {
    await render("#/settings");
    expect(document.querySelector("#settings-shortcuts h2")?.textContent).toBe("Keyboard shortcuts");
    expect(Array.from(document.querySelectorAll("nav[aria-label='Settings sections'] button")).map((item) => item.textContent)).toContain("Keyboard shortcuts");
  });
});

describe("settings", () => {
  it("opens over the page it was opened from, one section at a time, and closes back to it", async () => {
    await render("#/threads");
    await visit("#/settings");
    const overlay = () => document.querySelector<HTMLDialogElement>("dialog[data-settings-overlay]");
    expect(overlay()?.open).toBe(true);
    // The page beneath stays the one it was opened from.
    expect(document.querySelector("#content h1")?.textContent).toBe("Threads");
    const sections = () => Array.from(overlay()!.querySelectorAll<HTMLElement>("[aria-label='Settings sections'] button"));
    expect(sections()[0]?.getAttribute("aria-current")).toBe("page");
    const ai = document.getElementById("settings-ai")!;
    expect(ai.hidden).toBe(true);
    await click(sections().find((section) => section.textContent === "Optional AI"));
    expect(ai.hidden).toBe(false);
    // Shown alone, a section's setup is open and stays open.
    const disclosure = ai.querySelector("details")!;
    expect(disclosure.open).toBe(true);
    await click(disclosure.querySelector("summary"));
    expect(disclosure.open).toBe(true);
    await click(button("Close settings"));
    await tick();
    expect(overlay()).toBeNull();
  });

  it("asks before replacing the local library from a backup", async () => {
    const restore = vi.fn();
    override({ backups: { restore } });
    await render("#/settings");
    await click(button("Restore backup"));
    expect(confirmation()?.textContent).toContain("replaces your local library");
    await click(button("Cancel", confirmation()));
    expect(restore).not.toHaveBeenCalled();
  });

  it("keeps Leaflogue running in the background and opens it at login only when asked", async () => {
    const background = vi.fn((change?: { keepRunning?: boolean }) => Promise.resolve({ keepRunning: change?.keepRunning ?? false, openAtLogin: false }));
    override({ windows: { restoration: vi.fn().mockResolvedValue(false), background } as never });
    await render("#/settings");
    const keep = document.querySelector<HTMLInputElement>("[data-setting='keep-running']")!;
    expect(keep.checked).toBe(false);
    expect(document.querySelector("label[for='settings-keep-running']")?.textContent).toMatch(/^Keep running in the (menu bar|tray)$/u);
    await click(keep);
    expect(background).toHaveBeenLastCalledWith({ keepRunning: true });
    expect(keep.checked).toBe(true);
    await click(document.querySelector<HTMLInputElement>("[data-setting='open-at-login']")!);
    expect(background).toHaveBeenLastCalledWith({ openAtLogin: true });
  });

  it("moves a background switch at once, and back when the change can't be saved", async () => {
    let finish: (value: { keepRunning: boolean }) => void = () => undefined;
    const background = vi.fn((change?: { keepRunning?: boolean }) => change
      ? new Promise<{ keepRunning: boolean }>((resolve) => { finish = resolve; })
      : Promise.resolve({ keepRunning: false }));
    override({ windows: { restoration: vi.fn().mockResolvedValue(false), background } as never });
    await render("#/settings");
    const keep = document.querySelector<HTMLInputElement>("[data-setting='keep-running']")!;
    await click(keep);
    // Still saving: the switch already shows the change.
    expect(keep.checked).toBe(true);
    await act(async () => { finish({ keepRunning: true }); await tick(); });
    expect(keep.checked).toBe(true);

    background.mockImplementationOnce(() => Promise.reject(new Error("disk full")));
    await click(keep);
    await act(async () => { await tick(); await tick(); });
    expect(keep.checked).toBe(true);
    expect(document.body.textContent).toContain("This setting could not be saved.");
  });

  it("leaves out opening at login where this copy can't", async () => {
    override({ windows: { restoration: vi.fn().mockResolvedValue(false), background: vi.fn().mockResolvedValue({ keepRunning: false }) } as never });
    await render("#/settings");
    expect(document.querySelector("[data-setting='keep-running']")).not.toBeNull();
    expect(document.querySelector("[data-setting='open-at-login']")).toBeNull();
  });

  it("lists readers that import automatically and stops one", async () => {
    const removeApproval = vi.fn().mockResolvedValue(undefined);
    override({ imports: {
      listApprovals: vi.fn().mockResolvedValue([
        { readerId: "a".repeat(32), kind: "kobo", label: "KOBOeReader", sourceName: "My Kobo", approvedAt: 1, lastImportedAt: 2 },
        { readerId: "b".repeat(32), kind: "kindle", label: "Kindle", approvedAt: 1 },
      ]),
      removeApproval,
    } });
    await render("#/settings");
    const list = document.querySelector("ul[aria-label='Readers that import automatically']")!;
    expect(list.textContent).toContain("KOBOeReaderKobo · into My Kobo");
    expect(list.textContent).toContain("its source is no longer in this library");
    await click(button("Stop importing from KOBOeReader automatically"));
    expect(removeApproval).toHaveBeenCalledWith("a".repeat(32));
    expect(document.querySelector("ul[aria-label='Readers that import automatically']")?.textContent).not.toContain("KOBOeReader");
  });

  it("says what a backup includes and leaves out, beside the buttons and after saving or restoring", async () => {
    const create = vi.fn().mockResolvedValue({ fileName: "Leaflogue-backup-2026-11-23.sqlite" });
    const restore = vi.fn().mockResolvedValue({ fileName: "Leaflogue-backup-2026-11-01.sqlite", booksRestored: 2, worksRestored: { film: 1, recording: 3 } });
    override({ backups: { create, restore } });
    await render("#/settings");
    const scope = document.querySelector("dl[aria-label='What a backup holds']");
    expect(scope?.textContent).toContain("Books, films, shows, music and games with their details and links, quotes, reflections, tags, collections, threads, and history");
    for (const left of ["book files themselves", "Calibre", "reading positions", "bookmarks", "reader display settings"]) expect(scope?.textContent).toContain(left);
    await click(button("Create backup"));
    const status = () => document.querySelector("#settings-data [role='status']")?.textContent ?? "";
    expect(status()).toContain("Backup saved as Leaflogue-backup-2026-11-23.sqlite. It has your books, films, shows, music and games, quotes, reflections");
    expect(status()).toContain("but not book files, links to files and Calibre, reading positions, bookmarks, and reader settings");
    await click(button("Restore backup"));
    expect(confirmation()?.textContent).toContain("reading positions, bookmarks, and reader settings aren't in backups");
    await click(button("Choose backup", confirmation()));
    expect(status()).toContain("Restored 2 books, 1 film and 3 songs from Leaflogue-backup-2026-11-01.sqlite. Book files, links to files and Calibre, reading positions, bookmarks, and reader settings aren't in backups");
  });

  it("says to try again when an agent is reading the library, and not that the backup is bad", async () => {
    const restore = vi.fn()
      .mockRejectedValueOnce(new Error(`Error invoking remote method 'backup:restore': Error: ${LIBRARY_BEING_READ}`))
      .mockRejectedValueOnce(new Error("Error invoking remote method 'backup:restore': Error: Backup is damaged"));
    override({ backups: { restore } });
    await render("#/settings");
    const problem = () => document.querySelector("#settings-data [role='alert']")?.textContent;
    await click(button("Restore backup"));
    await click(button("Choose backup", confirmation()));
    expect(problem()).toBe(LIBRARY_BEING_READ);
    await click(button("Restore backup"));
    await click(button("Choose backup", confirmation()));
    expect(problem()).toBe("That backup could not be restored. Your current library was kept.");
  });

  it("checks for updates only when asked and asks before installing one", async () => {
    const check = vi.fn().mockResolvedValue({ state: "available", currentVersion: "0.1.0", version: "0.2.0", releasedAt: "2026-10-01T00:00:00.000Z", notesUrl: "https://github.com/Ka1Thakkar/leaflogue/releases/tag/v0.2.0" });
    const install = vi.fn();
    const setAutomaticCheck = vi.fn().mockResolvedValue({ automaticCheck: true });
    override({ updates: { check, install, setAutomaticCheck } });
    await render("#/settings");
    expect(check).not.toHaveBeenCalled();
    const automatic = Array.from(document.querySelectorAll("label")).find((label) => label.textContent?.includes("Check for updates automatically"))?.querySelector("input");
    expect(automatic?.checked).toBe(false);
    await click(automatic);
    expect(setAutomaticCheck).toHaveBeenCalledWith(true);
    await click(button("Check for updates"));
    expect(document.body.textContent).toContain("Leaflogue 0.2.0 is available.");
    await click(button("Install and restart"));
    expect(confirmation()?.textContent).toContain("checks that it was signed by Leaflogue");
    await click(button("Cancel", confirmation()));
    expect(install).not.toHaveBeenCalled();
  });

  it("switches update channel, checks the new one at once, and warns before going back to an older version", async () => {
    const setChannel = vi.fn().mockResolvedValue({
      settings: { automaticCheck: false, channel: "stable", buildChannel: "beta" },
      status: { state: "available", currentVersion: "1.1.0-beta.1", version: "1.0.0", releasedAt: "2026-12-01T00:00:00.000Z", notesUrl: "https://github.com/Ka1Thakkar/leaflogue/releases/tag/v1.0.0", downgrade: true },
    });
    const install = vi.fn();
    override({ updates: { describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "beta", buildChannel: "beta" }), setChannel, install } });
    await render("#/settings");
    await choose(labelledSelect("Update channel"), "stable");
    expect(setChannel).toHaveBeenCalledWith("stable");
    expect(document.body.textContent).toContain("Leaflogue 1.0.0 is the current stable release. It is older than this version.");
    await click(button("Install and restart"));
    expect(confirmation()?.textContent).toContain("Go back to Leaflogue 1.0.0?");
    expect(confirmation()?.textContent).toContain("may not open a library this version has already upgraded");
    await click(button("Cancel", confirmation()));
    expect(install).not.toHaveBeenCalled();
  });

  it("still warns about going back to an older version after Settings is reopened", async () => {
    const available = { state: "available", currentVersion: "1.1.0-beta.1", version: "1.0.0", releasedAt: "2026-12-01T00:00:00.000Z", notesUrl: "https://github.com/Ka1Thakkar/leaflogue/releases/tag/v1.0.0", downgrade: true };
    override({ updates: { describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "stable", buildChannel: "beta", available }), install: vi.fn() } });
    await render("#/settings");
    expect(document.body.textContent).toContain("Leaflogue 1.0.0 is the current stable release. It is older than this version.");
    await click(button("Install and restart"));
    expect(confirmation()?.textContent).toContain("Go back to Leaflogue 1.0.0?");
  });

  it("says when this build's channel differs from the saved one", async () => {
    override({ updates: { describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "stable", buildChannel: "beta" }) } });
    await render("#/settings");
    expect(document.body.textContent).toContain("This build is beta but your saved channel is stable. You'll move to stable with its next release that's newer than this one.");
  });

  it("says nothing about channels when the build matches the saved one", async () => {
    await render("#/settings");
    expect(document.body.textContent).not.toContain("This build is");
  });

  it("locks what a managed update policy decides and says who decides it", async () => {
    override({ updates: { describe: vi.fn().mockResolvedValue({ automaticCheck: true, channel: "stable", buildChannel: "stable", policy: "managed", channelLocked: "policy", automaticCheckLocked: true }) } });
    await render("#/settings");
    expect(document.querySelector("[aria-label='Update channel']")).toBeNull();
    const automatic = Array.from(document.querySelectorAll("label")).find((label) => label.textContent?.includes("Check for updates automatically"))?.querySelector("input");
    expect(automatic?.checked).toBe(true);
    expect(automatic?.disabled).toBe(true);
    expect(document.body.textContent).toContain("Updates on this computer are managed by your organisation or whoever installed Leaflogue.");
  });

  it("says updates are off when the update policy can't be read", async () => {
    const check = vi.fn().mockResolvedValue({ state: "unavailable", reason: "policy", currentVersion: "1.0.0" });
    override({ updates: { check, describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "stable", buildChannel: "stable", policy: "invalid", channelLocked: "policy", automaticCheckLocked: true }) } });
    await render("#/settings");
    expect(document.body.textContent).toContain("Updates are off because this computer's update policy couldn't be read.");
    await click(button("Check for updates"));
    expect(document.body.textContent).toContain("Updates are turned off on this computer.");
  });

  it("leaves the channel to Flathub in a Flathub copy", async () => {
    override({ updates: { describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "stable", buildChannel: "stable", channelLocked: "flatpak" }) } });
    await render("#/settings");
    expect(document.querySelector("[aria-label='Update channel']")).toBeNull();
  });

  it("explains when a channel can't be switched yet", async () => {
    override({ updates: { describe: vi.fn().mockResolvedValue({ automaticCheck: false, channel: "stable", buildChannel: "stable" }), setChannel: vi.fn().mockRejectedValue(new Error("busy")) } });
    await render("#/settings");
    await choose(labelledSelect("Update channel"), "beta");
    expect(document.body.textContent).toContain("Leaflogue couldn't switch channel. Wait for any check or update to finish, then try again.");
  });

  it("saves and applies a built-in appearance as soon as it is chosen", async () => {
    await render("#/settings");
    await pickTheme("rose-pine");
    expect(saveAppearance).toHaveBeenLastCalledWith({ themeId: "rose-pine", mode: "system" });
    await choose(labelledSelect("Appearance mode"), "dark");
    expect(saveAppearance).toHaveBeenLastCalledWith({ themeId: "rose-pine", mode: "dark" });
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    expect(document.documentElement.dataset.appearance).toBe("dark");
  });

  it("reaches and operates the appearance controls from the keyboard", async () => {
    await render("#/settings");
    const themeCard = document.querySelector<HTMLInputElement>("input[type='radio'][name='Theme']:checked");
    for (const control of [themeCard, labelledSelect("Appearance mode")]) {
      if (!control) throw new Error("An appearance control is missing");
      expect(control.getAttribute("aria-label")).toBeTruthy();
      expect(control.closest("[aria-hidden='true']")).toBeNull();
      expect(control.tabIndex).toBeGreaterThanOrEqual(0);
      control.focus();
      expect(document.activeElement).toBe(control);
    }
    // Arrow keys in a native select fire change and nothing else, so this is
    // the whole keyboard path to a new theme.
    await choose(labelledSelect("Appearance mode"), "dark");
    expect(document.documentElement.dataset.appearance).toBe("dark");
  });

  it("exports the chosen theme and applies an imported one", async () => {
    const exportTheme = vi.fn().mockResolvedValue({ fileName: "nord-custom.json", themeName: "Nord custom" });
    const imported = { ...appearanceConfiguration({ themeId: "nord", mode: "dark" }) };
    const importTheme = vi.fn().mockResolvedValue(imported);
    override({ appearance: { exportTheme, importTheme } });
    await render("#/settings");
    await click(button("Export theme"));
    expect(exportTheme).toHaveBeenCalledWith("leaflogue");
    expect(document.body.textContent).toContain("Exported Nord custom to nord-custom.json.");
    await click(button("Import theme"));
    expect(importTheme).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.theme).toBe("nord");
    expect(chosenTheme()).toBe("nord");
    expect(document.body.textContent).toContain("Imported Nord and made it your theme.");
  });

  it("lists dropped-in themes and names the files it skipped, with why", async () => {
    const custom = { ...appearanceConfiguration().themes.find(({ id }) => id === "nord")!, id: "dusk", name: "Dusk" };
    const openThemesFolder = vi.fn().mockResolvedValue("/home/reader/.config/leaflogue/themes");
    override({ appearance: { openThemesFolder, describe: vi.fn().mockResolvedValue(appearanceConfiguration(undefined, "Skipped themes/loose.json: Custom theme file permissions must be 0600", [custom])) } });
    await render("#/settings");
    const card = document.querySelector<HTMLInputElement>("input[name='Theme'][value='dusk']")?.closest("label");
    expect(card?.textContent).toContain("From your folder");
    const skipped = Array.from(document.querySelectorAll("[role='alert']")).find((element) => element.textContent?.includes("loose.json"));
    expect(skipped?.textContent).toContain("themes/loose.json: Custom theme file permissions must be 0600");
    await click(button("Open folder"));
    expect(openThemesFolder).toHaveBeenCalledOnce();
  });

  it("lets the reader choose how strongly artwork colours the page, Subtle by default", async () => {
    await render("#/settings");
    expect(document.documentElement.dataset.artwork).toBe("subtle");
    const subtle = document.querySelector<HTMLInputElement>("input[name='Artwork'][value='subtle']");
    expect(subtle?.checked).toBe(true);
    await click(document.querySelector("input[name='Artwork'][value='immersive']"));
    expect(saveAppearance).toHaveBeenLastCalledWith({ themeId: "leaflogue", mode: "system", artwork: "immersive" });
    expect(document.documentElement.dataset.artwork).toBe("immersive");
  });

  it("keeps the current theme when an import is refused", async () => {
    override({ appearance: { importTheme: vi.fn().mockRejectedValue(new Error("contrast")), exportTheme: vi.fn() } });
    await render("#/settings");
    await click(button("Import theme"));
    expect(document.body.textContent).toContain("Your current theme was kept.");
    expect(chosenTheme()).toBe("leaflogue");
  });

  const geminiConnection = { id: "gemini", provider: "gemini", label: "Google Gemini", models: ["gemini-3.8-flash", "gemini-3.5-flash-lite"], defaultModel: "gemini-3.8-flash", selectedModel: "gemini-3.8-flash", capabilities: ["chat", "structured-output"], credential: "missing" as const, consented: false, removable: false };
  const localClaudeConnection = { id: "claude-local", provider: "claude-local", label: "Claude subscription", models: ["default", "sonnet", "opus", "haiku"], defaultModel: "default", selectedModel: "default", capabilities: ["chat"], credential: "local" as const, consented: false, removable: false };
  const aiOptions = [
    { id: "gemini", models: geminiConnection.models, defaultModel: geminiConnection.defaultModel },
    { id: "claude-local", models: localClaudeConnection.models, defaultModel: "default" },
  ];

  it("offers the default Gemini catalog and shows its warning only when enabling it", async () => {
    const summary = { enabled: false, connections: [geminiConnection], providers: aiOptions.slice(0, 1) };
    const save = vi.fn().mockResolvedValue({ ...summary, enabled: true, selectedConnection: "gemini" });
    override({ ai: { describe: vi.fn().mockResolvedValue(summary), save } });
    await render("#/settings");
    expect(aiPicker()).toBeUndefined();
    expect(document.body.textContent).toContain("Switch it from the Assistant tab in the side panel");
    expect(document.body.textContent).not.toContain("Google Gemini may use free-tier prompts");
    await click(document.querySelector('input[aria-label="Enable AI features"]'));
    await click(button("Save AI settings"));
    expect(confirmation()?.textContent).toContain("Google Gemini may use free-tier prompts");
    expect(save).not.toHaveBeenCalled();
    await click(button("Continue with Google Gemini", confirmation()));
    expect(save).toHaveBeenCalledWith({ enabled: true, selectedConnection: "gemini" });
  });

  it("adds a second Claude Code sign-in with its own folder and shows whether it is signed in", async () => {
    const personal = { ...localClaudeConnection, id: "claude-local-1a2b3c4d", label: "Personal", selectedModel: "sonnet", removable: true, claudeConfigDirectory: "/Users/reader/.claude_personal" };
    const summary = { enabled: true, selectedConnection: "claude-local", connections: [geminiConnection, localClaudeConnection], providers: aiOptions };
    const saveConnection = vi.fn().mockResolvedValue({ connectionId: personal.id, summary: { ...summary, connections: [...summary.connections, personal] } });
    const localClaude = vi.fn().mockResolvedValue({ state: "ready", command: "/Users/reader/.local/bin/claude", plan: "pro" });
    override({ ai: { describe: vi.fn().mockResolvedValue(summary), saveConnection, localClaude } });
    await render("#/settings");
    expect(localClaude).toHaveBeenCalledWith("claude-local");
    expect(document.querySelector("ul[aria-label='AI connections']")?.textContent).toContain("signed in (pro plan)");

    await click(button("Add connection"));
    const form = document.querySelector<HTMLFormElement>("form[aria-label='Add AI connection']")!;
    expect(form.querySelector("input[aria-label='AI API key']")).toBeNull();
    await type(form.querySelector("input[aria-label='Connection name']"), "Personal");
    await type(form.querySelector("input[aria-label='Claude folder']"), "/Users/reader/.claude_personal");
    await click(button("Save connection", form));
    expect(saveConnection).toHaveBeenCalledWith({
      provider: "claude-local", label: "Personal", model: "default", claudeCommand: null, claudeConfigDirectory: "/Users/reader/.claude_personal",
    });
    expect(document.querySelector("ul[aria-label='AI connections']")?.textContent).toContain("Personal · Claude subscription");
    expect(button("Remove")).toBeDefined();
  });

  it.each(["openai", "custom-agent"])("configures %s from Settings and leaves per-chat model selection in the sidebar", async provider => {
    const summary = { enabled: false, connections: [geminiConnection], providers: [{ id: provider, models: [], defaultModel: "" }] };
    const saveConnection = vi.fn().mockResolvedValue({ connectionId: "saved", summary });
    override({ ai: { describe: vi.fn().mockResolvedValue(summary), saveConnection } });
    await render("#/settings"); await click(button("Add connection"));
    await type(document.querySelector('input[aria-label="Connection name"]'), "Personal");
    await typeArea("Available models", "small-v1\nlarge-v1");
    if (provider === "custom-agent") {
      expect(document.querySelector('input[aria-label="AI API key"]')).toBeNull();
      await type(document.querySelector('input[aria-label="Agent executable"]'), "~/.local/bin/my-wrapper");
      await typeArea("Agent arguments", "--serve-once\nmy model");
    } else await type(document.querySelector('input[aria-label="AI API key"]'), "private-key");
    expect(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Available models"]')?.value).toBe("small-v1\nlarge-v1");
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Connection name"]')?.value).toBe("Personal");
    const form = document.querySelector('form[aria-label="Add AI connection"]')!;
    expect(button("Save connection", form)?.disabled).toBe(false);
    await click(button("Save connection", form));
    expect(saveConnection).toHaveBeenCalledWith({ provider, label: "Personal", model: "small-v1", models: ["small-v1", "large-v1"], ...(provider === "custom-agent" ? { agentCommand: "~/.local/bin/my-wrapper", agentArgs: ["--serve-once", "my model"] } : { apiKey: "private-key" }) });
    expect(aiPicker()).toBeUndefined();
  });

  it("keeps dictionary meanings and recent lookups when switching tools", async () => {
    const lookupWord = vi.fn(async (word: string) => ({ word, definitions: [{ partOfSpeech: "noun" as const, definition: `Meaning of ${word}`, synonyms: ["shelter"] }] }));
    override({ system: { lookupWord } }); await render();
    await click(document.querySelector('button[aria-label="Open context panel"]'));
    // The library is not a work's page, so it offers no Reader: the Assistant leads.
    expect(document.querySelector("#context-reader-tab")).toBeNull();
    expect(document.querySelector("#context-assistant-tab")?.getAttribute("aria-selected")).toBe("true");
    await selectSidebar("dictionary");
    await type(document.querySelector('#dictionary-word'), "haven");
    await click(button("Define", document.querySelector('#context-dictionary')!));
    expect(lookupWord).toHaveBeenLastCalledWith("haven");
    expect(document.querySelector('#context-dictionary')?.textContent).toContain("Meaning of haven");
    await click(button("shelter", document.querySelector('#context-dictionary')!));
    expect(lookupWord).toHaveBeenLastCalledWith("shelter");
    await selectSidebar("assistant"); await selectSidebar("dictionary");
    expect(document.querySelector('#context-dictionary')?.textContent).toContain("Meaning of shelter");
    expect(document.querySelector('[aria-label="Recent lookups"]')?.textContent).toContain("haven");
    await act(async () => { window.dispatchEvent(new CustomEvent("leaflogue:reader-define", { detail: "respite" })); await tick(); await tick(); });
    expect(lookupWord).toHaveBeenLastCalledWith("respite");
  });

  it("adds a personal Codex subscription without an API key", async () => {
    const codex = { ...localClaudeConnection, id: "codex-local", provider: "codex-local", label: "Codex subscription", models: ["default"] };
    const summary = { enabled: false, connections: [codex], providers: [{ id: "codex-local", models: ["default"], defaultModel: "default" }] };
    const saveConnection = vi.fn().mockResolvedValue({ connectionId: "codex-personal", summary });
    override({ ai: { describe: vi.fn().mockResolvedValue(summary), saveConnection } });
    await render("#/settings");
    await click(button("Add connection"));
    const form = document.querySelector<HTMLFormElement>("form[aria-label='Add AI connection']")!;
    expect(form.querySelector("input[aria-label='AI API key']")).toBeNull();
    await type(form.querySelector("input[aria-label='Connection name']"), "Personal");
    await type(form.querySelector("input[aria-label='Codex folder']"), "/Users/reader/.codex_personal");
    await click(button("Save connection", form));
    expect(saveConnection).toHaveBeenCalledWith({ provider: "codex-local", label: "Personal", model: "default", codexCommand: null, codexConfigDirectory: "/Users/reader/.codex_personal" });
  });

  it("protects an unsaved provider secret from accidental in-app navigation", async () => {
    override({ ai: { describe: vi.fn().mockResolvedValue({ enabled: false, connections: [geminiConnection], providers: aiOptions.slice(0, 1) }) } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    await render("#/settings");
    await click(button("Edit"));
    const key = document.querySelector<HTMLInputElement>('input[aria-label="AI API key"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(key, "unsaved-secret");
      key.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
    });
    await click(document.querySelector('a[href="#/library"]'));
    expect(confirm).toHaveBeenLastCalledWith("Leave Settings? Your unsaved changes will be discarded.");
    expect(window.location.hash).toBe("#/settings");
    expect(document.querySelector("dialog[data-settings-overlay]")).not.toBeNull();
  });

  it("shows a terminal error when appearance configuration cannot be read", async () => {
    describeAppearance.mockRejectedValueOnce(new Error("unreadable"));
    await render("#/settings");
    expect(Array.from(document.querySelectorAll("[role='alert']")).some((alert) => alert.textContent?.includes("current safe theme was kept"))).toBe(true);
    expect(document.body.textContent).not.toContain("Reading appearance…");
  });

  it("shows the effective filesystem layout and cannot check an unsaved connection", async () => {
    await render("#/settings");
    const storage = Array.from(document.querySelectorAll("details"))
      .find((element) => element.textContent?.includes("Storage locations"));
    expect(storage?.textContent).toContain(".config/leaflogue/config.json");
    expect(button("Check connection")?.disabled).toBe(true);
    expect(button("Sync now")?.disabled).toBe(true);
    expect(document.body.textContent).not.toContain("Connected. This database has not been initialized");
  });

  it("runs PostgreSQL sync only from the explicit Settings action", async () => {
    const summary = { configured: true, provider: "postgres", source: "config", host: "db.example", database: "leaflogue", transport: "tls" } as const;
    const run = vi.fn().mockResolvedValue({ status: "complete", bootstrapped: 1, pushed: 3, superseded: 1, pulled: 2 });
    describeRemote.mockResolvedValue(summary);
    override({ sync: { run } });
    await render("#/settings");
    expect(run).not.toHaveBeenCalled();
    await click(button("Sync now"));
    expect(run).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("Sync complete. 3 sent, 2 received, 1 already current.");
  });

  it("shows that a PostgreSQL connection is saved without revealing it", async () => {
    describeRemote.mockResolvedValue({ configured: true, provider: "postgres", source: "config", host: "db.example", database: "leaflogue", transport: "tls" });
    await render("#/settings");
    const remote = Array.from(document.querySelectorAll("details")).find((element) => element.querySelector("summary")?.textContent?.includes("Remote library"));
    expect(remote?.querySelector("summary")?.textContent).toContain("PostgreSQL · db.example");
    const url = remote?.querySelector<HTMLInputElement>('input[type="password"]');
    expect(url?.placeholder).toContain("••••");
    expect(url?.placeholder).toContain("leave blank to keep");
    expect(url?.required).toBe(false);
    expect(url?.value).toBe("");
  });

  it("shows an incompatible Convex error without contradictory initialization guidance", async () => {
    const summary = { configured: true, provider: "convex", source: "config", host: "quiet-otter-123.convex.cloud", deployment: "quiet-otter-123", transport: "tls" } as const;
    describeRemote.mockResolvedValue(summary);
    checkRemote.mockResolvedValue({ ...summary, reachable: true, initialized: false, problem: "This desktop supports Convex schema 6; the deployment reports schema 7." });
    await render("#/settings");
    await click(button("Check connection"));
    expect(document.querySelector("[role='alert']")?.textContent).toContain("deployment reports schema 7");
    expect(container?.textContent).not.toContain("database has not been initialized");
    expect(button("Initialize schema")).toBeUndefined();
  });

  it("saves a Convex sync key write-only and offers Sync now only once a key is saved", async () => {
    const withoutKey = { configured: true, provider: "convex", source: "config", host: "quiet-otter-123.convex.cloud", deployment: "quiet-otter-123", transport: "tls", syncKeySaved: false } as const;
    const save = vi.fn().mockResolvedValue({ ...withoutKey, syncKeySaved: true });
    const run = vi.fn().mockResolvedValue({ status: "complete", bootstrapped: 0, pushed: 1, superseded: 0, pulled: 0 });
    describeRemote.mockResolvedValue(withoutKey);
    override({ remote: { save }, sync: { run } });
    await render("#/settings");
    expect(button("Sync now")).toBeUndefined();
    const key = container!.querySelector<HTMLInputElement>('input[type="password"][minlength="32"]')!;
    expect(key.required).toBe(true);
    const secret = "k".repeat(44);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(key, secret);
      key.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
    });
    await click(button("Save connection"));
    expect(save).toHaveBeenCalledWith({ provider: "convex", deploymentUrl: "", location: "default", syncKey: secret });
    expect(key.value).toBe("");
    expect(document.body.textContent).not.toContain(secret);
    await click(button("Sync now"));
    expect(run).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("Sync complete. 1 sent");
  });

  it("asks before preserving an over-limit legacy attachment as a standalone note", async () => {
    const noteId = "99999999-9999-4999-8999-999999999999" as NoteId;
    const summary = { configured: true, provider: "convex", source: "config",
      host: "quiet-otter-123.convex.cloud", deployment: "quiet-otter-123",
      transport: "tls", syncKeySaved: true } as const;
    const run = vi.fn()
      .mockResolvedValueOnce({ status: "migration-review-required", bootstrapped: 0, pushed: 0,
        superseded: 0, pulled: 0, migration: { updated: 2, detached: 0,
          reviewNoteId: noteId, reviewReason: "oversized" } })
      .mockResolvedValueOnce({ status: "complete", bootstrapped: 0, pushed: 0,
        superseded: 0, pulled: 0, migration: { updated: 1, detached: 1 } });
    describeRemote.mockResolvedValue(summary);
    override({ sync: { run } });
    await render("#/settings");
    await click(button("Sync now"));
    expect(confirmation()?.textContent).toContain("reflection on the whole book");
    expect(run).toHaveBeenCalledOnce();
    await click(button("Keep and continue", confirmation()));
    expect(run).toHaveBeenNthCalledWith(1);
    expect(run).toHaveBeenNthCalledWith(2, { confirmDetachNoteId: noteId });
    expect(document.body.textContent).toContain("preserved 1 as standalone notes");
  });

  it("exports the local library and reports a useful receipt", async () => {
    await render("#/settings");
    await click(button("Export your library"));
    await click(Array.from(document.querySelectorAll("label")).find((label) => label.textContent?.startsWith("JSON"))?.querySelector("input"));
    await click(button("Export", document.querySelector("dialog[open]") as HTMLElement));
    expect(createExport).toHaveBeenCalledOnce();
    expect(Array.from(document.querySelectorAll("[role='status']"))
      .some((element) => element.textContent?.includes("Exported 2 books, 5 films, shows, albums, songs or games, 3 quotes, and 4 reflections to Leaflogue-library.json.")))
      .toBe(true);
  });

  it("exports Markdown into a folder and names it", async () => {
    const createMarkdown = vi.fn().mockResolvedValue({ folderName: "Leaflogue Markdown 2026-10-05", booksExported: 2, worksExported: 1, highlightsExported: 3, notesExported: 4 });
    override({ exports: { createMarkdown } });
    await render("#/settings");
    await click(button("Export your library"));
    const archived = Array.from(document.querySelectorAll("label")).find((label) => label.textContent?.includes("Include archived items"))?.querySelector("input");
    expect(archived?.checked).toBe(true);
    await click(archived);
    await click(button("Export", document.querySelector("dialog[open]") as HTMLElement));
    expect(createMarkdown).toHaveBeenCalledWith({ includeArchived: false });
    expect(document.body.textContent).toContain("Saved 2 books and 1 film, show, album, song or game as Markdown in “Leaflogue Markdown 2026-10-05”.");
  });
});

describe("in the web app", () => {
  async function asWebApp(patch: Parameters<typeof override>[0] = {}) {
    const current = await bridge().system.getCapabilities();
    const host = { kind: "web", backend: "server", account: "reader@example.test" } as const;
    // The bridge names its host at once; the capabilities say so again once read.
    override({ ...patch, host, system: { ...patch.system, getCapabilities: vi.fn().mockResolvedValue({ ...current, host }) } });
  }

  it("says the library is online instead of on this computer", async () => {
    await asWebApp();
    await render();
    const state = document.querySelector(".ui-header [role='status']");
    expect(state?.textContent).toBe("Saved online");
    const button = document.querySelector<HTMLButtonElement>(".ui-header .ll-sync-button");
    expect(button?.getAttribute("title")).toBe("Saved online. Signed in as reader@example.test");
    expect(button?.disabled).toBe(true);
  });

  it("keeps Settings to what a browser can do, with a way to sign out", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    await asWebApp({ session: { signOut } });
    await render("#/settings");
    const text = document.body.textContent ?? "";
    expect(text).toContain("Signed in as reader@example.test.");
    for (const hidden of ["Storage locations", "Backups", "Updates", "Your data", "Remote library", "Import theme"]) expect(text).not.toContain(hidden);
    expect(document.querySelector("input[aria-label='AI API key']")).toBeNull();
    await click(button("Sign out"));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("names the reader's Convex deployment and offers another", async () => {
    const current = await bridge().system.getCapabilities();
    const changeDeployment = vi.fn().mockResolvedValue(undefined);
    override({
      session: { signOut: vi.fn(), changeDeployment },
      system: { getCapabilities: vi.fn().mockResolvedValue({ ...current, host: { kind: "web", backend: "convex", deployment: "https://quiet-otter-123.convex.cloud", account: "reader@example.test" } }) },
    });
    await render("#/settings");
    expect(document.body.textContent).toContain("Your library is on quiet-otter-123.convex.cloud.");
    await click(button("Use a different deployment"));
    expect(changeDeployment).toHaveBeenCalledOnce();
  });

  it("imports from a chosen file, not a folder or a plugged-in reader", async () => {
    const listReaders = vi.fn().mockResolvedValue([{ id: "a".repeat(32), kind: "kobo", label: "KOBOeReader" }]);
    await asWebApp({ imports: { listReaders } });
    await render("#/import");
    expect(button("Choose file")).toBeDefined();
    expect(button("Choose folder")).toBeUndefined();
    expect(listReaders).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Files are read in this browser");
  });

  it("connects a reader's drive in a browser that can, and opens its import straight away", async () => {
    const kobo = { id: "a".repeat(32), kind: "kobo", label: "KOBOeReader" } as const;
    const connectReader = vi.fn().mockResolvedValue(kobo);
    const chooseReader = vi.fn().mockRejectedValue(new Error("unreadable"));
    await asWebApp({ imports: { connectReader, chooseReader, listReaders: vi.fn().mockResolvedValue([]) } });
    await render("#/import");
    expect(document.body.textContent).toContain("Connect a Kobo, Kindle, PocketBook, Tolino or KOReader drive, or a folder of Boox exports, once");
    await click(button("Connect a reader's drive"));
    expect(connectReader).toHaveBeenCalledOnce();
    expect(chooseReader).toHaveBeenCalledWith(kobo.id);
  });

  it("says why a drive the browser stopped reading can't import, and asks again on a click", async () => {
    const waiting = { id: "a".repeat(32), kind: "kindle", label: "Kindle", access: "needs-permission" } as const;
    const allowReader = vi.fn().mockResolvedValue(undefined);
    await asWebApp({ imports: { connectReader: vi.fn(), allowReader, listReaders: vi.fn().mockResolvedValue([waiting]) } });
    await render("#/import");
    expect(document.body.textContent).toContain("Your browser needs your OK to read Kindle again.");
    expect(button("Import from Kindle")).toBeUndefined();
    await click(button("Allow reading Kindle"));
    expect(allowReader).toHaveBeenCalledWith(waiting.id);
  });

  it("customises the dashboards with Leaflogue's own widgets only", async () => {
    const evaluate = vi.fn();
    await asWebApp({ widgets: { evaluate } });
    await render("#/statistics");
    await click(button("Customise"));
    const tray = document.querySelector("[aria-label='Add widgets']");
    expect(tray).not.toBeNull();
    expect(button("New widget")).toBeUndefined();
    expect(button("Import widgets")).toBeUndefined();
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("hides the themes folder and theme files, which live on a computer", async () => {
    await asWebApp();
    await render("#/settings");
    expect(document.body.textContent).not.toContain("Themes folder");
    expect(button("Open folder")).toBeUndefined();
    expect(button("Export theme")).toBeUndefined();
    expect(Array.from(document.querySelectorAll("nav[aria-label='Settings sections'] button")).map((section) => section.textContent)).toEqual(["Appearance", "Library", "Automatic import", "Account", "Optional AI"]);
  });
});

describe("first-run setup", () => {
  it("shows exact storage paths and completes a local-only setup", async () => {
    const current = await bridge().system.getCapabilities();
    const completeSetup = vi.fn().mockResolvedValue({ ...current, setupRequired: false });
    override({ system: {
      getCapabilities: vi.fn().mockResolvedValue({ ...current, setupRequired: true }),
      completeSetup,
    } });
    await render("#/library");
    const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="setup-title"]');
    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent).toContain(current.storagePaths.configFile);
    expect(dialog?.textContent).toContain(current.storagePaths.libraryFile);
    await click(button("Continue", dialog ?? document));
    expect(dialog?.textContent).toContain("Would you like a remote library?");
    await click(button("Continue", dialog ?? document));
    expect(dialog?.textContent).toContain("Remote sync");
    expect(dialog?.textContent).toContain("Not configured");
    await click(button("Open Leaflogue", dialog ?? document));
    expect(completeSetup).toHaveBeenCalledOnce();
    expect(document.querySelector('dialog[aria-labelledby="setup-title"]')).toBeNull();
    // The wizard has no trigger to return focus to; the reader starts at the page.
    expect(document.activeElement?.id).toBe("content");
  });

  it("can defer optional services without saving a remote credential", async () => {
    const current = await bridge().system.getCapabilities();
    const completeSetup = vi.fn().mockResolvedValue({ ...current, setupRequired: false });
    const save = vi.fn();
    override({
      system: { getCapabilities: vi.fn().mockResolvedValue({ ...current, setupRequired: true }), completeSetup },
      remote: { save },
    });
    await render("#/library");
    await click(button("Set up later"));
    expect(completeSetup).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a PostgreSQL URL transiently and reviews only redacted connection state", async () => {
    const current = await bridge().system.getCapabilities();
    const save = vi.fn().mockResolvedValue({ configured: true, provider: "postgres", source: "config", host: "db.example.test", database: "leaflogue", transport: "tls" });
    const check = vi.fn().mockResolvedValue({ configured: true, provider: "postgres", source: "config", host: "db.example.test", database: "leaflogue", transport: "tls", reachable: true, initialized: true, schemaVersion: 7 });
    override({
      system: { getCapabilities: vi.fn().mockResolvedValue({ ...current, setupRequired: true }) },
      remote: { save, check },
    });
    await render("#/library");
    const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="setup-title"]')!;
    await click(button("Continue", dialog));
    const postgres = Array.from(dialog.querySelectorAll("label")).find((label) => label.textContent?.includes("PostgreSQL"));
    await click(postgres);
    await click(button("Continue", dialog));
    const input = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
    const secret = "postgresql://reader:very-secret@db.example.test/leaflogue?sslmode=require";
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, secret);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
    });
    await click(button("Save and check", dialog));
    expect(save).toHaveBeenCalledWith({ provider: "postgres", databaseUrl: secret, location: "default" });
    expect(check).toHaveBeenCalledOnce();
    expect(dialog.textContent).toContain("db.example.test");
    expect(dialog.textContent).not.toContain("very-secret");
  });
});

describe("library", () => {
  const books: Book[] = [
    { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 },
    { id: secondBookId, title: "The Left Hand of Darkness", authors: ["Ursula K. Le Guin"], status: "unread", archived: false, createdAt: 1, updatedAt: 2, revision: 1, highlightCount: 0 },
  ];
  const collection = { id: collectionId, name: "Quiet wonders", description: "Close attention", bookCount: 1, createdAt: 1, updatedAt: 1, revision: 1 } as const;
  const tag = { id: tagId, name: "Revisit", bookCount: 1, highlightCount: 0, createdAt: 1, updatedAt: 1, revision: 1 } as const;

  function installLibrary() {
    let currentBooks = books.map((book) => ({ ...book }));
    let history: ReadingStatusEvent[] = [{ id: "72ed4f39-f7e7-40ae-8c5b-450ce678c0e1" as never, bookId: firstBookId, status: "reading", source: "reader", changedAt: 1, bookRevision: 1 }];
    const listReadingStatusHistory = vi.fn().mockImplementation(async () => ({ events: history, hasMore: false }));
    const setBookReadingStatus = vi.fn().mockImplementation(async ({ id, status, expectedRevision }: SetBookReadingStatus) => {
      const updated = { ...currentBooks.find((book) => book.id === id)!, status, revision: expectedRevision + 1 };
      currentBooks = currentBooks.map((book) => book.id === id ? updated : book);
      const event = { id: "83fe504a-081a-4ced-99dc-b6141266e1f2" as never, bookId: id, status, source: "reader" as const, changedAt: 2, bookRevision: updated.revision };
      history = [event, ...history];
      return { changed: true, book: updated, event };
    });
    const setBookCompletionDate = vi.fn().mockImplementation(async ({ id, completedOn, expectedRevision }: SetBookCompletionDate) => {
      const current = currentBooks.find((book) => book.id === id)!;
      const updated = { ...current, completedOn, revision: expectedRevision + 1 };
      currentBooks = currentBooks.map((book) => book.id === id ? updated : book);
      return updated;
    });
    const setBookCollection = vi.fn().mockResolvedValue({ bookId: firstBookId, collectionIds: [], tagIds: [tagId], highlightTags: [] });
    const updateCollection = vi.fn().mockResolvedValue(collection);
    const createHighlight = vi.fn().mockResolvedValue(entry());
    const ensure = vi.fn().mockResolvedValue({
      selection: { id: "582d4f52-e5cb-455f-a314-278b9253758e", localDay: "2026-09-24", timezone: "UTC", highlightId, candidateDigest: "a", recentHighlightIds: [], selectedAt: 1, updatedAt: 1, revision: 1 },
      passage: { highlightId, bookId: firstBookId, bookTitle: "Piranesi", authors: ["Susanna Clarke"], text: "Every room of the House keeps its weather.", notes: [] },
      hasAlternatives: true,
    });
    override({
      library: {
        listBooks: vi.fn().mockImplementation(async () => currentBooks),
        getBookContents: vi.fn().mockImplementation(async (id: BookId) => ({ book: currentBooks.find((book) => book.id === id), highlights: await listed(id), standaloneNotes: [] })),
        listHighlights: vi.fn().mockImplementation(async (query: HighlightQuery) => ({ entries: query.bookId === firstBookId ? [entry()] : [], hasMore: false })),
        listReadingStatusHistory,
        setBookReadingStatus,
        setBookCompletionDate,
        createHighlight,
      },
      organization: {
        listCollections: vi.fn().mockResolvedValue([collection]),
        listTags: vi.fn().mockResolvedValue([tag]),
        getBook: vi.fn().mockImplementation(async (id) => ({ bookId: id, collectionIds: id === firstBookId ? [collectionId] : [], tagIds: id === firstBookId ? [tagId] : [], highlightTags: [] })),
        updateCollection,
        setBookCollection,
      },
      daily: { ensure },
    });
    return { createHighlight, ensure, listReadingStatusHistory, setBookCollection, setBookCompletionDate, setBookReadingStatus, updateCollection };
  }

  it("filters the shelf by collection and tag and sorts it like the reference", async () => {
    installLibrary();
    await render();
    const titles = () => Array.from(document.querySelectorAll("a[aria-label^='Open '] h2")).map((heading) => heading.textContent);
    expect(titles()).toEqual(["Piranesi", "The Left Hand of Darkness"]);
    await choose(labelledSelect("Sort by"), "recent");
    expect(titles()).toEqual(["The Left Hand of Darkness", "Piranesi"]);
    await choose(labelledSelect("Collection"), collectionId);
    expect(titles()).toEqual(["Piranesi"]);
    await choose(labelledSelect("Collection"), "");
    await choose(labelledSelect("Tag"), tagId);
    expect(titles()).toEqual(["Piranesi"]);
  });

  it("opens on its counts, today's quote and the shelf, leaving the dashboard to Statistics", async () => {
    installLibrary();
    await render();
    expect(Array.from(document.querySelectorAll("[aria-label='Library counts'] dt")).map((term) => term.textContent)).toEqual(["Works", "Quote", "Threads"]);
    expect(button("Customise")).toBeUndefined();
    expect(document.querySelector("main")?.textContent).not.toContain("Today's highlight");
  });

  it("keeps the shelf's tab, search and sort when the reader comes back from a work", async () => {
    installLibrary();
    await render();
    await choose(labelledSelect("Sort by"), "recent");
    await type(document.querySelector<HTMLInputElement>("input[data-page-search]"), "Piranesi");
    await visit(`#/library/${firstBookId}`);
    await visit("#/library");
    expect(document.querySelector<HTMLInputElement>("input[data-page-search]")?.value).toBe("Piranesi");
    expect(Array.from(document.querySelectorAll("a[aria-label^='Open '] h2")).map((heading) => heading.textContent)).toEqual(["Piranesi"]);
    expect(labelledSelect("Sort by")?.textContent).toContain("Recent");
  });

  it("reaches the archived shelf from the tab row, when anything is archived", async () => {
    installLibrary();
    const archived = { id: "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b", medium: "film", title: "Arrival", authors: [], status: "watched", details: {}, archived: true, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 0 } as const;
    override({ works: { list: vi.fn().mockImplementation(async (query?: { includeArchived?: boolean }) => ({ items: [...books.map((book) => ({ ...book, medium: "book" as const, details: {} })), ...(query?.includeArchived ? [archived] : [])], hasMore: false })) } });
    await render();
    const toggle = () => button("Archived 1");
    expect(toggle()?.getAttribute("aria-pressed")).toBe("false");
    await click(toggle());
    expect(document.querySelector("h1")?.textContent).toBe("Archived");
    expect(document.querySelector("a[aria-label='Open Arrival']")).not.toBeNull();
    expect(toggle()?.getAttribute("aria-pressed")).toBe("true");
    await click(toggle());
    expect(document.querySelector("h1")?.textContent).toBe("Your library");
  });

  it("leaves out who made a film when nobody is named, rather than saying the author is unknown", async () => {
    installLibrary();
    const film = { id: "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b", medium: "film", title: "Arrival", authors: [], status: "watched", details: {}, archived: false, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 0 } as const;
    override({ works: { list: vi.fn().mockResolvedValue({ items: [...books.map((book) => ({ ...book, medium: "book" as const, details: {} })), film], hasMore: false }) } });
    await render();
    const card = document.querySelector<HTMLElement>("a[aria-label='Open Arrival']");
    expect(card?.textContent).toContain("Arrival");
    expect(card?.textContent).not.toContain("unknown");
  });

  it("keeps episodes on their show's page, off the shelf", async () => {
    installLibrary();
    const show = { id: "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b", medium: "show", title: "Mushishi", authors: ["Artland"], status: "reading", details: {}, archived: false, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 0 } as const;
    const episode = { ...show, id: "7b6c5d4e-3f2a-4b1c-8d9e-0f1a2b3c4d5e", medium: "episode", title: "The Green Seat" } as const;
    override({ works: { list: vi.fn().mockResolvedValue({ items: [...books.map((book) => ({ ...book, medium: "book" as const, details: {} })), show, episode], hasMore: false }) } });
    await render();
    expect(document.querySelector("a[aria-label='Open The Green Seat']")).toBeNull();
    expect(Array.from(document.querySelectorAll("[role='tablist'][aria-label='Medium'] [role='tab']")).map((tab) => tab.textContent)).toEqual(["All 3", "Books 2", "Shows 1"]);
  });

  it("shelves every medium together, with medium tabs and each medium's own status words", async () => {
    installLibrary();
    const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
    const film = { id: filmId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 2 } as const;
    override({ works: { list: vi.fn().mockResolvedValue({ items: [...books.map((book) => ({ ...book, medium: "book" as const, details: {} })), film], hasMore: false }) } });
    await render();
    const tabs = (label: string) => Array.from(document.querySelectorAll(`[role='tablist'][aria-label='${label}'] [role='tab']`));
    expect(tabs("Medium").map((tab) => tab.textContent)).toEqual(["All 3", "Books 2", "Films 1"]);
    await click(tabs("Medium").find((tab) => tab.textContent === "Films 1"));
    expect(Array.from(document.querySelectorAll("a[aria-label^='Open '] h2")).map((heading) => heading.textContent)).toEqual(["Perfect Days"]);
    // One row: the medium tabs, then the status in this medium's words beside the layout.
    expect(tabs("Status")).toEqual([]);
    await act(async () => { labelledSelect("Status")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await tick(); await tick(); });
    expect(Array.from(document.querySelectorAll("[role='option']")).map((option) => option.textContent?.replace("✓", ""))).toEqual(["All 1", "Watched 1"]);
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await tick(); });
    const card = document.querySelector("a[aria-label='Open Perfect Days']");
    expect(card?.getAttribute("href")).toBe(`#/works/${filmId}`);
    expect(card?.textContent).toContain("Watched");
  });

  it("spotlights today's quote above the shelf, with a quote of the day for each medium behind its cover", async () => {
    installLibrary();
    const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
    const film = { id: filmId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 3 } as const;
    const filmQuote = entry({ id: "0d3b8f6e-1c2a-4e5f-9a7b-8c6d5e4f3a21" as HighlightId, bookId: filmId, bookTitle: "Perfect Days", authors: ["Wim Wenders"], medium: "film", text: "Next time is next time. Now is now.", location: { version: 1, kind: "time", at: 3735, speaker: "Hirayama" }, createdAt: 9 });
    const listHighlights = vi.fn().mockImplementation(async (query: HighlightQuery) =>
      query.bookId === filmId ? { entries: [filmQuote], hasMore: true } : { entries: [], hasMore: false });
    override({
      library: { listHighlights },
      works: {
        list: vi.fn().mockResolvedValue({ items: [...books.map((book) => ({ ...book, medium: "book" as const, details: {}, highlightCount: 2 })), film], hasMore: false }),
        getDailyMedia: vi.fn().mockResolvedValue({ media: ["book", "film"], revision: 1 }),
      },
    });
    await render();
    const spotlight = document.querySelector("section[aria-label=\"Today's quote\"]");
    // The day's quote leads, the same one Statistics shows.
    expect(spotlight?.querySelector("blockquote")?.textContent).toBe("Every room of the House keeps its weather.");
    expect(spotlight?.querySelector("a[aria-label='Open this quote in Piranesi']")?.getAttribute("href")).toBe(`#/library/${firstBookId}?highlight=${highlightId}`);
    // Each other medium picks its own quote for the day: one work, one quote, at a place fixed by the day.
    // Reading the work, not the medium, keeps it one indexed read on the web.
    const filmRead = listHighlights.mock.calls.map(([query]) => query as HighlightQuery).find((query) => query.bookId === filmId);
    expect(filmRead).toEqual({ bookId: filmId, sort: "oldest", offset: filmRead!.offset, limit: 1 });
    expect(filmRead!.offset).toBeGreaterThanOrEqual(0);
    expect(filmRead!.offset).toBeLessThan(3);
    const media = spotlight?.querySelector("[role='group'][aria-label='Quote of the day by medium']");
    // Only the other media's covers: the day's own is already the big one.
    const choices = () => Array.from(spotlight?.querySelectorAll("[role='group'] button") ?? []).map((choice) => choice.getAttribute("aria-label"));
    expect(choices()).toEqual(["Film: Perfect Days"]);
    await click(media?.querySelector("button[aria-label='Film: Perfect Days']"));
    expect(spotlight?.querySelector("blockquote")?.textContent).toBe("Next time is next time. Now is now.");
    expect(choices()).toEqual(["Book: Piranesi"]);
    // The cover and Open go to the same place: the film's page at this quote.
    expect(spotlight?.querySelector("a[aria-label='Open this quote in Perfect Days']")?.getAttribute("href")).toMatch(new RegExp(`^#/works/${filmId}\\?highlight=`));
    expect(spotlight?.querySelector("a[aria-label='Open film']")?.getAttribute("href")).toBe(spotlight?.querySelector("a[aria-label='Open this quote in Perfect Days']")?.getAttribute("href"));
    // Where the line comes from, and what to do with it, in a source strip as in the mockup.
    expect(spotlight?.querySelector("cite")?.textContent).toBe("1:02:15 · Hirayama");
    expect(Array.from(spotlight?.querySelectorAll("[data-spot-actions] > a, [data-spot-actions] > button") ?? []).map((action) => action.getAttribute("aria-label") || action.textContent)).toEqual(["Open film", "Add quote", "Add to thread"]);
  });

  it("keeps a single medium's quote of the day without covers to switch between", async () => {
    installLibrary();
    override({ works: { getDailyMedia: vi.fn().mockResolvedValue({ media: ["book", "film"], revision: 1 }) } });
    await render();
    const spotlight = document.querySelector("section[aria-label=\"Today's quote\"]");
    expect(spotlight?.querySelector("blockquote")?.textContent).toBe("Every room of the House keeps its weather.");
    expect(spotlight?.querySelector("[role='group']")).toBeNull();
  });

  it("washes the spotlight in its cover's art and colour once the cover resolves", async () => {
    installLibrary();
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue(books.map((book) => ({ ...book, coverUrl: "https://covers.example/piranesi.jpg" }))) },
      covers: { resolve: vi.fn().mockResolvedValue({ url: "leaflogue-cover://piranesi", accent: "#7a4b2c" }) },
    });
    await render();
    const spotlight = document.querySelector<HTMLElement>("section[aria-label=\"Today's quote\"]");
    expect(spotlight?.style.getPropertyValue("--art")).toBe('url("leaflogue-cover://piranesi")');
    expect(spotlight?.style.getPropertyValue("--tint")).toBe("#7a4b2c");
  });

  it("shows the shelf as covers until the reader picks cards, and remembers the pick", async () => {
    installLibrary();
    await render();
    const card = () => document.querySelector("a[aria-label='Open Piranesi']");
    expect(card()?.textContent).not.toContain("Quotes");
    await click(button("Cards", document.querySelector("[role='group'][aria-label='Layout']") ?? document));
    expect(card()?.textContent).toContain("Quotes");
    act(() => root?.unmount());
    root = createRoot(container!);
    await render();
    expect(card()?.textContent).toContain("Quotes");
    expect(button("Cards")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("opens a film on its own work page under the library", async () => {
    installLibrary();
    const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
    const film = { id: filmId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 0 } as const;
    const getContents = vi.fn().mockResolvedValue({ work: film, highlights: [], standaloneNotes: [] });
    override({ works: { getContents } });
    await render(`#/works/${filmId}`);
    expect(getContents).toHaveBeenCalledWith(filmId);
    expect(document.querySelector("h1")?.textContent).toBe("Perfect Days");
    expect(document.querySelector("main")?.textContent).toContain("Directed by Wim Wenders");
    expect(document.querySelector("nav a[aria-current='page']")?.textContent).toContain("Library");
  });

  it("keeps today's highlight on Statistics and asks for another only on request", async () => {
    const { ensure } = installLibrary();
    await render("#/statistics");
    const daily = document.querySelector("[aria-labelledby='daily-heading']");
    expect(daily?.textContent).toContain("Every room of the House keeps its weather.");
    expect(daily?.querySelector("a[aria-label^='Open ']")?.getAttribute("href")).toBe(`#/library/${firstBookId}?highlight=${highlightId}`);
    await click(button("Another passage", daily ?? document));
    expect(ensure).toHaveBeenLastCalledWith(expect.objectContaining({ another: true }));
  });

  it("marks and focuses the passage a link opens on the book page", async () => {
    installLibrary();
    await render(`#/library/${firstBookId}?highlight=${highlightId}`);
    const article = document.getElementById(`highlight-${highlightId}`);
    expect(article?.getAttribute("aria-current")).toBe("true");
    expect(article?.hasAttribute("data-focused")).toBe(true);
    expect(document.activeElement).toBe(article);
    expect(document.querySelectorAll("article[data-focused]")).toHaveLength(1);
  });

  it("does not show a daily card before any passage exists", async () => {
    installLibrary();
    const statistics = await window.leaflogue.statistics.get();
    override({
      library: { listBooks: vi.fn().mockResolvedValue(books.map((book) => ({ ...book, highlightCount: 0 }))) },
      statistics: { get: vi.fn().mockResolvedValue({ ...statistics, totals: { ...statistics.totals, highlights: 0, notes: 0 }, days: [], books: [] }) },
    });
    await render();
    expect(document.querySelector("[aria-labelledby='daily-heading']")).toBeNull();
  });

  it("renames a collection without discarding its stored description", async () => {
    const { updateCollection } = installLibrary();
    await render();
    await click(button("Collections"));
    await click(button("Rename Quiet wonders"));
    const form = document.querySelector<HTMLInputElement>(`#collection-${collectionId}`)?.closest("form");
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(updateCollection).toHaveBeenCalledWith({ id: collectionId, name: "Quiet wonders", description: "Close attention", expectedRevision: 1 });
  });

  it("changes reading status and refreshes its visible timeline", async () => {
    const { setBookReadingStatus } = installLibrary();
    await render(`#/library/${firstBookId}`);
    const status = labelledSelect("Reading status");
    expect(status?.value).toBe("reading");
    await choose(status, "paused");
    expect(setBookReadingStatus).toHaveBeenCalledWith({ id: firstBookId, status: "paused", expectedRevision: 1 });
    expect(document.querySelector("[aria-label='Reading history']")?.textContent).toContain("Paused");
    expect(labelledSelect("Reading status")?.value).toBe("paused");
  });

  it("renders a resolved cover and applies its sampled accent to the book workspace", async () => {
    installLibrary();
    const source = "https://covers.openlibrary.org/b/isbn/9781635575637-L.jpg";
    override({
      library: { getBookContents: vi.fn().mockResolvedValue({ book: { ...books[0], coverUrl: source }, highlights: [], standaloneNotes: [] }) },
      covers: { resolve: vi.fn().mockResolvedValue({ url: "leaflogue://cover/abc", accent: "rgb(235 111 146)" }), cancel: vi.fn().mockResolvedValue(undefined) },
    });
    await render(`#/library/${firstBookId}`);
    const image = document.querySelector<HTMLImageElement>('img[alt="Cover of Piranesi"]');
    expect(image?.getAttribute("src")).toBe("leaflogue://cover/abc");
    expect(document.querySelector<HTMLElement>('[style*="--book-accent"]')?.style.getPropertyValue("--book-accent")).toBe("rgb(235 111 146)");
  });

  it("lays a book out as a film's page is: counts in the hero, no empty pin card, its reading stats folded into the side", async () => {
    installLibrary();
    const piranesi: Work = { id: firstBookId, medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 };
    override({ works: { get: vi.fn().mockResolvedValue(piranesi) } });
    await render(`#/library/${firstBookId}`);
    const hero = document.querySelector("section[aria-label='About this book']");
    expect(hero?.querySelector("h1")?.textContent).toBe("Piranesi");
    expect(document.querySelector("figure[aria-label='Pinned quote']")).toBeNull();
    // Rankings and charts are there when wanted, not in the way.
    expect(hero?.textContent).not.toContain("Avg length");
    const stats = document.querySelector<HTMLDetailsElement>("details[aria-label='Reading stats']");
    expect(stats?.open).toBe(false);
    expect(stats?.textContent).toContain("Avg length");
    expect(stats?.closest("[data-side]")).not.toBeNull();
  });

  it("says each thing once at the top of a book's page", async () => {
    installLibrary();
    const piranesi: Work = { id: firstBookId, medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 };
    const finished = { ...books[0]!, status: "finished" as const, completedOn: "2026-09-24" };
    override({
      works: { get: vi.fn().mockResolvedValue(piranesi) },
      library: { getBookContents: vi.fn().mockImplementation(async () => ({ book: finished, highlights: await listed(firstBookId), standaloneNotes: [] })) },
    });
    await render(`#/library/${firstBookId}`);
    const hero = document.querySelector("section[aria-label='About this book']");
    // The finish date lives in Details, the quote count in the tabs, the author in the byline.
    expect(hero?.querySelector("[data-eyebrow]")?.textContent).toBe("Finished");
    expect(hero?.querySelector("[aria-label='Counts']")).toBeNull();
    // The tabs say what's below; no heading repeats it.
    const writing = document.querySelector("section[aria-label='Book highlights']");
    expect(writing?.querySelector("[role='tablist']")?.previousElementSibling).toBeNull();
  });

  it("washes the book's page in its cover's art, as a film's page is", async () => {
    installLibrary();
    override({
      library: { getBookContents: vi.fn().mockResolvedValue({ book: { ...books[0], coverUrl: "https://covers.example/piranesi.jpg" }, highlights: [], standaloneNotes: [] }) },
      covers: { resolve: vi.fn().mockResolvedValue({ url: "leaflogue-cover://piranesi", accent: "#7a4b2c" }), cancel: vi.fn().mockResolvedValue(undefined) },
    });
    await render(`#/library/${firstBookId}`);
    const page = document.querySelector<HTMLElement>("[data-book-page]");
    expect(page?.style.getPropertyValue("--art")).toBe('url("leaflogue-cover://piranesi")');
    expect(page?.closest("[data-artwork-workspace]")?.querySelector("[data-shared-art-stage]")).not.toBeNull();
  });

  it("pins one of a book's passages beside its title", async () => {
    installLibrary();
    const quote = entry();
    const piranesi: Work = { id: firstBookId, medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 };
    const pinQuote = vi.fn().mockImplementation(async ({ highlightId: pinned, expectedRevision }: { highlightId: HighlightId | null; expectedRevision: number }) =>
      ({ ...piranesi, revision: expectedRevision + 1, ...(pinned ? { pinnedHighlightId: pinned } : {}) }));
    override({
      works: { get: vi.fn().mockResolvedValue(piranesi), pinQuote },
      library: {
        getBookContents: vi.fn().mockResolvedValue({ book: books[0], highlights: [quote], standaloneNotes: [] }),
        listHighlights: vi.fn().mockResolvedValue({ entries: [quote], hasMore: false }),
      },
    });
    await render(`#/library/${firstBookId}`);
    // Nothing pinned yet: no empty card, just the pin on each quote.
    expect(document.querySelector("figure[aria-label='Pinned quote']")).toBeNull();
    await click(await passageAction("Pin to the top of this page"));
    expect(pinQuote).toHaveBeenCalledWith({ workId: firstBookId, highlightId: quote.id, expectedRevision: 1 });
    expect(document.querySelector("figure[aria-label='Pinned quote'] blockquote")?.textContent).toBe("Every room of the House keeps its weather.");
  });

  it("keeps a saved status when only its history refresh fails", async () => {
    const { listReadingStatusHistory, setBookReadingStatus } = installLibrary();
    await render(`#/library/${firstBookId}`);
    listReadingStatusHistory.mockRejectedValueOnce(new Error("refresh unavailable"));
    await choose(labelledSelect("Reading status"), "paused");
    expect(setBookReadingStatus).toHaveBeenCalledOnce();
    expect(labelledSelect("Reading status")?.value).toBe("paused");
    expect(document.querySelector("[role='alert']")?.textContent).toContain("Reading history could not be refreshed.");
    expect(document.body.textContent).not.toContain("changed elsewhere");
  });

  it("edits a finished book's completion date in place", async () => {
    const { setBookCompletionDate } = installLibrary();
    await render(`#/library/${firstBookId}`);
    await choose(labelledSelect("Reading status"), "finished");
    const completionDate = document.querySelector<HTMLInputElement>("input[aria-label='Completion date']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(completionDate, "2024-02-29");
      completionDate.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
      await tick();
    });
    expect(setBookCompletionDate).toHaveBeenCalledWith({ id: firstBookId, completedOn: "2024-02-29", expectedRevision: 2 });
    expect(document.querySelector<HTMLInputElement>("input[aria-label='Completion date']")?.value).toBe("2024-02-29");
  });

  it("discloses a truncated timeline and preserves state after a stale mutation", async () => {
    const { listReadingStatusHistory, setBookReadingStatus } = installLibrary();
    listReadingStatusHistory.mockResolvedValue({ events: [{ id: "72ed4f39-f7e7-40ae-8c5b-450ce678c0e1" as never, bookId: firstBookId, status: "reading", source: "reader", changedAt: 1, bookRevision: 1 }], hasMore: true });
    await render(`#/library/${firstBookId}`);
    expect(document.body.textContent).toContain("Showing the latest 100 changes.");
    setBookReadingStatus.mockRejectedValueOnce(new Error("stale revision"));
    await choose(labelledSelect("Reading status"), "paused");
    expect(labelledSelect("Reading status")?.value).toBe("reading");
    expect(document.body.textContent).toContain("changed elsewhere");
  });

  it("edits metadata as one revision-checked replacement and resets a field from its import", async () => {
    installLibrary();
    const updateBookMetadata = vi.fn().mockImplementation(async (input: UpdateBookMetadata) => ({ ...books[0], ...input, revision: input.expectedRevision + 1 }));
    override({ library: {
      updateBookMetadata,
      getBookContents: vi.fn().mockResolvedValue({ book: { ...books[0], language: "en", publisher: "My edition" }, highlights: [], standaloneNotes: [] }),
      getMetadataSource: vi.fn().mockResolvedValue({ sourceName: "Kobo Clara", lastSeenAt: 1, values: { title: "Piranesi", authors: ["Susanna Clarke"], publisher: "Bloomsbury", language: "en" } }),
    } });
    await render(`#/library/${firstBookId}`);

    await click(button("Edit metadata"));
    const form = document.querySelector<HTMLFormElement>("main form")!;
    form.querySelector<HTMLInputElement>("input[name='title']")!.value = " Piranesi (annotated) ";
    form.querySelector<HTMLTextAreaElement>("textarea[name='authors']")!.value = "Susanna Clarke; A. Reader";
    await act(async () => { form.requestSubmit(); await tick(); await tick(); });
    expect(updateBookMetadata).toHaveBeenLastCalledWith({
      id: firstBookId, expectedRevision: 1, title: " Piranesi (annotated) ", authors: ["Susanna Clarke", "A. Reader"], publisher: "My edition", language: "en",
    });
    expect(document.querySelector("h1")?.textContent).toBe(" Piranesi (annotated) ");

    await click(button("Reset metadata field"));
    const dialog = document.querySelector("dialog[open]")!;
    expect(Array.from(dialog.querySelectorAll("li strong")).map(({ textContent }) => textContent)).toEqual(["Title", "Authors", "Publisher"]);
    const publisherRow = Array.from(dialog.querySelectorAll("li")).find((row) => row.textContent?.includes("Publisher"))!;
    await click(button("Reset", publisherRow));
    expect(updateBookMetadata).toHaveBeenLastCalledWith(expect.objectContaining({ expectedRevision: 2, publisher: "Bloomsbury", title: " Piranesi (annotated) " }));
  });

  it("removes a book from a collection through the searchable picker", async () => {
    const { setBookCollection } = installLibrary();
    await render(`#/library/${firstBookId}`);
    const picker = Array.from(document.querySelectorAll("details")).find((details) => details.querySelector("summary")?.textContent?.startsWith("Collections"));
    const option = Array.from(picker?.querySelectorAll<HTMLInputElement>("input[type='checkbox']") ?? [])
      .find((input) => input.closest("label")?.textContent?.includes("Quiet wonders"));
    expect(option?.checked).toBe(true);
    await click(option);
    expect(setBookCollection).toHaveBeenCalledWith({ bookId: firstBookId, collectionId, included: false });
  });

  it("restores or deletes several archived items at once, deleting only once the Undo has gone", async () => {
    const archived = (id: BookId, title: string): Book => ({ id, title, authors: [], status: "unread", archived: true, createdAt: 1, updatedAt: 1, revision: 4, highlightCount: 0 });
    const deleteBook = vi.fn().mockResolvedValue(undefined);
    const setBookArchived = vi.fn().mockResolvedValue({ bookId: firstBookId, archived: false, revision: 5, updatedAt: 2 });
    override({ library: { listBooks: vi.fn().mockImplementation(async (query?: { includeArchived?: boolean }) => query?.includeArchived ? [archived(firstBookId, "Piranesi"), archived(secondBookId, "Jonathan Strange")] : []), deleteBook, setBookArchived } });
    await render("#/library");
    await click(button("Filters"));
    await choose(labelledSelect("Shelf"), "archived");
    await click(button("Select"));
    const card = (title: string) => document.querySelector<HTMLElement>(`[role='checkbox'][aria-label='Select ${title}']`)!;
    await click(card("Piranesi"));
    expect(card("Piranesi").getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).toContain("1 item selected");
    await click(button("Delete permanently"));
    // Gone from the shelf at once, but nothing is sent until the Undo has gone.
    expect(document.body.textContent).not.toContain("Piranesi");
    expect(deleteBook).not.toHaveBeenCalled();
    await click(button("Undo"));
    expect(document.body.textContent).toContain("Piranesi");
    await click(button("Select"));
    await click(button("Select all 2"));
    await click(button("Delete permanently"));
    await act(async () => { flushDeletes(); await tick(); await tick(); });
    expect(deleteBook).toHaveBeenCalledWith({ id: firstBookId, expectedRevision: 4 });
    expect(deleteBook).toHaveBeenCalledWith({ id: secondBookId, expectedRevision: 4 });
    expect(setBookArchived).not.toHaveBeenCalled();
  });

  it("sets the status of several works at once, with one Undo", async () => {
    const shelf = (id: BookId, title: string): Book => ({ id, title, authors: [], status: "unread", archived: false, createdAt: 1, updatedAt: 1, revision: 4, highlightCount: 0 });
    const setStatus = vi.fn().mockImplementation(async ({ id, status }: SetBookReadingStatus) => ({ changed: true, work: { ...shelf(id, "x"), medium: "book", details: {}, status, revision: 5 } }));
    override({ library: { listBooks: vi.fn().mockResolvedValue([shelf(firstBookId, "Piranesi"), shelf(secondBookId, "Jonathan Strange")]) }, works: { setStatus } });
    await render("#/library");
    await click(button("Select"));
    await click(button("Select all 2"));
    await choose(labelledSelect("Set status"), "finished");
    await act(async () => { await tick(); await tick(); });
    expect(setStatus).toHaveBeenCalledWith({ id: firstBookId, status: "finished", expectedRevision: 4 });
    expect(setStatus).toHaveBeenCalledWith({ id: secondBookId, status: "finished", expectedRevision: 4 });
    await click(button("Undo"));
    await act(async () => { await tick(); await tick(); });
    expect(setStatus).toHaveBeenCalledWith({ id: firstBookId, status: "unread", expectedRevision: 5 });
  });

  it("offers to tidy statuses the library's writing disagrees with", async () => {
    installLibrary();
    const statistics = await window.leaflogue.statistics.get();
    const unread: Book = { id: firstBookId, title: "Piranesi", authors: [], status: "unread", archived: false, createdAt: 1, updatedAt: 1, revision: 4, highlightCount: 3 };
    const setStatus = vi.fn().mockImplementation(async ({ status }: SetBookReadingStatus) => ({ changed: true, work: { ...unread, medium: "book", details: {}, status, revision: 5 } }));
    override({
      library: { listBooks: vi.fn().mockResolvedValue([unread]) },
      statistics: { get: vi.fn().mockResolvedValue({ ...statistics, books: [{ bookId: firstBookId, title: "Piranesi", authors: [], status: "unread", highlights: 3, notes: 0, activeDays: 1, averageLength: 10, lastDay: "2026-12-01" }] }) },
      works: { setStatus },
    });
    await render("#/library");
    await act(async () => { await tick(); await tick(); });
    await click(button("Tidy statuses (1)"));
    const dialog = document.querySelector<HTMLElement>("dialog[open]")!;
    expect(dialog.textContent).toContain("Has quotes or reflections, but is marked as not started");
    expect(labelledSelect("New status for Piranesi")?.textContent).toContain("Reading");
    await choose(labelledSelect("New status for Piranesi"), "finished");
    await click(button("Change 1 status", dialog));
    expect(setStatus).toHaveBeenCalledWith({ id: firstBookId, status: "finished", expectedRevision: 4 });
  });

  it("restores several archived items at once", async () => {
    const archived: Book = { id: firstBookId, title: "Piranesi", authors: [], status: "unread", archived: true, createdAt: 1, updatedAt: 1, revision: 4, highlightCount: 0 };
    const setBookArchived = vi.fn().mockResolvedValue({ bookId: firstBookId, archived: false, revision: 5, updatedAt: 2 });
    override({ library: { listBooks: vi.fn().mockImplementation(async (query?: { includeArchived?: boolean }) => query?.includeArchived ? [archived] : []), setBookArchived } });
    await render("#/library");
    await click(button("Filters"));
    await choose(labelledSelect("Shelf"), "archived");
    await click(button("Select"));
    await click(document.querySelector<HTMLElement>("[role='checkbox'][aria-label='Select Piranesi']")!);
    await click(button("Restore"));
    expect(setBookArchived).toHaveBeenCalledWith({ id: firstBookId, archived: false, expectedRevision: 4 });
  });

  it("keeps the extra highlight filters behind a Filters toggle and counts the active ones", async () => {
    installLibrary();
    await render("#/highlights");
    const toggle = button("Filters")!;
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    await click(toggle);
    expect(panel.hidden).toBe(false);
    await choose(labelledSelect("Reflections"), "with");
    expect(toggle.textContent).toContain("1");
  });

  it("keeps a thread and ⋯ in the passage's strip, and its other actions as named rows under ⋯", async () => {
    installLibrary();
    await render(`#/library/${firstBookId}`);
    const passage = document.querySelector(`#highlight-${highlightId}`);
    expect(passage?.textContent).toContain("Every room of the House keeps its weather.");
    const strip = passage?.querySelector("[data-meta]") ?? document;
    for (const name of ["Add to thematic thread", "More passage actions"]) {
      const control = button(name, strip);
      expect(control?.getAttribute("title")).toBe(name);
      expect(control?.textContent?.trim()).toBe("");
    }
    await click(button("More passage actions", strip));
    const rows = Array.from(document.querySelectorAll("[role='menuitem']"), (row) => row.textContent?.trim());
    // Every action the strip has no button for, the colour included, is a named row here.
    expect(rows).toEqual(expect.arrayContaining(["Highlight colour", "Add a reflection", "Manage tags", "Edit quote", "Delete highlight"]));
    expect(button("Add quote")?.textContent).toContain("Add quote");
  });

  it("gives a Writing card the same strip: open, a thread, and ⋯, without leaving the page", async () => {
    installLibrary();
    override({ library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }) } });
    await render("#/highlights");
    const strip = document.querySelector("[data-passages] > article[aria-label^='Highlight from'] [data-meta]") ?? document;
    expect(strip.querySelector("a[aria-label$='at this quote']")).not.toBeNull();
    for (const name of ["Add to thematic thread", "More passage actions"]) expect(button(name, strip)?.getAttribute("title")).toBe(name);
    await click(button("More passage actions", strip));
    const rows = Array.from(document.querySelectorAll("[role='menuitem']"), (row) => row.textContent?.trim());
    // Every action the strip has no button for, the colour included, is a named row here.
    expect(rows).toEqual(expect.arrayContaining(["Highlight colour", "Add a reflection", "Manage tags", "Edit quote", "Delete highlight"]));
    // Opening the menu is not opening the card: Writing stays put.
    expect(window.location.hash).toBe("#/highlights");
  });

  it("creates a passage and its first note through one atomic mutation", async () => {
    const { createHighlight } = installLibrary();
    await render(`#/library/${firstBookId}`);
    await click(button("Add quote"));
    const form = document.querySelector("textarea[name='text']")!.closest("form")!;
    form.querySelector<HTMLTextAreaElement>("textarea[name='text']")!.value = "A remembered passage";
    form.querySelector<HTMLTextAreaElement>("textarea[name='note']")!.value = "Why it matters";
    await act(async () => { form.requestSubmit(); await tick(); await tick(); });
    expect(createHighlight).toHaveBeenCalledWith({
      bookId: firstBookId,
      text: "A remembered passage",
      noteMarkdown: "Why it matters",
    });
  });

  it("looks a film up online and fills the form with what it finds, for the reader to check", async () => {
    installLibrary();
    const create = vi.fn().mockImplementation(async (input: NewWork) => ({ ...input, id: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41", status: "unread", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 }));
    const searchWorks = vi.fn().mockResolvedValue({ source: "wikidata", items: [{
      provider: "wikidata", providerId: "Q20022969", medium: "film", title: "Arrival", authors: ["Denis Villeneuve"],
      releaseYear: 2016, durationSeconds: 6960, cast: ["Amy Adams", "Jeremy Renner"], coverUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Arrival.jpg/500px-Arrival.jpg",
    }] });
    override({ works: { create }, catalog: { search: vi.fn(), searchWorks } });
    await render("#/library");
    await click(button("Add to library"));
    await choose(labelledSelect("What are you adding?"), "film");
    const region = document.querySelector<HTMLElement>("[role='region'][aria-label='Add film']");
    await type(region?.querySelector<HTMLInputElement>("input[type='search']"), "arrival");
    await act(async () => { region?.querySelector<HTMLFormElement>("form[aria-label='Look up a film']")?.requestSubmit(); await tick(); await tick(); });
    expect(searchWorks).toHaveBeenCalledWith("film", "arrival");
    await click(button("Use Arrival (2016)", region ?? document));
    const form = region?.querySelector<HTMLFormElement>("form[aria-label='Film details']");
    expect(form?.querySelector<HTMLInputElement>("[name='title']")?.value).toBe("Arrival");
    expect(form?.querySelector<HTMLInputElement>("[name='durationSeconds']")?.value).toBe("116");
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(create).toHaveBeenCalledWith({
      medium: "film", title: "Arrival", authors: ["Denis Villeneuve"], releaseYear: 2016,
      coverUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Arrival.jpg/500px-Arrival.jpg",
      details: { durationSeconds: 6960, credits: [{ role: "Cast", name: "Amy Adams" }, { role: "Cast", name: "Jeremy Renner" }] },
    });
  });

  it("adds an anime as a show that says it is anime", async () => {
    installLibrary();
    const create = vi.fn().mockImplementation(async (input: NewWork) => ({ ...input, details: input.details ?? {}, authors: input.authors ?? [], id: firstBookId, status: "unread", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 }));
    override({ works: { create, getContents: vi.fn().mockResolvedValue(undefined) }, catalog: { search: vi.fn(), searchWorks: vi.fn() } });
    await render("#/library");
    await click(button("Add to library"));
    await choose(labelledSelect("What are you adding?"), "anime");
    const region = document.querySelector<HTMLElement>("[role='region'][aria-label='Add anime']");
    expect(region?.querySelector("form[aria-label='Look up an anime']")).not.toBeNull();
    const form = region?.querySelector<HTMLFormElement>("form[aria-label='Anime details']");
    await type(form?.querySelector("input[name='title']"), "Frieren");
    expect(button("Add anime", form ?? document)).toBeDefined();
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(create).toHaveBeenCalledWith({ medium: "show", title: "Frieren", authors: [], details: { format: "anime" } });
  });

  it("adds a film with its director, year, running time and cast, then opens the film's page", async () => {
    installLibrary();
    const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
    const saved = vi.fn();
    const create = vi.fn().mockImplementation(async (input: NewWork) => {
      const work = { ...input, details: input.details ?? {}, authors: input.authors ?? [], id: filmId, status: "unread", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 };
      saved(work);
      return work;
    });
    override({ works: { create, getContents: vi.fn().mockImplementation(async () => ({ work: saved.mock.calls[0]?.[0], highlights: [], standaloneNotes: [] })) } });
    await render("#/library");
    await click(button("Add to library"));
    await choose(labelledSelect("What are you adding?"), "film");
    const form = document.querySelector<HTMLFormElement>("[role='region'][aria-label='Add film'] form");
    const field = (name: string) => form?.querySelector<HTMLInputElement>(`[name='${name}']`);
    await type(field("title"), "Perfect Days");
    form!.querySelector<HTMLTextAreaElement>("[name='authors']")!.value = "Wim Wenders";
    await type(field("releaseYear"), "2023");
    await type(field("durationSeconds"), "124");
    await click(button("Add credit", form ?? document));
    await choose(labelledSelect("Credit 1 role"), "Cast");
    await type(form?.querySelector<HTMLInputElement>("[aria-label='Credit 1 name']"), "Koji Yakusho");
    await type(form?.querySelector<HTMLInputElement>("[aria-label='Credit 1 character']"), "Hirayama");
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(create).toHaveBeenCalledWith({
      medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], releaseYear: 2023,
      details: { durationSeconds: 7440, credits: [{ role: "Cast", name: "Koji Yakusho", character: "Hirayama" }] },
    });
    expect(window.location.hash).toBe(`#/works/${filmId}`);
  });

  it("places the cursor in a dialog form's first field when it opens", async () => {
    installLibrary();
    await render("#/library");
    // Browsers refuse focus inside a closed dialog, which this DOM does not
    // model, so record whether the dialog was already open at focus time.
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const openWhenFocused = new Map<string, boolean>();
    focus.mockImplementation(function (this: HTMLElement) {
      const name = this.getAttribute("name");
      if (name) openWhenFocused.set(name, this.closest("dialog")?.open === true);
    });
    try {
      await click(button("Add to library"));
    } finally {
      focus.mockRestore();
    }
    expect(openWhenFocused.get("title")).toBe(true);
  });

  it("replaces an empty book's empty state with its first new passage", async () => {
    const { createHighlight } = installLibrary();
    let saved: HighlightListEntry[] = [];
    const listHighlights = vi.fn().mockImplementation(async () => ({ entries: saved, hasMore: false }));
    createHighlight.mockImplementation(async () => {
      saved = [entry({ text: "The first passage kept here." })];
      return saved[0];
    });
    override({ library: { listHighlights } });
    await render(`#/library/${firstBookId}`);
    // Nothing kept yet: the empty state alone, without a list's tabs and filters.
    expect(document.body.textContent).toContain("No quotes yet");
    expect(document.querySelector("section[aria-label='Book highlights'] [role='tablist']")).toBeNull();
    expect(listHighlights).not.toHaveBeenCalled();

    await click(button("Add quote"));
    const form = document.querySelector("textarea[name='text']")!.closest("form")!;
    form.querySelector<HTMLTextAreaElement>("textarea[name='text']")!.value = "The first passage kept here.";
    await act(async () => { form.requestSubmit(); await tick(); await tick(); });

    expect(listHighlights).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("The first passage kept here.");
    expect(document.body.textContent).not.toContain("No quotes yet");
  });
});

describe("work page", () => {
  const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
  const film = (overrides: Partial<Work<"film">> = {}): Work<"film"> => ({
    id: filmId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], releaseYear: 2023, status: "unread", details: {},
    archived: false, createdAt: 1, updatedAt: 3, revision: 1, highlightCount: 0, ...overrides,
  });
  /** A work and its quotes: the given ones, else those the test's listHighlights returns, as the library keeps both in step. */
  function installWork(work: Work = film(), highlights?: readonly HighlightListEntry[]) {
    let current = work;
    const getContents = vi.fn().mockImplementation(async () => ({ work: current, highlights: highlights ?? await listed(current.id), standaloneNotes: [] }));
    const setStatus = vi.fn().mockImplementation(async ({ status, expectedRevision }: SetBookReadingStatus) => {
      current = { ...current, status, revision: expectedRevision + 1 } as Work;
      return { changed: true, work: current };
    });
    override({ works: { getContents, setStatus } });
    return { getContents, setStatus };
  }

  it("shows a work with nothing kept as its empty state alone, with nothing to pin or filter", async () => {
    installWork();
    await render(`#/works/${filmId}`);
    const writing = document.querySelector("section[aria-label='Quotes and reflections']");
    expect(writing?.textContent).toContain("No quotes yet");
    expect(writing?.querySelector("[role='tablist']")).toBeNull();
    expect(writing?.querySelector("input[type='search']")).toBeNull();
    expect(document.querySelector("figure[aria-label='Pinned quote']")).toBeNull();
  });

  it("sends a book link that names a film, from a thread or the daily quote, to the film's page", async () => {
    installWork();
    override({ library: { getBookContents: vi.fn().mockResolvedValue(null) }, works: { get: vi.fn().mockResolvedValue(film()) } });
    await render(`#/library/${filmId}`);
    await act(async () => { await tick(); await tick(); });
    // One route for every work: the film's own page opens at the link it came from.
    expect(document.querySelector("[data-work-page]")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Book not found");
  });

  it("heads a film's page as the mockup does: who made it and what to add", async () => {
    installWork(film({ highlightCount: 2, details: { credits: [
      { role: "Writer", name: "Takuma Takasaki" },
      { role: "Cast", name: "Koji Yakusho", character: "Hirayama" },
      { role: "Cast", name: "Tokio Emoto" },
      { role: "Cast", name: "Arisa Nakano" },
    ] } }));
    await render(`#/works/${filmId}`);
    const hero = document.querySelector("[data-work-page] section");
    expect(Array.from(hero?.querySelectorAll("[data-byline] > span") ?? []).map((part) => part.textContent)).toEqual(["Directed by Wim Wenders", "Written by Takuma Takasaki", "Starring Koji Yakusho, Tokio Emoto", "Film · 2023"]);
    expect(button("Add quote", hero ?? document)).toBeDefined();
  });

  it("sorts a film's writing into all, its quotes, and its notes", async () => {
    const quote = entry({ bookId: filmId, bookTitle: "Perfect Days", medium: "film", text: "Next time is next time. Now is now." });
    const note = { id: "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d" as NoteId, bookId: filmId, markdown: "The toilets are a quiet joke about care.", origin: "reader" as const, createdAt: 2, updatedAt: 2, revision: 1 };
    const getContents = vi.fn().mockResolvedValue({ work: film({ highlightCount: 1 }), highlights: [quote], standaloneNotes: [note] });
    override({ works: { getContents }, library: { listHighlights: vi.fn().mockResolvedValue({ entries: [quote], hasMore: false }) } });
    await render(`#/works/${filmId}`);
    const writing = document.querySelector("section[aria-label='Quotes and reflections']");
    const tabs = () => Array.from(writing?.querySelectorAll("[role='tablist'] [role='tab']") ?? []);
    expect(tabs().map((tab) => tab.textContent)).toEqual(["All 2", "Quotes 1", "Reflections 1"]);
    expect(writing?.textContent).toContain("quiet joke about care");
    expect(writing?.textContent).toContain("Now is now.");
    await click(tabs()[2]);
    expect(writing?.textContent).toContain("quiet joke about care");
    expect(writing?.textContent).not.toContain("Now is now.");
    await click(tabs()[1]);
    expect(writing?.textContent).not.toContain("quiet joke about care");
    expect(writing?.textContent).toContain("Now is now.");
  });

  it("captures a reflection on the open film from anywhere with ⇧⌘N", async () => {
    installWork();
    const createNote = vi.fn().mockResolvedValue({ id: "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d", bookId: filmId, markdown: "", origin: "reader", createdAt: 1, updatedAt: 1, revision: 1 });
    override({
      library: { createNote },
      works: { list: vi.fn().mockResolvedValue({ items: [film()], hasMore: false }) },
    });
    await render(`#/works/${filmId}`);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "N", shiftKey: true, ctrlKey: true, bubbles: true })); await tick(); await tick(); });
    const dialog = document.querySelector<HTMLElement>("dialog[open]");
    expect(dialog?.querySelector("h2")?.textContent).toBe("Capture");
    expect(labelledSelect("Saving to")?.textContent).toContain("Perfect Days");
    await click(button("Reflection", dialog ?? document));
    const text = dialog?.querySelector<HTMLTextAreaElement>("textarea[name='text']");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(text, "A film about the gift of routine.");
      text?.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
    });
    await act(async () => { dialog?.querySelector("form")?.requestSubmit(); await tick(); await tick(); });
    expect(createNote).toHaveBeenCalledWith({ bookId: filmId, markdown: "A film about the gift of routine." });
  });

  it("writes a reflection on the open film with ⌥⌘N, and offers nothing where no work is open", async () => {
    installWork();
    override({ works: { list: vi.fn().mockResolvedValue({ items: [film()], hasMore: false }) } });
    await render("#/library");
    const reflect = () => new KeyboardEvent("keydown", { key: "n", code: "KeyN", altKey: true, ctrlKey: true, bubbles: true, cancelable: true });
    const unused = reflect();
    await act(async () => { window.dispatchEvent(unused); await tick(); });
    expect(unused.defaultPrevented).toBe(false);
    expect(document.querySelector("dialog[open]")).toBeNull();
    await visit(`#/works/${filmId}`);
    await act(async () => { window.dispatchEvent(reflect()); await tick(); await tick(); });
    const dialog = document.querySelector<HTMLElement>("dialog[open]");
    expect(dialog?.querySelector("h2")?.textContent).toBe("Capture");
    expect(button("Reflection", dialog ?? document)?.getAttribute("aria-pressed")).toBe("true");
    expect(labelledSelect("Saving to")?.textContent).toContain("Perfect Days");
  });

  it("manages album tracks using containment, without deleting songs", async () => {
    const album = { ...film(), medium: "album", title: "Album", authors: ["Artist"], status: "unread" } as unknown as Work;
    const song = { ...album, id: firstBookId, medium: "recording", title: "Song" } as Work;
    const link = { id: "6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d", kind: "contains", fromWorkId: album.id, toWorkId: song.id, disc: 1, position: 1, revision: 1, createdAt: 1, updatedAt: 1 };
    let links = [link];
    installWork(album);
    const createContained = vi.fn().mockResolvedValue({ work: song, link });
    const createLink = vi.fn().mockImplementation(async () => { links = [link]; return link; });
    const updateLink = vi.fn().mockImplementation(async (input: typeof link) => { links = [{ ...input, revision: 2 }]; return links[0]; });
    const deleteLink = vi.fn().mockImplementation(async () => { links = []; });
    override({ works: {
      get: vi.fn().mockResolvedValue(song), list: vi.fn().mockResolvedValue({ items: [song], hasMore: false }),
      listLinks: vi.fn().mockImplementation(async () => ({ items: links, hasMore: false })), createContained, createLink, updateLink, deleteLink,
    } });
    await render(`#/works/${album.id}`);
    const panel = () => document.querySelector("section[aria-labelledby='album-tracks-heading']")!;
    // One disc: just the track number; actions are icons beside the row, not a row of buttons.
    const row = () => panel().querySelector("li");
    expect(row()?.querySelector("a")?.textContent).toBe("1Song");
    expect(Array.from(row()?.querySelectorAll("button") ?? []).filter((control) => !control.closest("dialog")).map((control) => control.textContent?.trim())).toEqual(["", ""]);
    await click(button("Edit track number for Song", panel()));
    let dialog = document.querySelector<HTMLElement>("dialog[open]")!;
    await type(dialog.querySelector("input[name='position']"), "3");
    await act(async () => { dialog.querySelector("form")?.requestSubmit(); await tick(); await tick(); });
    expect(updateLink).toHaveBeenCalledWith(expect.objectContaining({ id: link.id, expectedRevision: 1, disc: 1, position: 3 }));
    expect(row()?.querySelector("a")?.textContent).toBe("3Song");
    await click(button("Remove Song from album", panel()));
    // Removing goes at once with an Undo, and is only sent once the Undo has gone.
    expect(panel().querySelector("li")).toBeNull();
    expect(deleteLink).not.toHaveBeenCalled();
    await click(button("Undo"));
    expect(row()?.querySelector("a")?.textContent).toBe("3Song");
    await click(button("Remove Song from album", panel()));
    await act(async () => { flushDeletes(); await tick(); await tick(); });
    expect(deleteLink).toHaveBeenCalledWith({ id: link.id, expectedRevision: 2 });
    expect(panel().querySelector("li")).toBeNull();
    await click(button("Add song", panel()));
    dialog = document.querySelector<HTMLElement>("dialog[open]")!;
    await type(dialog.querySelector("input[name='title']"), "New song");
    await act(async () => { dialog.querySelector("form")?.requestSubmit(); await tick(); await tick(); });
    expect(createContained).toHaveBeenCalledWith({ parentId: album.id, work: { medium: "recording", title: "New song", authors: ["Artist"], details: {} }, disc: 1, position: 1 });
    await click(button("Add song", panel()));
    dialog = document.querySelector<HTMLElement>("dialog[open]")!;
    await choose(labelledSelect("Song source"), "existing");
    await act(async () => { await tick(); await tick(); });
    await choose(labelledSelect("Song"), song.id);
    await act(async () => { dialog.querySelector("form")?.requestSubmit(); await tick(); await tick(); });
    expect(createLink).toHaveBeenCalledWith({ kind: "contains", fromWorkId: album.id, toWorkId: song.id, disc: 1, position: 1 });
  });

  it("links a song back to its containing album", async () => {
    const album = { ...film(), medium: "album", title: "Album" } as unknown as Work;
    const song = { ...album, id: firstBookId, medium: "recording", title: "Song" } as Work;
    installWork(song);
    override({ works: {
      get: vi.fn().mockResolvedValue(album),
      listLinks: vi.fn().mockResolvedValue({ items: [{ id: "link", kind: "contains", fromWorkId: album.id, toWorkId: song.id }], hasMore: false }),
    } });
    await render(`#/works/${song.id}`);
    const related = document.querySelector("section[aria-labelledby='work-related-heading']");
    expect(related?.textContent).toContain("Album");
    expect(related?.querySelector("a")?.getAttribute("href")).toBe(`#/works/${album.id}`);
  });

  it("reads and changes a show's episodes, related works and pinned quote on the web with Convex", async () => {
    const showId = "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b" as BookId;
    const quoteId = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" as HighlightId;
    const show = { ...film(), id: showId, medium: "show", title: "Mushishi", authors: ["Artland"], status: "reading", pinnedHighlightId: quoteId } as unknown as Work;
    const quote = { id: quoteId, bookId: showId, text: "Pinned on the desktop.", notes: [], colour: undefined, revision: 1, createdAt: 1, updatedAt: 1 } as unknown as HighlightListEntry;
    installWork(show, [quote]);
    const episode = { ...film(), id: "7b6c5d4e-3f2a-4b1c-8d9e-0f1a2b3c4d5e" as BookId, medium: "episode", title: "The Green Seat" } as unknown as Work;
    const sequel = film({ id: "6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d" as BookId, title: "Mushishi: The Movie" });
    const works: Record<string, Work> = { [episode.id]: episode, [sequel.id]: sequel };
    const current = await bridge().system.getCapabilities();
    const host = { kind: "web", backend: "convex", deployment: "https://quiet-otter-123.convex.cloud", account: "reader@example.test" } as const;
    override({
      host,
      system: { getCapabilities: vi.fn().mockResolvedValue({ ...current, host }) },
      works: {
        get: vi.fn().mockImplementation(async (id: string) => works[id]),
        listLinks: vi.fn().mockResolvedValue({ items: [
          { id: "1c8b7a6d-5e4f-4b3a-9d2c-1f0e9a8b7c6d", kind: "contains", fromWorkId: showId, toWorkId: episode.id, season: 1, number: 1, createdAt: 1, updatedAt: 1, revision: 1 },
          { id: "2c8b7a6d-5e4f-4b3a-9d2c-1f0e9a8b7c6d", kind: "sequel", fromWorkId: sequel.id, toWorkId: showId, createdAt: 1, updatedAt: 1, revision: 1 },
        ], hasMore: false }),
      },
    });
    await render(`#/works/${showId}`);
    await act(async () => { await tick(); await tick(); });
    const episodes = document.querySelector("section[aria-labelledby='work-episodes-heading']");
    expect(episodes?.textContent).toContain("The Green Seat");
    expect(button("Add episode")).toBeDefined();
    const related = document.querySelector("section[aria-labelledby='work-related-heading']");
    expect(related?.textContent).toContain("Mushishi: The Movie");
    expect(button("Link a work")).toBeDefined();
    expect(document.querySelector("figure[aria-label='Pinned quote']")?.textContent).toContain("Pinned on the desktop.");
  });

  it("lists a show's episodes by season and number, and adds the next one", async () => {
    const showId = "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b" as BookId;
    const show = { ...film(), id: showId, medium: "show", title: "Mushishi", authors: ["Artland"], status: "reading" } as unknown as Work;
    installWork(show);
    const episode = (id: string, title: string): Work => ({ ...film(), id: id as BookId, medium: "episode", title } as unknown as Work);
    const second = episode("6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d", "The Light of the Eyelid");
    const first = episode("7b6c5d4e-3f2a-4b1c-8d9e-0f1a2b3c4d5e", "The Green Seat");
    const contains = (to: Work, number: number) => ({ id: `${number}c8b7a6d-5e4f-4b3a-9d2c-1f0e9a8b7c6d`, kind: "contains", fromWorkId: showId, toWorkId: to.id, season: 1, number, createdAt: 1, updatedAt: 1, revision: 1 });
    const links = [contains(second, 2), contains(first, 1)];
    const works: Record<string, Work> = { [first.id]: first, [second.id]: second };
    const createContained = vi.fn().mockImplementation(async ({ work, season, number }: { work: { title: string }; season: number; number: number }) => {
      const added = episode("8c7d6e5f-4a3b-4c2d-9e0f-1a2b3c4d5e6f", work.title);
      works[added.id] = added;
      const link = { ...contains(added, number), season };
      links.push(link);
      return { work: added, link };
    });
    override({ works: {
      listLinks: vi.fn().mockImplementation(async () => ({ items: [...links], hasMore: false })),
      get: vi.fn().mockImplementation(async (id: string) => works[id]),
      createContained,
    } });
    await render(`#/works/${showId}`);
    const panel = () => document.querySelector("section[aria-labelledby='work-episodes-heading']");
    expect(Array.from(panel()?.querySelectorAll("li a") ?? []).map((row) => row.textContent)).toEqual(["1The Green Seat", "2The Light of the Eyelid"]);
    // Episodes are listed here, not again among the related works.
    expect(document.querySelector("section[aria-labelledby='work-related-heading']")?.textContent).not.toContain("The Green Seat");
    await click(button("Add episode"));
    const dialog = document.querySelector<HTMLElement>("dialog[open]");
    expect(dialog?.querySelector<HTMLInputElement>("[name='number']")?.value).toBe("3");
    await type(dialog?.querySelector<HTMLInputElement>("[name='title']"), "Tender Horns");
    await act(async () => { dialog?.querySelector("form")?.requestSubmit(); await tick(); await tick(); });
    expect(createContained).toHaveBeenCalledWith({ parentId: showId, work: { medium: "episode", title: "Tender Horns", authors: [], details: {} }, season: 1, number: 3 });
    expect(Array.from(panel()?.querySelectorAll("li a") ?? []).map((row) => row.textContent)).toEqual(["1The Green Seat", "2The Light of the Eyelid", "3Tender Horns"]);
  });

  it("changes a film into a show after saying what that clears, and opens it", async () => {
    installWork(film({ details: { durationSeconds: 7440 } }));
    const quoteId = "0d3b8f6e-1c2a-4e5f-9a7b-8c6d5e4f3a21" as HighlightId;
    const previewMediumChange = vi.fn().mockResolvedValue({
      work: film({ details: { durationSeconds: 7440 } }), medium: "show", clearedFields: ["durationSeconds"], clearedQuoteLocations: [quoteId],
      removedLinkIds: [], resetsStatus: true, requiresReaderDetach: false, detachedImportSourceIds: [], confirmationToken: "token-1",
    });
    const show = { ...film(), medium: "show", status: "unread", revision: 2 } as unknown as Work;
    const changeMedium = vi.fn().mockResolvedValue({ work: show, requiresReaderDetach: false });
    override({ works: { previewMediumChange, changeMedium } });
    await render(`#/works/${filmId}`);
    await click(button("Change medium"));
    const dialog = document.querySelector<HTMLElement>("dialog[open]");
    await choose(labelledSelect("New medium"), "show");
    expect(previewMediumChange).toHaveBeenCalledWith(filmId, "show");
    expect(dialog?.textContent).toContain("Its running time is cleared");
    expect(dialog?.textContent).toContain("1 quote loses its mark");
    expect(dialog?.textContent).toContain("Its status goes back to");
    await click(button("Change to show", dialog ?? document));
    expect(changeMedium).toHaveBeenCalledWith({ id: filmId, medium: "show", expectedRevision: 1, confirmationToken: "token-1" });
    expect(window.location.hash).toBe(`#/works/${filmId}`);
    expect(document.querySelector("[data-work-page] [data-byline]")?.textContent).toContain("Show");
  });

  it("changes a film's status in the film's own words", async () => {
    const { setStatus } = installWork();
    await render(`#/works/${filmId}`);
    expect(document.querySelector("main")?.textContent).toContain("Want to watch");
    await choose(labelledSelect("Status"), "finished");
    expect(setStatus).toHaveBeenCalledWith({ id: filmId, status: "finished", expectedRevision: 1 });
    expect(labelledSelect("Status")?.textContent).toContain("Watched");
  });

  it("edits a film's details from its page, saving past a new quote but never over an edit made elsewhere", async () => {
    installWork(film({ details: { durationSeconds: 7440 } }));
    let latest = film({ details: { durationSeconds: 7440 }, revision: 2, highlightCount: 1 });
    const updateMetadata = vi.fn().mockImplementation(async (input: UpdateWorkMetadata) => {
      if (input.expectedRevision !== latest.revision) throw new Error("Work changed elsewhere or no longer exists");
      const { expectedRevision, ...metadata } = input;
      latest = { ...latest, ...metadata, id: filmId, revision: expectedRevision + 1 } as Work<"film">;
      return latest;
    });
    override({ works: { updateMetadata, get: vi.fn().mockImplementation(async () => latest) } });
    await render(`#/works/${filmId}`);
    await click(button("Edit details"));
    const form = document.querySelector<HTMLFormElement>("dialog[open] form");
    expect(form?.querySelector<HTMLInputElement>("[name='durationSeconds']")?.value).toBe("124");
    await type(form?.querySelector<HTMLInputElement>("[name='title']"), "Perfect Days (Tokyo)");
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(updateMetadata).toHaveBeenLastCalledWith({
      id: filmId, expectedRevision: 2, medium: "film", title: "Perfect Days (Tokyo)", authors: ["Wim Wenders"], releaseYear: 2023, details: { durationSeconds: 7440 },
    });
    expect(document.querySelector("h1")?.textContent).toBe("Perfect Days (Tokyo)");

    // Someone retitles it on another device: this editor keeps its edits and says so.
    latest = { ...latest, title: "Perfect Days", revision: 9 };
    await click(button("Edit details"));
    const again = document.querySelector<HTMLFormElement>("dialog[open] form");
    await act(async () => { again?.requestSubmit(); await tick(); await tick(); });
    expect(updateMetadata).toHaveBeenCalledTimes(3);
    expect(again?.querySelector("[role='alert']")?.textContent).toContain("changed while the editor was open");
  });

  it("washes the film's page in its poster's art and colour once the poster resolves", async () => {
    installWork(film({ coverUrl: "https://covers.example/perfect-days.jpg" }));
    override({ covers: { resolve: vi.fn().mockResolvedValue({ url: "leaflogue-cover://perfect-days", accent: "#2f5d62" }) } });
    await render(`#/works/${filmId}`);
    const page = document.querySelector<HTMLElement>("[data-work-page]");
    expect(page?.style.getPropertyValue("--art")).toBe('url("leaflogue-cover://perfect-days")');
    expect(page?.style.getPropertyValue("--tint")).toBe("#2f5d62");
  });

  it("pins one of the film's quotes to the top of its page, shows it in the list, and unpins it there", async () => {
    const quote = entry({ id: "0d3b8f6e-1c2a-4e5f-9a7b-8c6d5e4f3a21" as HighlightId, bookId: filmId, bookTitle: "Perfect Days", authors: ["Wim Wenders"], text: "Next time is next time. Now is now." });
    installWork(film({ highlightCount: 1 }), [quote]);
    const pinQuote = vi.fn().mockImplementation(async ({ highlightId: pinned, expectedRevision }: { highlightId: HighlightId | null; expectedRevision: number }) =>
      film({ highlightCount: 1, revision: expectedRevision + 1, ...(pinned ? { pinnedHighlightId: pinned } : {}) }));
    override({
      works: { pinQuote },
      library: { listHighlights: vi.fn().mockImplementation(async (query: HighlightQuery) => ({ entries: query.bookId === filmId ? [quote] : [], hasMore: false })) },
    });
    await render(`#/works/${filmId}`);
    const pull = () => document.querySelector("figure[aria-label='Pinned quote']");
    expect(pull()).toBeNull();
    await click(await passageAction("Pin to the top of this page"));
    expect(pinQuote).toHaveBeenCalledWith({ workId: filmId, highlightId: quote.id, expectedRevision: 1 });
    expect(pull()?.querySelector("blockquote")?.textContent).toBe("Next time is next time. Now is now.");
    // The pinned card takes you to the quote in the list, where its own pin unpins it: one way to unpin.
    expect(button("Unpin", pull() ?? document)).toBeUndefined();
    await click(pull()?.querySelector("blockquote"));
    expect(window.location.hash).toBe(`#/works/${filmId}?highlight=${quote.id}`);
    await click(await passageAction("Unpin from the top of this page"));
    expect(pinQuote).toHaveBeenLastCalledWith({ workId: filmId, highlightId: null, expectedRevision: 2 });
    expect(pull()).toBeNull();
  });

  it("invites the first quote from a film without speaking of books or readers", async () => {
    installWork();
    await render(`#/works/${filmId}`);
    const quotes = document.querySelector("section[aria-label='Quotes and reflections']");
    expect(quotes?.textContent).toContain("No quotes yet");
    expect(quotes?.textContent).not.toMatch(/book|reader/iu);
  });

  it("keeps a film quote at the moment it is said, and shows when and by whom", async () => {
    installWork();
    let saved: HighlightListEntry[] = [];
    const createHighlight = vi.fn().mockImplementation(async (input: NewHighlight) => {
      saved = [entry({ bookId: filmId, bookTitle: "Perfect Days", medium: "film", text: input.text, ...(input.location ? { location: input.location } : {}) })];
      return saved[0];
    });
    override({ library: { createHighlight, listHighlights: vi.fn().mockImplementation(async () => ({ entries: saved, hasMore: false })) } });
    await render(`#/works/${filmId}`);
    await click(button("Add quote"));
    const form = document.querySelector<HTMLFormElement>("dialog[open] form");
    // The quote box is uncontrolled: set it as the browser would.
    form!.querySelector<HTMLTextAreaElement>("[name='text']")!.value = "Next time is next time. Now is now.";
    await type(form?.querySelector<HTMLInputElement>("[name='at']"), "1:02:15");
    await type(form?.querySelector<HTMLInputElement>("[name='speaker']"), "Hirayama");
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(createHighlight).toHaveBeenCalledWith({
      bookId: filmId, text: "Next time is next time. Now is now.",
      location: { version: 1, kind: "time", at: 3735, speaker: "Hirayama" },
    });
    expect(document.querySelector("article[aria-label='Quote from Perfect Days']")?.textContent).toContain("1:02:15 · Hirayama");
  });

  it("edits a film quote's mark from the moment it showed, and clears it when emptied", async () => {
    const quote = entry({ bookId: filmId, bookTitle: "Perfect Days", medium: "film", text: "Next time is next time. Now is now.", location: { version: 1, kind: "time", at: 135, speaker: "Hirayama" } });
    installWork(film({ highlightCount: 1 }), [quote]);
    const updateHighlight = vi.fn().mockResolvedValue(quote);
    override({ library: { updateHighlight, listHighlights: vi.fn().mockResolvedValue({ entries: [quote], hasMore: false }) } });
    await render(`#/works/${filmId}`);
    await click(await passageAction("Edit quote"));
    const form = document.querySelector<HTMLFormElement>("article[aria-label='Quote from Perfect Days'] form");
    expect(form?.querySelector<HTMLInputElement>("[name='at']")?.value).toBe("2:15");
    await type(form?.querySelector<HTMLInputElement>("[name='at']"), "");
    await type(form?.querySelector<HTMLInputElement>("[name='speaker']"), "");
    await act(async () => { form?.requestSubmit(); await tick(); await tick(); });
    expect(updateHighlight).toHaveBeenCalledWith({ id: quote.id, bookId: filmId, text: quote.text, location: null, expectedRevision: quote.revision });
  });

  it("offers no reader for a film's quotes, which have no book to open", async () => {
    const quote = entry({ bookId: filmId, bookTitle: "Perfect Days", medium: "film", text: "Next time is next time. Now is now." });
    installWork(film({ highlightCount: 1 }), [quote]);
    override({
      reader: { open: vi.fn().mockResolvedValue(undefined) },
      library: {
        getBookContents: vi.fn().mockResolvedValue({ book: { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 }, highlights: [entry()], standaloneNotes: [] }),
        listHighlights: vi.fn().mockImplementation(async (query: HighlightQuery) => ({ entries: query.bookId === filmId ? [quote] : [entry()], hasMore: false })),
      },
    });
    await render(`#/works/${filmId}`);
    expect(document.querySelector("article[aria-label='Quote from Perfect Days']")).not.toBeNull();
    expect(button("Read in context")).toBeUndefined();
    await render(`#/library/${firstBookId}`);
    expect(button("Read in context")).toBeDefined();
  });

  it("keeps Read in context with a passage's other actions, not repeated under every quote", async () => {
    const passage = entry();
    const open = vi.fn().mockResolvedValue(undefined);
    override({
      reader: { open },
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [passage], hasMore: false }) },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    const card = document.querySelector<HTMLElement>(`#highlight-${passage.id}`);
    // No visible words under the quote: an icon among the strip's actions.
    expect(card?.querySelector("blockquote")?.parentElement?.textContent).not.toContain("Read in context");
    const action = button("Read in context", card ?? document);
    expect(action?.closest("[data-meta]")).not.toBeNull();
    await click(action);
    expect(open).toHaveBeenCalledWith(passage.bookId);
  });

  it("shows a film's facts and description, files it in collections, and archives then deletes it", async () => {
    const work = film({ description: "A toilet cleaner in Tokyo.", details: { durationSeconds: 124 * 60, version: "Director's cut" } } as never);
    installWork(work);
    const collection = { id: collectionId, name: "Quiet wonders", bookCount: 0, createdAt: 1, updatedAt: 1, revision: 1 };
    const setBookCollection = vi.fn().mockResolvedValue({ bookId: filmId, collectionIds: [collectionId], tagIds: [], highlightTags: [] });
    const setBookArchived = vi.fn().mockResolvedValue({ bookId: filmId, archived: true, revision: 2, updatedAt: 2 });
    const deleteBook = vi.fn().mockResolvedValue(undefined);
    override({
      organization: { getBook: vi.fn().mockResolvedValue({ bookId: filmId, collectionIds: [], tagIds: [], highlightTags: [] }), listCollections: vi.fn().mockResolvedValue([collection]), listTags: vi.fn().mockResolvedValue([]), setBookCollection },
      library: { setBookArchived, deleteBook },
    });
    await render(`#/works/${filmId}`);
    const details = document.querySelector("section[aria-labelledby='work-details-heading']")!;
    expect(details.textContent).toContain("Running time124 min");
    expect(details.textContent).toContain("VersionDirector's cut");
    expect(details.textContent).toContain("A toilet cleaner in Tokyo.");
    const option = Array.from(details.querySelectorAll<HTMLInputElement>("input[type='checkbox']")).find((input) => input.closest("label")?.textContent?.includes("Quiet wonders"));
    await click(option);
    expect(setBookCollection).toHaveBeenCalledWith({ bookId: filmId, collectionId, included: true });

    await click(button("More film actions"));
    await click(button("Archive film"));
    // Archiving is undone as easily as it is done: no question first, an Undo after.
    expect(confirmation()).toBeUndefined();
    expect(setBookArchived).toHaveBeenCalledWith({ id: filmId, archived: true, expectedRevision: work.revision });
    expect(window.location.hash).toBe("#/library");
    expect(document.body.textContent).toContain("Archived “Perfect Days”");
    await click(button("Undo"));
    expect(setBookArchived).toHaveBeenLastCalledWith({ id: filmId, archived: false, expectedRevision: work.revision + 1 });

    // Archived: kept, not worked on, and deletable for good.
    installWork({ ...work, archived: true, revision: 2 } as Work);
    await render(`#/works/${filmId}`);
    expect(button("Add quote")).toBeUndefined();
    expect(document.body.textContent).toContain("Archived");
    await click(button("More film actions"));
    await click(button("Delete permanently"));
    await click(button("Delete permanently", confirmation()));
    expect(deleteBook).toHaveBeenCalledWith({ id: filmId, expectedRevision: 2 });
  });

  it("counts a library of only films as watching, with no medium tabs", async () => {
    const base = await bridge().statistics.get();
    const arrival = { id: filmId, medium: "film", title: "Arrival", authors: ["Denis Villeneuve"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 } as Work;
    override({
      statistics: { get: vi.fn().mockResolvedValue({ ...base, media: counted([], [{ work: arrival, highlights: [keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc21", filmId, false)], standaloneNotes: [] }]) }) },
      works: { list: vi.fn().mockResolvedValue({ items: [arrival], hasMore: false }) },
    });
    await render("#/statistics");
    expect(document.querySelector("h1")?.textContent).toBe("Your watching");
    expect(document.querySelector("[role='tablist'][aria-label='Medium']")).toBeNull();
    expect(document.body.textContent).toContain("Films with writing");
    expect(document.body.textContent).toContain("Most quoted films");
  });

  describe("side panel source", () => {
    const transcript = (overrides: Partial<WorkSource> = {}): WorkSource => ({
      workId: filmId, kind: "transcript", format: "srt", name: "Perfect Days.srt", timed: true, createdAt: 1, updatedAt: 1, revision: 1,
      cues: [{ start: 1, end: 3, text: "Next time is next time." }, { start: 6432.5, end: 6435, text: "Now is now.", speaker: "Hirayama" }, { start: 6500, text: "Later." }],
      ...overrides,
    });
    /** A film page whose panel reads its work and the given transcript (none when undefined). */
    function installSource(source: WorkSource | undefined, highlights: readonly HighlightListEntry[] = []) {
      installWork(film({ highlightCount: highlights.length }), highlights);
      const sources = {
        get: vi.fn().mockResolvedValue(source),
        importFile: vi.fn().mockResolvedValue(transcript()),
        saveText: vi.fn().mockImplementation(async ({ text }: { text: string }) => transcript({ format: "txt", timed: false, cues: [{ text }] })),
        remove: vi.fn().mockResolvedValue(undefined),
        listReferences: vi.fn().mockResolvedValue([]),
        addReference: vi.fn(),
        removeReference: vi.fn(),
      };
      override({ works: { get: vi.fn().mockResolvedValue(film()) }, library: { listHighlights: vi.fn().mockResolvedValue({ entries: highlights, hasMore: false }) } });
      Object.defineProperty(window, "leaflogue", { configurable: true, value: { ...bridge(), sources } });
      return sources;
    }
    const panel = () => document.querySelector<HTMLElement>("#context-source")!;

    it("leads a film's panel with its Transcript, offering one way to import and one to paste", async () => {
      const sources = installSource(undefined);
      await render(`#/works/${filmId}`);
      await click(button("Open context panel"));
      const tabs = Array.from(document.querySelectorAll("[aria-label='Context views'] [role='tab']")).map((tab) => tab.getAttribute("aria-label"));
      // No book is open, so the Reader gives way to the film's own source.
      expect(tabs).toEqual(["Transcript", "Assistant"]);
      expect(document.querySelector("#context-source-tab")?.getAttribute("aria-selected")).toBe("true");
      expect(panel().textContent).toContain("No transcript yet");
      const named = (label: string) => Array.from(panel().querySelectorAll("button")).filter((item) => item.textContent?.trim() === label || item.getAttribute("aria-label") === label);
      expect(named("Import file")).toHaveLength(1);
      expect(named("Paste transcript")).toHaveLength(1);
      await click(named("Import file")[0]);
      expect(sources.importFile).toHaveBeenCalledWith(filmId, null);
      expect(Array.from(panel().querySelectorAll("[data-cue]")).map((line) => line.textContent)).toEqual(["0:01Next time is next time.", "1:47:12HirayamaNow is now.", "1:48:20Later."]);
      // Once there is one, importing again replaces it at the revision read.
      expect(named("Import file")).toHaveLength(0);
      await click(named("Replace from file")[0]);
      expect(sources.importFile).toHaveBeenLastCalledWith(filmId, 1);
    });

    it("opens a quote at its line in the transcript, lit for a moment", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
      const scrolled = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrolled });
      try {
        const quote = entry({ bookId: filmId, bookTitle: "Perfect Days", medium: "film", text: "Now is now.", location: { version: 1, kind: "time", at: 6432, speaker: "Hirayama" } });
        installSource(transcript(), [quote]);
        await render(`#/works/${filmId}`);
        await click(button("Show in transcript", document.querySelector(`#highlight-${quote.id}`)!));
        expect(document.querySelector("#reading-context")?.hasAttribute("hidden")).toBe(false);
        const line = panel().querySelector<HTMLElement>("[data-cue='1']")!;
        expect(line.hasAttribute("data-focused")).toBe(true);
        expect(scrolled.mock.contexts[0]).toBe(line);
        await act(async () => { vi.advanceTimersByTime(2_500); });
        expect(line.hasAttribute("data-focused")).toBe(false);
      } finally {
        vi.useRealTimers();
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      }
    });

    it("keeps words chosen in a transcript line as a quote at that line's time", async () => {
      installSource(transcript());
      const createHighlight = vi.fn().mockResolvedValue(entry({ bookId: filmId, medium: "film" }));
      override({ library: { createHighlight } });
      await render(`#/works/${filmId}`);
      await click(button("Open context panel"));
      const keep = button("Keep as quote", panel())!;
      expect(keep.disabled).toBe(true);
      const words = panel().querySelector("[data-cue='1'] span")!.lastChild!;
      const range = document.createRange();
      range.setStart(words, 0);
      range.setEnd(words, 6);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await act(async () => { panel().querySelector("ol")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); await tick(); });
      expect(panel().querySelector("[data-keep-quote]")?.textContent).toContain("“Now is” · 1:47:12 · Hirayama");
      await click(keep);
      const form = document.querySelector<HTMLFormElement>("dialog[open] form")!;
      expect(form.querySelector<HTMLTextAreaElement>("[name='text']")!.value).toBe("Now is");
      expect(form.querySelector<HTMLInputElement>("[name='at']")!.value).toBe("1:47:12");
      await act(async () => { form.requestSubmit(); await tick(); await tick(); });
      expect(createHighlight).toHaveBeenCalledWith({ bookId: filmId, text: "Now is", location: { version: 1, kind: "time", at: 6432, speaker: "Hirayama" } });
    });
  });

  it("names each work's source tab through its medium: an album's tracks and a game's links", async () => {
    const albumId = "7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" as BookId;
    const songId = "8b2d3c4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e" as BookId;
    const album = { ...film(), id: albumId, medium: "album", title: "Blonde", details: {} } as unknown as Work;
    const song = { ...film(), id: songId, medium: "recording", title: "Pink + White", details: {} } as unknown as Work;
    installWork(album);
    const addReference = vi.fn().mockResolvedValue({ id: songId, workId: albumId, title: "Wiki", url: "https://example.org/", createdAt: 1 });
    override({ works: {
      get: vi.fn().mockImplementation(async (id: BookId) => id === songId ? song : album),
      listLinks: vi.fn().mockResolvedValue({ items: [{ id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f", kind: "contains", fromWorkId: albumId, toWorkId: songId, disc: 1, position: 3, createdAt: 1, updatedAt: 1, revision: 1 }], hasMore: false }),
    } });
    Object.defineProperty(window, "leaflogue", { configurable: true, value: { ...bridge(), sources: { get: vi.fn().mockResolvedValue(undefined), listReferences: vi.fn().mockResolvedValue([]), addReference } } });
    await render(`#/works/${albumId}`);
    await click(button("Open context panel"));
    expect(document.querySelector("#context-source-tab")?.getAttribute("aria-label")).toBe("Tracks");
    expect(document.querySelector("#context-source li")?.textContent).toContain("3Pink + White");
    // The album page keeps the one Add song control; the panel only lists.
    expect(button("Add song", document.querySelector("#context-source")!)).toBeUndefined();

    const game = { ...film(), medium: "game", title: "Hades", details: {} } as unknown as Work;
    installWork(game);
    override({ works: { get: vi.fn().mockResolvedValue(game) } });
    await visit(`#/works/${filmId}`);
    await act(async () => { await tick(); await tick(); });
    expect(document.querySelector("#context-source-tab")?.getAttribute("aria-label")).toBe("References");
    expect(document.querySelector("#context-source")?.textContent).toContain("No references yet");
    await click(button("Add link", document.querySelector("#context-source")!));
    const form = document.querySelector<HTMLFormElement>("dialog[open] form")!;
    await type(form.querySelector<HTMLInputElement>("[name='url']"), "https://example.org/");
    await act(async () => { form.requestSubmit(); await tick(); await tick(); });
    expect(addReference).toHaveBeenCalledWith({ workId: filmId, title: "", url: "https://example.org/" });
  });

  it("opens a Writing card at its quote on the book's page, beside the linked book, and leaves a selection alone", async () => {
    const passage = entry();
    // Linked: the first open answers with a file; the panel's own read then finds none, which is enough here.
    const open = vi.fn().mockResolvedValueOnce({ format: "epub" }).mockResolvedValue(undefined);
    override({ reader: { open }, library: { listHighlights: vi.fn().mockResolvedValue({ entries: [passage], hasMore: false }) } });
    await render("#/highlights");
    const card = document.querySelector<HTMLElement>(`#highlight-${passage.id}`)!;
    // Writing cards carry no editing toolbar; that lives on the work's page.
    expect(card.querySelector("[class*='actions']")).toBeNull();
    expect(button("Edit quote", card)).toBeUndefined();
    const quote = card.querySelector<HTMLElement>("blockquote")!;
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(quote);
    selection.removeAllRanges(); selection.addRange(range);
    await click(quote);
    expect(open).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#/highlights");
    selection.removeAllRanges();
    await click(quote);
    expect(window.location.hash).toBe(`#/library/${firstBookId}?highlight=${passage.id}`);
    expect(open).toHaveBeenCalledWith(passage.bookId);
    expect(document.querySelector("[aria-label='Reading context']")?.hasAttribute("hidden")).toBe(false);
  });

  it("opens an unlinked book's quote on its page without the side panel", async () => {
    const passage = entry();
    const open = vi.fn().mockResolvedValue(undefined);
    override({ reader: { open }, library: { listHighlights: vi.fn().mockResolvedValue({ entries: [passage], hasMore: false }) } });
    await render("#/highlights");
    await click(document.querySelector<HTMLElement>(`#highlight-${passage.id} blockquote`));
    expect(window.location.hash).toBe(`#/library/${firstBookId}?highlight=${passage.id}`);
    expect(open).toHaveBeenCalledWith(passage.bookId);
    expect(document.querySelector("[aria-label='Reading context']")?.hasAttribute("hidden") ?? true).toBe(true);
  });

  it("opens a film's quote on the film's page, lit for a moment, with no reader", async () => {
    const quote = entry({ bookId: filmId, bookTitle: "Perfect Days", medium: "film" });
    const open = vi.fn();
    installWork(film());
    override({ reader: { open }, library: { listHighlights: vi.fn().mockResolvedValue({ entries: [quote], hasMore: false }) } });
    await render("#/highlights");
    await click(document.querySelector<HTMLElement>(`#highlight-${quote.id} blockquote`));
    expect(window.location.hash).toBe(`#/works/${filmId}?highlight=${quote.id}`);
    expect(open).not.toHaveBeenCalled();
    await render(window.location.hash);
    expect(document.querySelector(`#highlight-${quote.id}`)?.hasAttribute("data-focused")).toBe(true);
  });

  it("opens a reflection from Writing on its work's page, lit for a moment", async () => {
    const reflection = { id: "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d" as NoteId, bookId: filmId, bookTitle: "Perfect Days", authors: [], medium: "film" as const,
      markdown: "Second watch, knowing the ending.", origin: "reader" as const, createdAt: 2_000, updatedAt: 2_000, revision: 1 };
    override({ works: { getContents: vi.fn().mockResolvedValue({ work: film(), highlights: [], standaloneNotes: [reflection] }) },
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [], hasMore: false }), listReflections: vi.fn().mockResolvedValue({ entries: [reflection], hasMore: false }) } });
    await render("#/highlights");
    const card = document.querySelector<HTMLElement>(`#reflection-${reflection.id}`)!;
    // Edited on its work's page, not here.
    expect(button("Edit reflection", card)).toBeUndefined();
    await click(card.querySelector<HTMLElement>("p") ?? card);
    expect(window.location.hash).toBe(`#/works/${filmId}?note=${reflection.id}`);
    await render(window.location.hash);
    expect(document.querySelector(`#note-${reflection.id}`)?.hasAttribute("data-focused")).toBe(true);
  });

  it("lists the film's credits by role, directors before cast, with who each actor plays", async () => {
    installWork(film({ details: { credits: [
      { role: "Cast", name: "Koji Yakusho", character: "Hirayama" },
      { role: "Director", name: "Wim Wenders" },
      { role: "Cast", name: "Tokio Emoto", character: "Takashi" },
    ] } }));
    await render(`#/works/${filmId}`);
    const credits = document.querySelector("section[aria-labelledby='work-credits-heading']");
    expect(Array.from(credits?.querySelectorAll("dt") ?? []).map((role) => role.textContent)).toEqual(["Director", "Cast"]);
    expect(Array.from(credits?.querySelectorAll("dd") ?? []).map((person) => person.textContent)).toEqual(["WWWim Wenders", "KYKoji YakushoHirayama", "TETokio EmotoTakashi"]);
  });

  it("shows related works in the direction each link reads from this film", async () => {
    installWork();
    const sequelId = "6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d" as BookId;
    const link = (kind: string, fromWorkId: BookId, toWorkId: BookId, id: string) => ({ id, kind, fromWorkId, toWorkId, createdAt: 1, updatedAt: 1, revision: 1 });
    const works: Record<string, Work> = {
      [firstBookId]: { id: firstBookId, medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 },
      [sequelId]: film({ id: sequelId, title: "Perfect Nights", releaseYear: 2027 }),
    };
    override({ works: {
      listLinks: vi.fn().mockResolvedValue({ items: [link("adaptation", filmId, firstBookId, "8b7a6c5d-4e3f-4a2b-8c1d-0e9f8a7b6c5d"), link("sequel", sequelId, filmId, "9c8b7a6d-5e4f-4b3a-9d2c-1f0e9a8b7c6d")], hasMore: false }),
      get: vi.fn().mockImplementation(async (id: string) => works[id]),
    } });
    await render(`#/works/${filmId}`);
    const related = Array.from(document.querySelectorAll("section[aria-labelledby='work-related-heading'] li a"));
    expect(related.map((row) => [row.querySelector(":scope > span > small")?.textContent, row.querySelector(":scope > span > b")?.textContent, row.getAttribute("href")])).toEqual([
      ["Adaptation of", "Piranesi", `#/library/${firstBookId}`],
      ["Followed by", "Perfect Nights", `#/works/${sequelId}`],
    ]);
  });

  it("links the film to the book it adapts, read from the film's side", async () => {
    installWork();
    const piranesi: Work = { id: firstBookId, medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 };
    const links: unknown[] = [];
    const createLink = vi.fn().mockImplementation(async (input: object) => {
      const created = { ...input, id: "8b7a6c5d-4e3f-4a2b-8c1d-0e9f8a7b6c5d", createdAt: 1, updatedAt: 1, revision: 1 };
      links.push(created);
      return created;
    });
    override({ works: {
      list: vi.fn().mockResolvedValue({ items: [piranesi, film()], hasMore: false }),
      listLinks: vi.fn().mockImplementation(async () => ({ items: links, hasMore: false })),
      get: vi.fn().mockImplementation(async (id: string) => id === firstBookId ? piranesi : undefined),
      createLink,
    } });
    await render(`#/works/${filmId}`);
    await click(button("Link a work"));
    const dialog = document.querySelector("dialog[open]");
    await choose(labelledSelect("Relation"), "adaptation:from");
    await type(dialog?.querySelector<HTMLInputElement>("input[type='search']"), "pira");
    expect(Array.from(dialog?.querySelectorAll("input[type='radio']") ?? []).map((choice) => choice.closest("label")?.textContent)).toEqual(["PiranesiBook · Susanna Clarke"]);
    await click(dialog?.querySelector("input[type='radio']"));
    await act(async () => { dialog?.querySelector("form")?.requestSubmit(); await tick(); await tick(); });
    expect(createLink).toHaveBeenCalledWith({ kind: "adaptation", fromWorkId: filmId, toWorkId: firstBookId });
    expect(document.querySelector("section[aria-labelledby='work-related-heading'] li")?.textContent).toContain("Adaptation of");
  });

  it("still pins after a new quote moved the film's revision, but not over someone else's pin", async () => {
    const quote = entry({ bookId: filmId, bookTitle: "Perfect Days", text: "Next time is next time. Now is now." });
    installWork(film({ highlightCount: 1 }), [quote]);
    let latest = film({ highlightCount: 2, revision: 2 });
    const pinQuote = vi.fn().mockImplementation(async ({ highlightId: pinned, expectedRevision }: { highlightId: HighlightId | null; expectedRevision: number }) => {
      if (expectedRevision !== latest.revision) throw new Error("Work changed");
      latest = film({ highlightCount: 2, revision: latest.revision + 1, ...(pinned ? { pinnedHighlightId: pinned } : {}) });
      return latest;
    });
    override({
      works: { pinQuote, get: vi.fn().mockImplementation(async () => latest) },
      library: { listHighlights: vi.fn().mockImplementation(async (query: HighlightQuery) => ({ entries: query.bookId === filmId ? [quote] : [], hasMore: false })) },
    });
    await render(`#/works/${filmId}`);
    await click(await passageAction("Pin to the top of this page"));
    expect(pinQuote).toHaveBeenLastCalledWith({ workId: filmId, highlightId: quote.id, expectedRevision: 2 });
    expect(document.querySelector("figure[aria-label='Pinned quote'] blockquote")?.textContent).toBe("Next time is next time. Now is now.");

    // Another device pins something else: this page shows that instead of overwriting it.
    const elsewhere = "1e2d3c4b-5a69-4788-9a6b-5c4d3e2f1a0b" as HighlightId;
    latest = film({ highlightCount: 2, revision: 9, pinnedHighlightId: elsewhere });
    await click(await passageAction("Unpin from the top of this page"));
    expect(pinQuote).toHaveBeenCalledTimes(3);
    expect(document.querySelector("figure[aria-label='Pinned quote'] [role='alert']")?.textContent).toContain("The pin changed elsewhere");
  });
});

describe("highlights", () => {
  it("loads the next passages when the end of the list comes into view", async () => {
    const observers: { callback: IntersectionObserverCallback; elements: Element[] }[] = [];
    class FakeObserver {
      readonly elements: Element[] = [];
      constructor(readonly callback: IntersectionObserverCallback) { observers.push(this); }
      observe(element: Element) { this.elements.push(element); }
      unobserve(element: Element) { this.elements.splice(this.elements.indexOf(element) >>> 0, 1); }
      disconnect() { this.elements.length = 0; }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    try {
      const page = (start: number) => Array.from({ length: 20 }, (_, index) => entry({ id: `20000000-0000-4000-8000-${String(start + index).padStart(12, "0")}` as HighlightId }));
      const listHighlights = vi.fn()
        .mockResolvedValueOnce({ entries: page(0), hasMore: true })
        .mockResolvedValueOnce({ entries: page(20), hasMore: false });
      override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]) } });
      await render("#/highlights");
      // The cards themselves are watched too, by an observer of their own.
      const watching = observers.filter(({ elements }) => elements.some((element) => element.tagName !== "ARTICLE")).at(-1)!;
      await act(async () => {
        watching.callback([{ isIntersecting: true } as IntersectionObserverEntry], watching as unknown as IntersectionObserver);
        await tick();
        await tick();
      });
      expect(listHighlights).toHaveBeenLastCalledWith({ medium: "any", sort: "newest", offset: 20, limit: 20 });
      expect(document.querySelectorAll("article[id^='highlight-']")).toHaveLength(40);
      expect(button("Load more highlights")).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lists passages across books and pages through bounded queries", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => entry({ id: `20000000-0000-4000-8000-${String(index).padStart(12, "0")}` as HighlightId }));
    const listHighlights = vi.fn()
      .mockResolvedValueOnce({ entries: firstPage, hasMore: true })
      .mockResolvedValueOnce({ entries: [entry({ id: "30000000-0000-4000-8000-000000000000" as never, bookId: secondBookId, bookTitle: "Middlemarch", text: "A growing good." })], hasMore: false })
      .mockResolvedValue({ entries: [], hasMore: false });
    override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]) } });
    await render("#/highlights");
    expect(listHighlights).toHaveBeenCalledWith({ medium: "any", sort: "newest", offset: 0, limit: 20 });
    // A card's title opens its work's page at that quote.
    expect(document.querySelector("article a")?.getAttribute("href")).toBe(`#/library/${firstBookId}?highlight=${firstPage[0]!.id}`);
    await click(button("Load more highlights"));
    // Only the next page is read; what is already shown is not fetched again.
    expect(listHighlights).toHaveBeenLastCalledWith({ medium: "any", sort: "newest", offset: 20, limit: 20 });
    expect(document.body.textContent).toContain("A growing good.");
    expect(document.querySelectorAll("article[id^='highlight-']")).toHaveLength(21);
    expect(button("Load more highlights")).toBeUndefined();

    await choose(labelledSelect("Reflections"), "with");
    expect(listHighlights).toHaveBeenLastCalledWith({ medium: "any", notes: "with", sort: "newest", offset: 0, limit: 20 });
    expect(document.body.textContent).toContain("No matching passages");
    await click(button("Clear all"));
    expect(listHighlights).toHaveBeenLastCalledWith({ medium: "any", sort: "newest", offset: 0, limit: 20 });
  });

  it("uses automatic relevance ordering while searching", async () => {
    const listHighlights = vi.fn().mockResolvedValue({ entries: [], hasMore: false });
    override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]) } });
    await render("#/highlights");
    const input = document.querySelector<HTMLInputElement>('input[placeholder="Find a word you kept…"]');
    if (!input) throw new Error("Search input is missing");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "house");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
      await tick();
    });
    expect(listHighlights).toHaveBeenLastCalledWith({ medium: "any", search: "house", sort: "relevance", offset: 0, limit: 20 });
    expect(document.body.textContent).toContain("Search results are sorted by relevance");
    expect((await selectOptions(labelledSelect("Sort by"))).map(({ value }) => value)).not.toContain("relevance");
  });

  it("keeps imported source locations as provenance without rendering or editing them", async () => {
    const sourceLocation = "OEBPS/Text/chapter_004.xhtml#point(/1/4/2:17)";
    const listHighlights = vi.fn().mockResolvedValue({
      entries: [entry({ sourceLocation, imported: true })],
      hasMore: false,
    });
    const updateHighlight = vi.fn().mockResolvedValue(entry({ sourceLocation, imported: true, revision: 4 }));
    override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]), updateHighlight } });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();

    expect(document.body.textContent).not.toContain(sourceLocation);
    await click(await passageAction("Edit quote"));
    const form = document.querySelector<HTMLFormElement>("main form")!;
    expect(form.querySelector("[name='location']")).toBeNull();
    form.querySelector<HTMLTextAreaElement>("textarea[name='text']")!.value = "Edited without exposing provenance";
    await act(async () => { form.requestSubmit(); await tick(); await tick(); });

    expect(updateHighlight).toHaveBeenCalledWith({
      id: highlightId,
      bookId: firstBookId,
      text: "Edited without exposing provenance",
      sourceLocation,
      expectedRevision: 3,
    });
  });

  it("deletes a passage or note with its current revision once its Undo has gone", async () => {
    const note = { id: "10000000-0000-4000-8000-000000000001" as never, bookId: firstBookId, highlightId, markdown: "Keep this", origin: "reader" as const, createdAt: 1, updatedAt: 1, revision: 2 };
    // The page may re-read after each change, so the list answers from what is left.
    let notes = [note];
    let kept = true;
    const listHighlights = vi.fn().mockImplementation(async () => ({ entries: kept ? [entry({ notes })] : [], hasMore: false }));
    const deleteHighlight = vi.fn().mockImplementation(async () => { kept = false; return { bookId: firstBookId, bookRevision: 9, revision: 4, notesDeleted: 0 }; });
    const deleteNote = vi.fn().mockImplementation(async () => { notes = []; return { bookId: firstBookId, bookRevision: 8, revision: 3, notesDeleted: 1 }; });
    override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]), deleteHighlight, deleteNote } });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();

    await click(button("Delete reflection"));
    expect(confirmation()).toBeUndefined();
    expect(document.body.textContent).not.toContain("Keep this");
    expect(deleteNote).not.toHaveBeenCalled();
    await click(button("Undo"));
    expect(document.body.textContent).toContain("Keep this");
    await click(button("Delete reflection"));
    await act(async () => { flushDeletes(); await tick(); await tick(); });
    expect(deleteNote).toHaveBeenCalledWith({ id: note.id, bookId: firstBookId, expectedRevision: 2 });
    expect(document.body.textContent).not.toContain("Keep this");

    await click(button("More passage actions"));
    await click(button("Delete highlight"));
    expect(deleteHighlight).not.toHaveBeenCalled();
    await act(async () => { flushDeletes(); await tick(); await tick(); });
    expect(deleteHighlight).toHaveBeenCalledWith({ id: highlightId, bookId: firstBookId, expectedRevision: 3 });
    expect(document.body.textContent).toContain("No quotes yet");
  });

  it("shows and revision-safely restores the latest imported passage", async () => {
    const listHighlights = vi.fn().mockResolvedValue({ entries: [entry({ imported: true, text: "My edited passage" })], hasMore: false });
    const getHighlightSource = vi.fn().mockResolvedValue({
      sourceName: "Kobo",
      text: "The original passage",
      location: "Chapter 4",
      note: "Original note",
      differs: true,
      resetToken: "a".repeat(64),
    });
    const resetHighlightToSource = vi.fn().mockResolvedValue(entry({ text: "The original passage", revision: 4 }));
    override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]), getHighlightSource, resetHighlightToSource } });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();

    await click(button("View imported original"));
    expect(getHighlightSource).toHaveBeenCalledWith(firstBookId, highlightId);
    expect(document.querySelector("dialog[open]")?.textContent).toContain("The original passage");
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Original note");
    await click(button("Reset to imported original"));
    expect(confirmation()?.textContent).toContain("Your edits will be overwritten.");
    expect(resetHighlightToSource).not.toHaveBeenCalled();
    await click(button("Reset passage", confirmation()));

    expect(resetHighlightToSource).toHaveBeenCalledWith({
      id: highlightId, bookId: firstBookId, expectedRevision: 3, resetToken: "a".repeat(64),
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("does not invite a duplicate write when a committed edit cannot refresh", async () => {
    const listHighlights = vi.fn()
      .mockResolvedValueOnce({ entries: [entry()], hasMore: false })
      .mockRejectedValueOnce(new Error("refresh unavailable"));
    const updateHighlight = vi.fn().mockResolvedValue(entry({ text: "A changed passage", revision: 4 }));
    override({ library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]), updateHighlight } });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();

    await click(await passageAction("Edit quote"));
    const form = document.querySelector<HTMLFormElement>("main form")!;
    form.querySelector<HTMLTextAreaElement>("textarea[name='text']")!.value = "A changed passage";
    await act(async () => { form.requestSubmit(); await tick(); await tick(); });

    expect(updateHighlight).toHaveBeenCalledOnce();
    expect(Array.from(document.querySelectorAll("[role='alert']")).some((alert) => alert.textContent?.includes("was saved, but this view could not refresh"))).toBe(true);
    expect(button("Saved")?.disabled).toBe(true);
    await act(async () => { form.requestSubmit(); await tick(); });
    expect(updateHighlight).toHaveBeenCalledOnce();
  });

  it("assigns a passage to a thread with its current revision", async () => {
    const thread = { id: threadId, name: "Impossible architecture", passageCount: 0, createdAt: 1, updatedAt: 1, revision: 1 };
    const setHighlightMembership = vi.fn()
      .mockResolvedValueOnce({ changed: true, bookId: firstBookId, highlightId, highlightRevision: 4, threadIds: [threadId] })
      .mockResolvedValueOnce({ changed: true, bookId: firstBookId, highlightId, highlightRevision: 5, threadIds: [] });
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) },
      threads: { list: vi.fn().mockResolvedValue([thread]), getHighlightMembership: vi.fn().mockResolvedValue([]), setHighlightMembership },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Add to thematic thread"));
    await click(button("Threads"));
    const option = () => Array.from(document.querySelectorAll<HTMLInputElement>("dialog input[type='checkbox']"))
      .find((input) => input.closest("label")?.textContent?.includes("Impossible architecture"));
    await click(option());
    expect(setHighlightMembership).toHaveBeenCalledWith({ bookId: firstBookId, highlightId, threadIds: [threadId], expectedHighlightRevision: 3 });
    expect(option()?.checked).toBe(true);
    await click(option());
    expect(setHighlightMembership).toHaveBeenLastCalledWith({ bookId: firstBookId, highlightId, threadIds: [], expectedHighlightRevision: 4 });
  });
});

describe("markdown", () => {
  it("shows passages as written and notes as Markdown, dropping raw HTML and keeping links inside the app", async () => {
    const openExternal = vi.fn().mockResolvedValue(true);
    override({
      system: { openExternal },
      library: {
        listBooks: vi.fn().mockResolvedValue([]),
        listHighlights: vi.fn().mockResolvedValue({ entries: [entry({
          text: "A **starred** line\n\n    an indented line",
          notes: [{ id: "10000000-0000-4000-8000-000000000001" as never, bookId: firstBookId, highlightId, markdown: "- A **bold** idea <img src=x onerror=alert(1)>\n- [safe](https://example.test/a) [unsafe](javascript:alert(1)) [local](http://example.test)", origin: "reader", createdAt: 1, updatedAt: 1, revision: 1 }],
        })], hasMore: false }),
      },
    });
    await render("#/highlights");
    const passage = document.querySelector(`#highlight-${highlightId}`)!;
    const quote = passage.querySelector("blockquote")!;
    expect(quote.querySelector("strong, pre, code")).toBeNull();
    expect(quote.textContent).toContain("A **starred** line");
    expect(quote.textContent).toContain("an indented line");
    const note = passage.querySelector("ul")!;
    expect(note.querySelector("strong")?.textContent).toBe("bold");
    expect(passage.querySelector("img")).toBeNull();
    expect(passage.innerHTML).not.toContain("onerror");
    const links = Array.from(note.querySelectorAll<HTMLAnchorElement>("a"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["https://example.test/a"]);
    expect(note.textContent).toContain("unsafe");
    await click(links[0]);
    expect(openExternal).toHaveBeenCalledWith("https://example.test/a");
    expect(window.location.hash).toBe("#/highlights");
  });
});

describe("explaining a passage with AI", () => {
  const enabledAi = {
    enabled: true,
    selectedConnection: "gemini",
    connections: [{ id: "gemini", provider: "gemini", label: "Google Gemini", models: ["gemini-3.8-flash"], defaultModel: "gemini-3.8-flash", selectedModel: "gemini-3.8-flash", capabilities: ["chat"], credential: "saved" as const, consented: false, removable: false }],
    providers: [{ id: "gemini", models: ["gemini-3.8-flash"], defaultModel: "gemini-3.8-flash" }],
    assistant: { library: true, appState: true, suggestions: true },
  };
  const disclosure = {
    disclosureId: "dddddddd-0000-4000-8000-000000000000",
    connectionId: "gemini",
    connectionLabel: "Google Gemini",
    providerId: "gemini",
    providerName: "Google Gemini",
    model: "gemini-3.8-flash",
    trainsOnFreeTier: true,
    consented: false,
    bookTitle: "Piranesi",
    authors: ["Susanna Clarke"],
    passage: "Every room of the House keeps its weather.",
    notes: [],
  };

  it("uses a provider icon while offering exact model names and preserving the wire ID", async () => {
    const connection = { ...enabledAi.connections[0]!, id: "claude-personal", provider: "claude-local", label: "Personal", models: ["claude-opus-5-5", "claude-haiku-4-5-20251001"], selectedModel: "claude-opus-5-5", consented: true };
    const ai = statefulAi({ ...enabledAi, selectedConnection: connection.id, connections: [connection] } as AiConfigurationSummary);
    override({ ai });
    await render("#/highlights"); await click(button("Open context panel")); await selectSidebar("assistant");
    const picker = aiPicker()!;
    expect(picker.querySelector("[data-provider-icon='claude-local']")).not.toBeNull();
    // Compact: the mark and the model; the account is in the title and the accessible name.
    expect(picker.textContent).not.toContain("Personal");
    expect(picker.getAttribute("title")).toContain("Personal");
    expect(picker.getAttribute("aria-label")).toBe("Answer with: Personal · Claude subscription, Opus 5.5");
    expect((await aiModels()).map(({ text }) => text)).toEqual(["Opus 5.5", "Haiku 4.5"]);
    await chooseAi("claude-haiku-4-5-20251001");
    await act(async () => { await tick(); await tick(); });
    // The choice is the library's: saved once, so Explain and the palette answer with it too.
    expect(ai.saveConnection).toHaveBeenCalledWith(expect.objectContaining({ id: connection.id, model: "claude-haiku-4-5-20251001" }));
    expect(aiPicker()?.textContent).toContain("Haiku 4.5");
  });

  it("offers the models the subscription's CLI reports, and keeps a saved one it no longer has", async () => {
    const connection = { ...enabledAi.connections[0]!, id: "codex-local", provider: "codex-local", label: "Codex subscription", credential: "local" as const, models: ["default", "gpt-6-luna"], selectedModel: "gpt-6-luna", consented: true };
    const listModels = vi.fn().mockResolvedValue(["default", "gpt-7-sol"]);
    const ai = { ...statefulAi({ ...enabledAi, selectedConnection: connection.id, connections: [connection] } as AiConfigurationSummary), listModels };
    override({ ai });
    await render("#/highlights"); await click(button("Open context panel")); await selectSidebar("assistant");
    expect(listModels).not.toHaveBeenCalled();
    await openAiPicker();
    await act(async () => { await tick(); });
    expect(listModels).toHaveBeenCalledWith("codex-local", false);
    expect((await aiModels()).map(({ text }) => text)).toEqual(["Account default", "GPT-7 Sol", "GPT-6 LunaCodex doesn’t offer this now"]);
    // Nothing is switched for the reader.
    expect(ai.saveConnection).not.toHaveBeenCalled();

    listModels.mockResolvedValueOnce(null);
    await click(button("Ask Codex for its models again"));
    await act(async () => { await tick(); });
    expect(listModels).toHaveBeenLastCalledWith("codex-local", true);
    expect(document.body.textContent).toContain("Codex didn’t list its models. These are from the last time it did.");
    await chooseAi("gpt-7-sol");
    await act(async () => { await tick(); });
    expect(ai.saveConnection).toHaveBeenCalledWith(expect.objectContaining({ id: "codex-local", model: "gpt-7-sol" }));
    expect(aiPicker()?.textContent).toContain("GPT-7 Sol");
  });

  it("starts an empty chat, switches models with one connection, and retries a failed reply", async () => {
    const connection = { ...enabledAi.connections[0]!, models: ["model-a", "model-b"], selectedModel: "model-a", consented: true };
    const chat = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue({ explanation: "An answer", providerId: "gemini", model: "model-b" });
    const describeExplainTask = vi.fn();
    override({ ai: { ...statefulAi({ ...enabledAi, connections: [connection] } as AiConfigurationSummary), chat, describeExplainTask } });
    await render("#/highlights");
    await click(button("Open context panel"));
    await selectSidebar("assistant");
    expect(document.querySelector("#assistant-draft")).not.toBeNull();
    expect(describeExplainTask).not.toHaveBeenCalled();
    await chooseAi("model-b");
    await act(async () => { await tick(); await tick(); });
    const textarea = document.querySelector<HTMLTextAreaElement>("#assistant-draft")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "A question"); textarea.dispatchEvent(new Event("input", { bubbles: true })); await tick(); });
    await click(button("Send question"));
    expect(chat).toHaveBeenCalledWith({ requestId: expect.any(String), choice: { connectionId: "gemini", model: "model-b" }, question: "A question", history: [], appState: expect.objectContaining({ page: "writing" }) });
    // A failed reply keeps the question in the conversation and offers to try it again.
    expect(document.querySelector("#context-assistant")?.textContent).toContain("Offline");
    await click(button("Try again"));
    expect(document.querySelector("#context-assistant")?.textContent).toContain("An answer");
    // Under each reply: who answered, when, how long it took, and a way to copy it.
    const details = [...document.querySelectorAll("#context-assistant footer")].at(-1)!;
    expect(details.textContent).toContain("model-b");
    expect(details.querySelector("time")?.getAttribute("datetime")).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(details.textContent).toMatch(/\d+(\.\d)?s/);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await click(button("Copy message", details));
    expect(writeText).toHaveBeenCalledWith("An answer");
    expect(details.querySelector("[aria-label='Copied']")).not.toBeNull();
    await click(button("New chat"));
    expect(document.querySelector("#context-assistant")?.textContent).not.toContain("An answer");
    expect(aiPicker()?.textContent).toContain("model-b");
  });

  const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
  const perfectDays = { id: filmId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], status: "unread", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 } as Work;
  async function ask(question: string) {
    await click(button("Open context panel"));
    await selectSidebar("assistant");
    const textarea = document.querySelector<HTMLTextAreaElement>("#assistant-draft")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, question); textarea.dispatchEvent(new Event("input", { bubbles: true })); await tick(); });
    await click(button("Send question"));
    await act(async () => { await tick(); await tick(); });
  }

  it("tells the Assistant which work the reader is on, and turns its suggestions into cards they confirm", async () => {
    const connection = { ...enabledAi.connections[0]!, consented: true };
    const setStatus = vi.fn().mockResolvedValue({ changed: true, work: { ...perfectDays, status: "finished", revision: 2 } });
    const chat = vi.fn().mockResolvedValue({ explanation: "I suggested marking it watched.", providerId: "gemini", model: "gemini-3.8-flash", proposals: [
      { id: "proposal-1", proposal: { kind: "set_status", workId: filmId, workTitle: "Perfect Days", medium: "film", status: "finished" } },
      { id: "proposal-2", proposal: { kind: "open", workId: filmId, workTitle: "Perfect Days", medium: "film" } },
    ] });
    override({
      ai: { ...statefulAi({ ...enabledAi, connections: [connection] } as AiConfigurationSummary), chat },
      works: { get: vi.fn().mockResolvedValue(perfectDays), getContents: vi.fn().mockResolvedValue({ work: perfectDays, highlights: [], standaloneNotes: [] }), setStatus },
    });
    await render(`#/works/${filmId}`);
    await ask("Mark this as watched");
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ appState: expect.objectContaining({ page: "work", work: { id: filmId, title: "Perfect Days", medium: "film" } }) }));
    const cards = () => document.querySelector<HTMLElement>("[aria-label='Suggested changes']")!;
    expect(cards().textContent).toContain("Mark Perfect Days as watched");
    // The card shows the status the film has now, and the one it would get.
    expect(cards().querySelector("li")?.textContent).toMatch(/to Watched/u);
    // Nothing changes until the reader confirms.
    expect(setStatus).not.toHaveBeenCalled();
    await click(button("Confirm", cards()));
    expect(setStatus).toHaveBeenCalledWith({ id: filmId, status: "finished", expectedRevision: 1 });
    expect(cards().textContent).toContain("Marked Perfect Days as watched");
    // The toast's Undo puts the status it had back.
    await click(button("Undo"));
    expect(setStatus).toHaveBeenLastCalledWith({ id: filmId, status: "unread", expectedRevision: 1 });
    await click(button("Dismiss", cards()));
    expect(cards().textContent).toContain("Dismissed.");
  });

  it("waits under the bell with an outside agent's suggestions until the reader confirms or dismisses each", async () => {
    const setStatus = vi.fn().mockResolvedValue({ changed: true, work: { ...perfectDays, status: "finished", revision: 2 } });
    const resolveAgentSuggestion = vi.fn().mockResolvedValue(undefined);
    override({
      system: { listAgentSuggestions: vi.fn().mockResolvedValue([
        { id: "11111111-1111-4111-8111-111111111111", proposal: { kind: "set_status", workId: filmId, workTitle: "Perfect Days", medium: "film", status: "finished" } },
        { id: "22222222-2222-4222-8222-222222222222", proposal: { kind: "tag_quote", bookId: filmId, highlightId: "33333333-3333-4333-8333-333333333333", excerpt: "Now is now.", tagName: "Time" } },
      ]), resolveAgentSuggestion },
      works: { get: vi.fn().mockResolvedValue(perfectDays), setStatus },
    });
    await render("#/library");
    const bell = document.querySelector<HTMLElement>("summary[title='Notifications']");
    expect(bell?.getAttribute("aria-label")).toContain("2 changes suggested by an agent");
    const panel = () => document.querySelector<HTMLElement>("[aria-label='Suggested by an agent']")!;
    expect(panel().textContent).toContain("Mark Perfect Days as watched");
    expect(setStatus).not.toHaveBeenCalled();
    await click(button("Confirm", panel()));
    expect(setStatus).toHaveBeenCalledWith({ id: filmId, status: "finished", expectedRevision: 1 });
    expect(resolveAgentSuggestion).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111");
    await click(button("Dismiss", panel()));
    expect(resolveAgentSuggestion).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222");
    expect(document.querySelector("[aria-label='Suggested by an agent']")).toBeNull();
  });

  it("keeps the reader's view from the Assistant when they switch that off, and saves the switch", async () => {
    const connection = { ...enabledAi.connections[0]!, consented: true };
    const chat = vi.fn().mockResolvedValue({ explanation: "An answer", providerId: "gemini", model: "gemini-3.8-flash" });
    const closed = { ...enabledAi, connections: [connection], assistant: { library: true, appState: false, suggestions: true } } as AiConfigurationSummary;
    const saveAssistantAccess = vi.fn().mockResolvedValue({ ...closed, assistant: { library: true, appState: false, suggestions: false } });
    override({
      ai: { ...statefulAi(closed), chat, saveAssistantAccess },
      works: { get: vi.fn().mockResolvedValue(perfectDays), getContents: vi.fn().mockResolvedValue({ work: perfectDays, highlights: [], standaloneNotes: [] }) },
    });
    await render(`#/works/${filmId}`);
    await ask("What is this?");
    expect(chat.mock.calls[0]![0]).not.toHaveProperty("appState");
    await visit("#/settings");
    const suggest = document.querySelector<HTMLInputElement>("input[aria-label='Suggest changes']");
    expect(suggest?.checked).toBe(true);
    await click(suggest);
    expect(saveAssistantAccess).toHaveBeenCalledWith({ library: true, appState: false, suggestions: false });
  });

  it("says, before the first message, when the Assistant can't look in the library", async () => {
    const connection = { ...enabledAi.connections[0]!, consented: true };
    const notice = () => [...document.querySelectorAll("p")].find((line) => line.textContent?.includes("can't look in your library"));
    override({ ai: statefulAi({ ...enabledAi, connections: [connection], assistant: { library: false, appState: false, suggestions: false } } as AiConfigurationSummary) });
    await render("#/highlights");
    await click(button("Open context panel"));
    await selectSidebar("assistant");
    expect(notice()?.querySelector("a")?.getAttribute("href")).toBe("#/settings");
  });

  it("requires consent separately when switching between named instances of a provider", async () => {
    const personal = { ...enabledAi.connections[0]!, id: "personal", label: "Personal", consented: true };
    const work = { ...personal, id: "work", label: "Work", consented: false };
    const acceptTerms = vi.fn().mockResolvedValue(undefined);
    override({ ai: { ...statefulAi({ ...enabledAi, selectedConnection: "personal", connections: [personal, work] } as AiConfigurationSummary), acceptTerms } });
    await render("#/highlights");
    await click(button("Open context panel")); await selectSidebar("assistant");
    await chooseAi("gemini-3.8-flash", "Work · Google Gemini");
    await act(async () => { await tick(); await tick(); });
    expect(button("Use Work · Google Gemini")).toBeDefined();
    await click(button("Use Work · Google Gemini"));
    expect(acceptTerms).toHaveBeenCalledWith("work");
    expect(button("Use Work · Google Gemini")).toBeUndefined();
  });

  it("offers no AI action at all while AI is switched off", async () => {
    override({ library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) } });
    await render("#/highlights");
    expect(button("Explain this passage")).toBeUndefined();
  });

  it("shares one artwork stage across the page and reading panel, and names the book once expanded", async () => {
    const piranesi: Work = { id: firstBookId, medium: "book", title: "Piranesi", authors: ["Susanna Clarke"], coverUrl: "https://covers.example/piranesi.jpg", status: "reading", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 };
    override({
      library: { getBookContents: vi.fn().mockResolvedValue({ book: { ...piranesi, medium: undefined, details: undefined }, highlights: [], standaloneNotes: [] }) },
      works: { get: vi.fn().mockImplementation(async (id: string) => id === firstBookId ? piranesi : undefined) },
      covers: { resolve: vi.fn().mockResolvedValue({ url: "leaflogue-cover://piranesi", accent: "#7a4b2c" }) },
    });
    await render(`#/library/${firstBookId}`);
    await click(button("Open context panel"));
    // The work is read, then its cover resolved: let both settle.
    await act(async () => { await tick(); await tick(); await tick(); });
    const panel = document.querySelector<HTMLElement>("#reading-context");
    const workspace = panel?.closest<HTMLElement>("[data-artwork-workspace]");
    expect(workspace?.contains(document.querySelector("#content"))).toBe(true);
    expect(workspace?.style.getPropertyValue("--art")).toBe('url("leaflogue-cover://piranesi")');
    expect(document.querySelectorAll("[data-shared-art-stage]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-art-stage]")).toHaveLength(0);
    expect(panel?.style.getPropertyValue("--art")).toBe("");
    expect(panel?.style.getPropertyValue("--tint")).toBe("");
    // Beside the book's own page a title would repeat it; expanded, the panel says what is open.
    const title = () => panel?.querySelector<HTMLElement>("[data-context-title]");
    expect(title()?.getAttribute("aria-hidden")).toBe("true");
    await click(button("Expand context panel"));
    expect(title()?.getAttribute("aria-hidden")).toBeNull();
    expect(title()?.textContent).toContain("Piranesi");
    // Beside its own page, the panel has no stage of its own.
    expect(panel?.querySelector("[data-panel-art-stage]")).toBeNull();
    await click(button("Restore split view"));

    // On a page with no work of its own, neither the page nor the panel wears any art.
    await visit("#/highlights");
    await act(async () => { await tick(); await tick(); });
    expect(workspace?.style.getPropertyValue("--art")).toBe("");
    expect(panel?.querySelector("[data-panel-art-stage]")).toBeNull();
    expect(panel?.querySelector("[data-shared-art-stage]")).toBeNull();
  });

  it("reflects saved AI settings in the Assistant tab without claiming a configured provider is disabled", async () => {
    const describe = vi.fn().mockResolvedValue({ ...enabledAi, enabled: false });
    override({ ai: { describe } });
    await render("#/highlights");
    await click(button("Open context panel"));
    await selectSidebar("assistant");
    // Switching AI on happens in one place, Settings; the Assistant points there.
    expect(document.querySelector("#context-assistant")?.textContent).toContain("AI is off. Turn it on in Settings");
    describe.mockResolvedValue(enabledAi);
    await act(async () => { window.dispatchEvent(new Event("leaflogue:ai-saved")); await tick(); });
    expect(document.querySelector("#context-assistant")?.textContent).not.toContain("AI is off");
    expect(document.querySelector("textarea[placeholder='Message Assistant…']")).not.toBeNull();
    expect(document.querySelector("#context-assistant")?.textContent).not.toContain("AI is disabled.");
  });

  it("shows what would be sent, records consent once, and returns the explanation", async () => {
    const acceptTerms = vi.fn().mockResolvedValue({ ...enabledAi, connections: [{ ...enabledAi.connections[0], consented: true }] });
    const explainPassage = vi.fn().mockResolvedValue({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "A house read as a presence.", saveable: true });
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) },
      ai: { describe: vi.fn().mockResolvedValue(enabledAi), describeExplainTask: vi.fn().mockResolvedValue(disclosure), acceptTerms, explainPassage, cancel: vi.fn() },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));

    const dialog = document.querySelector("#context-assistant")!;
    expect(dialog.textContent).toContain("has not sent anything to Google Gemini yet");
    expect(dialog.textContent).toContain("Every room of the House keeps its weather.");
    expect(dialog.textContent).toContain("may be used to improve their products");
    expect(explainPassage).not.toHaveBeenCalled();

    await click(button("Send to Google Gemini", dialog));
    expect(acceptTerms).toHaveBeenCalledWith("gemini");
    expect(explainPassage).toHaveBeenCalledWith(expect.objectContaining({
      disclosureId: disclosure.disclosureId,
    }));
    expect(dialog.textContent).toContain("A house read as a presence.");
  });

  it("lists the book details it would send alongside the passage before a provider's first use", async () => {
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) },
      ai: {
        describe: vi.fn().mockResolvedValue(enabledAi),
        describeExplainTask: vi.fn().mockResolvedValue({ ...disclosure, series: "The House", seriesNumber: "1", publisher: "Bloomsbury", description: "A man lives in a house of endless halls." }),
        acceptTerms: vi.fn(), explainPassage: vi.fn(), cancel: vi.fn(),
      },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));
    const dialog = document.querySelector("#context-assistant")!;
    expect(dialog.textContent).toContain("Asking about this passage transmits");
    expect(dialog.textContent).toContain("The House, book 1");
    expect(dialog.textContent).toContain("Bloomsbury");
    expect(dialog.querySelector("details summary")?.textContent).toBe("The book's description is sent too");
    expect(dialog.querySelector("details")?.textContent).toContain("A man lives in a house of endless halls.");
  });

  it("explains straight away once the provider is accepted, then answers follow-ups", async () => {
    const explainPassage = vi.fn()
      .mockResolvedValueOnce({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "A house read as a presence.", saveable: true })
      .mockResolvedValueOnce({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "The tides stand for memory.", saveable: true });
    const followUpDisclosure = { ...disclosure, disclosureId: "eeeeeeee-0000-4000-8000-000000000000", consented: true };
    const describeExplainTask = vi.fn().mockResolvedValueOnce({ ...disclosure, consented: true }).mockResolvedValue(followUpDisclosure);
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) },
      ai: { describe: vi.fn().mockResolvedValue(enabledAi), describeExplainTask, acceptTerms: vi.fn(), explainPassage, cancel: vi.fn() },
      // The desktop can open books, so its panel offers the Reader tab switched to below.
      reader: { open: vi.fn().mockResolvedValue(undefined) },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));
    const dialog = document.querySelector("#context-assistant")!;
    expect(explainPassage).toHaveBeenCalledTimes(1);
    expect(explainPassage.mock.calls[0]?.[0]).not.toHaveProperty("followUp");
    expect(dialog.textContent).toContain("A house read as a presence.");

    const field = dialog.querySelector<HTMLTextAreaElement>(`#ai-question-${highlightId}`)!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "What do the tides mean?"); field.dispatchEvent(new Event("input", { bubbles: true })); await tick(); });
    await click(button("Send question", dialog));
    expect(explainPassage).toHaveBeenLastCalledWith(expect.objectContaining({
      disclosureId: followUpDisclosure.disclosureId,
      followUp: { question: "What do the tides mean?", history: [
        { role: "reader", text: "Explain this passage." },
        { role: "companion", text: "A house read as a presence." },
      ] },
    }));
    expect(dialog.textContent).toContain("What do the tides mean?");
    expect(dialog.textContent).toContain("The tides stand for memory.");
    await selectSidebar("reader");
    await selectSidebar("assistant");
    expect(dialog.textContent).toContain("The tides stand for memory.");
    expect(explainPassage).toHaveBeenCalledTimes(2);
  });

  it("saves an answer as an AI note the passage then shows", async () => {
    const createNote = vi.fn().mockResolvedValue({});
    const listHighlights = vi.fn()
      .mockResolvedValueOnce({ entries: [entry()], hasMore: false })
      .mockResolvedValue({ entries: [entry({ notes: [{ id: "f1f1f1f1-0000-4000-8000-000000000000" as NoteId, bookId: firstBookId, highlightId, markdown: "A house read as a presence.", origin: "ai", createdAt: 1, updatedAt: 1, revision: 1 }] })], hasMore: false });
    override({
      library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]), createNote },
      ai: {
        describe: vi.fn().mockResolvedValue(enabledAi),
        describeExplainTask: vi.fn().mockResolvedValue({ ...disclosure, consented: true }),
        acceptTerms: vi.fn(),
        explainPassage: vi.fn().mockResolvedValue({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "A house read as a presence.", saveable: true }),
        cancel: vi.fn(),
      },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));

    const dialog = document.querySelector("#context-assistant")!;
    await click(button("Save as reflection", dialog));
    expect(createNote).toHaveBeenCalledWith({ bookId: firstBookId, highlightId, markdown: "A house read as a presence.", origin: "ai" });
    expect(button("Saved to this highlight", dialog)?.disabled).toBe(true);
    expect(document.body.textContent).toContain("AI reflection");
  });

  it("offers no save for an answer the companion declined", async () => {
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) },
      ai: {
        describe: vi.fn().mockResolvedValue(enabledAi),
        describeExplainTask: vi.fn().mockResolvedValue({ ...disclosure, consented: true }),
        acceptTerms: vi.fn(),
        explainPassage: vi.fn().mockResolvedValue({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "I can only help discuss this saved passage.", saveable: false }),
        cancel: vi.fn(),
      },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));
    const dialog = document.querySelector("#context-assistant")!;
    expect(dialog.textContent).toContain("I can only help discuss this saved passage.");
    expect(button("Save as note", dialog)).toBeUndefined();
  });

  it("keeps the saved state when only the follow-up refresh fails", async () => {
    const createNote = vi.fn().mockResolvedValue({});
    const listHighlights = vi.fn()
      .mockResolvedValueOnce({ entries: [entry()], hasMore: false })
      .mockRejectedValueOnce(new Error("refresh failed"));
    override({
      library: { listHighlights, listBooks: vi.fn().mockResolvedValue([]), createNote },
      ai: {
        describe: vi.fn().mockResolvedValue(enabledAi),
        describeExplainTask: vi.fn().mockResolvedValue({ ...disclosure, consented: true }),
        acceptTerms: vi.fn(),
        explainPassage: vi.fn().mockResolvedValue({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "A house read as a presence.", saveable: true }),
        cancel: vi.fn(),
      },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));
    const dialog = document.querySelector("#context-assistant")!;
    await click(button("Save as reflection", dialog));
    expect(button("Saved to this highlight", dialog)?.disabled).toBe(true);
    expect(dialog.textContent).toContain("was saved as a reflection");
    expect(dialog.textContent).not.toContain("could not be saved");
    expect(button("Try again", dialog)).toBeUndefined();
  });

  it("reports a reached free-tier limit and retries the same question", async () => {
    const explainPassage = vi.fn()
      .mockRejectedValueOnce(new Error("The gemini per-day request limit was reached. Try again in 45 seconds."))
      .mockResolvedValueOnce({ providerId: "gemini", model: "gemini-3.8-flash", explanation: "A house read as a presence.", saveable: true });
    override({
      library: { listHighlights: vi.fn().mockResolvedValue({ entries: [entry()], hasMore: false }), listBooks: vi.fn().mockResolvedValue([]) },
      ai: {
        describe: vi.fn().mockResolvedValue(enabledAi),
        describeExplainTask: vi.fn().mockResolvedValue({ ...disclosure, consented: true }),
        acceptTerms: vi.fn(),
        explainPassage,
        cancel: vi.fn(),
      },
    });
    // Quote actions live on the work's own page; Writing cards only open it.
    await renderBookPage();
    await click(button("Explain this passage"));
    const dialog = document.querySelector("#context-assistant")!;
    expect(dialog.querySelector("[role='alert']")?.textContent)
      .toContain("The gemini per-day request limit was reached. Try again in 45 seconds.");
    await click(button("Try again", dialog));
    expect(explainPassage).toHaveBeenCalledTimes(2);
    expect(dialog.textContent).toContain("A house read as a presence.");
  });
});

describe("threads", () => {
  it("creates a thread and opens its passages from the list", async () => {
    const thread = { id: threadId, name: "Unreliable rooms", description: "Places that resist their maps.", passageCount: 1, createdAt: 1, updatedAt: 1, revision: 1 };
    const create = vi.fn().mockResolvedValue(thread);
    const get = vi.fn().mockResolvedValue({
      thread,
      passages: [{ highlightId, bookId: firstBookId, bookTitle: "Piranesi", authors: ["Susanna Clarke"], text: "The House is kept because it keeps us.", notes: [], addedAt: 1 }],
    });
    override({ threads: { list: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([thread]), create, get } });
    await render("#/threads");
    await click(button("Create your first thread"));
    const form = document.querySelector<HTMLFormElement>("main form");
    form!.querySelector<HTMLInputElement>("input[name='name']")!.value = thread.name;
    form!.querySelector<HTMLTextAreaElement>("textarea[name='description']")!.value = thread.description;
    await act(async () => { form!.requestSubmit(); await tick(); await tick(); });
    expect(create).toHaveBeenCalledWith({ name: thread.name, description: thread.description });
    const open = document.querySelector<HTMLAnchorElement>(`a[href='#/threads/${threadId}']`);
    expect(open?.textContent).toContain("Unreliable rooms");
    await visit(open!.getAttribute("href")!);
    expect(get).toHaveBeenCalledWith(threadId);
    expect(document.body.textContent).toContain("The House is kept because it keeps us.");
  });

  it("opens the most recently added thread beside the list, with figures across the top", async () => {
    const older = { id: "00000000-0000-4000-8000-0000000000f1" as ThreadId, name: "Older idea", passageCount: 1, createdAt: 1, updatedAt: 1, revision: 1 };
    const newer = { id: threadId, name: "Unreliable rooms", description: "Places that resist their maps.", passageCount: 2, createdAt: 1, updatedAt: 1, revision: 1 };
    const passage = (id: string, text: string, addedAt: number) => ({ highlightId: id as HighlightId, bookId: firstBookId, bookTitle: "Piranesi", authors: ["Susanna Clarke"], text, notes: [], addedAt });
    const get = vi.fn().mockImplementation(async (id: ThreadId) => id === threadId
      ? { thread: newer, passages: [passage(highlightId, "The House is kept because it keeps us.", 50), passage("00000000-0000-4000-8000-0000000000f2", "Another room.", 40)] }
      : { thread: older, passages: [passage(highlightId, "The House is kept because it keeps us.", 10)] });
    const piranesi = { id: firstBookId, medium: "book" as const, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 2 };
    override({ threads: { list: vi.fn().mockResolvedValue([older, newer]), get }, works: { list: vi.fn().mockResolvedValue({ items: [piranesi], hasMore: false }) } });
    await render("#/threads");
    const rows = [...document.querySelectorAll<HTMLAnchorElement>("nav[aria-label='Your threads'] a")];
    expect(rows.map((row) => row.querySelector("strong")?.textContent)).toEqual(["Unreliable rooms", "Older idea"]);
    expect(rows[0]!.getAttribute("aria-current")).toBe("page");
    expect(document.querySelector("#thread-title")?.textContent).toBe("Unreliable rooms");
    expect(document.body.textContent).toContain("Another room.");
    // Two distinct passages across both threads, out of the library's two.
    expect(document.body.textContent).toContain("100% of your quotes");
  });

  it("deletes a thread only after the in-app confirmation", async () => {
    const thread = { id: threadId, name: "Unreliable rooms", passageCount: 1, createdAt: 1, updatedAt: 1, revision: 3 };
    const remove = vi.fn().mockResolvedValue(undefined);
    override({ threads: { list: vi.fn().mockResolvedValue([thread]), get: vi.fn().mockResolvedValue({ thread, passages: [] }), delete: remove } });
    await render("#/threads");

    await click(button("Delete Unreliable rooms"));
    expect(confirmation()?.textContent).toContain("The passages themselves will stay in your library.");
    await click(button("Cancel", confirmation()));
    expect(confirmation()).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();

    await click(button("Delete Unreliable rooms"));
    await click(button("Delete thread", confirmation()));
    expect(remove).toHaveBeenCalledWith({ id: threadId, expectedRevision: 3 });
  });

  it("removes a passage from a thread with the passage's current revision", async () => {
    const thread = { id: threadId, name: "Unreliable rooms", passageCount: 1, createdAt: 1, updatedAt: 1, revision: 1 };
    const setHighlightMembership = vi.fn().mockResolvedValue({ changed: true, bookId: firstBookId, highlightId, highlightRevision: 8, threadIds: [] });
    override({
      library: { getBookContents: vi.fn().mockResolvedValue({ book: {}, highlights: [{ id: highlightId, revision: 7 }], standaloneNotes: [] }) },
      threads: {
        get: vi.fn().mockResolvedValue({ thread, passages: [{ highlightId, bookId: firstBookId, bookTitle: "Piranesi", authors: [], text: "Passage", notes: [], addedAt: 1 }] }),
        getHighlightMembership: vi.fn().mockResolvedValue([threadId]),
        setHighlightMembership,
      },
    });
    await render(`#/threads/${threadId}`);
    await click(button("Remove from thread"));
    expect(setHighlightMembership).toHaveBeenCalledWith({ bookId: firstBookId, highlightId, threadIds: [], expectedHighlightRevision: 7 });
  });

  it("ends loading announcements when initial thread and daily reads fail", async () => {
    override({
      library: { listBooks: vi.fn().mockResolvedValue([{ id: firstBookId, title: "Piranesi", authors: [], status: "reading", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 }]) },
      threads: { list: vi.fn().mockRejectedValue(new Error("unavailable")) },
      daily: { ensure: vi.fn().mockRejectedValue(new Error("unavailable")) },
    });
    await render("#/threads");
    expect(document.body.textContent).toContain("could not open your threads");
    expect(document.body.textContent).not.toContain("Opening your threads");
    await visit("#/statistics");
    expect(document.body.textContent).toContain("Today's highlight could not be chosen");
    expect(document.body.textContent).not.toContain("Preparing today's passage");
  });
});

describe("imports", () => {
  it("reviews a file inside the import tool, commits it, and reports it in notifications", async () => {
    const commit = vi.fn().mockResolvedValue({ booksCreated: 1, booksReused: 0, highlightsCreated: 2, annotationsUpdated: 1, notesCreated: 1, conflictsCreated: 1 });
    override({
      imports: {
        chooseFile: vi.fn().mockResolvedValue({
          token: "0f7b7f76-5ba7-4b59-8f0d-4c1a5f8c2c1b",
          fileName: "KoboReader.sqlite",
          provider: "kobo",
          sourceProfiles: [],
          newSourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c",
          suggestedSourceName: "Kobo — KoboReader",
          preview: { document: { formatVersion: 1, books: [{ providerRecordId: "book", title: "Piranesi", authors: ["Susanna Clarke"] }], annotations: [] }, warnings: [] },
        }),
        commit,
      },
    });
    await render();
    await click(button("Import"));
    const dialog = document.querySelector("main");
    expect(dialog?.querySelector("h1")?.textContent).toBe("Import");
    await click(button("Choose file", dialog!));
    expect(dialog?.textContent).toContain("KoboReader.sqlite (Kobo database)");
    await click(button("Import highlights and reflections", dialog!));
    expect(commit).toHaveBeenCalledWith({ token: "0f7b7f76-5ba7-4b59-8f0d-4c1a5f8c2c1b", sourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c", newSourceName: "Kobo — KoboReader" });
    expect(dialog?.textContent).toContain("Import complete: 3 added, 1 updated, 1 new book.");
    expect(dialog?.querySelector("a[href='#/import/conflicts']")?.textContent).toContain("1 conflicting version saved for review");
    expect(document.querySelector("section[aria-label='Import notifications']")?.textContent).toContain("KoboReader.sqlite");
  });

  it("asks before merging into a book that matches on title and author alone, but chooses one that shares passages", async () => {
    const pending = (confident: boolean) => ({
      token: "0f7b7f76-5ba7-4b59-8f0d-4c1a5f8c2c1b", fileName: "KoboReader.sqlite", provider: "kobo", sourceProfiles: [],
      newSourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c", suggestedSourceName: "Kobo — KoboReader",
      preview: { document: { formatVersion: 1, books: [{ providerRecordId: "book", title: "Piranesi", authors: ["Susanna Clarke"] }], annotations: [] }, warnings: [] },
      bookMatches: [{ providerRecordId: "book", candidates: [{ bookId: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], archived: false }], links: [], confident }],
    });
    const chooseFile = vi.fn().mockResolvedValueOnce(pending(false)).mockResolvedValueOnce(pending(true));
    override({ imports: { chooseFile, commit: vi.fn() } });
    await render("#/import");
    const main = document.querySelector("main")!;
    await click(button("Choose file", main));
    // Another edition or a translation can share a title and an author.
    expect(button("Import highlights and reflections", main)?.disabled).toBe(true);
    await click(button("Choose a different file", main));
    expect(button("Import highlights and reflections", main)?.disabled).toBe(false);
  });

  it("reviews a Letterboxd export: names what stays behind, waits for a choice on an unsure match, and includes logged films only when asked", async () => {
    const keeper = "letterboxd:film:2019:the lantern keeper";
    const harbour = "letterboxd:film:2021:paper harbour";
    const commit = vi.fn().mockResolvedValue({ booksCreated: 2, booksReused: 0, highlightsCreated: 0, annotationsUpdated: 0, notesCreated: 2, conflictsCreated: 0 });
    override({ imports: { commit, chooseFile: vi.fn().mockResolvedValue({
      token: "0f7b7f76-5ba7-4b59-8f0d-4c1a5f8c2c1b", fileName: "letterboxd.zip", provider: "letterboxd", sourceProfiles: [],
      newSourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c", suggestedSourceName: "Letterboxd — export",
      preview: {
        document: { formatVersion: 1, books: [
          { providerRecordId: keeper, title: "The Lantern Keeper", authors: [], work: { medium: "film", releaseYear: 2019 }, status: "finished" },
          { providerRecordId: harbour, title: "Paper Harbour", authors: [], work: { medium: "film", releaseYear: 2021 }, status: "finished", optIn: true },
        ], annotations: [{ providerRecordId: "review", bookProviderRecordId: keeper, note: "★★★★½\n\nQuiet." }] },
        warnings: [{ code: "skipped-records", message: "Not imported: likes (1 film; Leaflogue has no likes)." }],
      },
      bookMatches: [{ providerRecordId: keeper, candidates: [{ bookId: firstBookId, title: "The Lantern Keeper", authors: [], archived: false }], links: [], confident: false }],
    }) } });
    await render("#/import");
    const main = document.querySelector("main")!;
    await click(button("Choose file", main));
    expect(main.textContent).toContain("Not imported: likes (1 film; Leaflogue has no likes).");
    expect(main.textContent).toContain("with your rating as stars at the top");
    expect(main.textContent).toContain("Film · 2019");
    expect(main.textContent).not.toContain("Paper Harbour");
    // A same-titled film without a matching year is offered, never chosen for the reader.
    expect(button("Import films and reviews", main)?.disabled).toBe(true);
    await click(main.querySelector<HTMLInputElement>("input[type='checkbox']")!);
    expect(main.textContent).toContain("Paper Harbour");
    expect(main.querySelector("[aria-label='Import The Lantern Keeper into']")).not.toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("statistics", () => {
  it("shows totals, charts with text alternatives, and the most quoted works", async () => {
    await render("#/statistics");
    // A library of books alone reads as a reading page, without medium tabs.
    expect(document.querySelector("h1")?.textContent).toBe("Your reading");
    expect(document.querySelector("[role='tablist'][aria-label='Medium']")).toBeNull();
    expect(document.body.textContent).toContain("Books with writing");
    expect(document.body.textContent).toContain("on 50% of quotes");
    const tables = Array.from(document.querySelectorAll("figure.ui-bars table"));
    const months = tables.find((table) => table.querySelector("caption")?.textContent === "Quotes and reflections by month");
    expect(months?.querySelector("tbody tr:last-child td")?.textContent).toBe("3");
    expect(document.body.textContent).toContain("Nothing finished has a finish date yet.");
    expect(document.body.textContent).toContain("What these numbers use");
    expect(document.querySelector(`a[href='#/library/${firstBookId}']`)?.textContent).toBe("Piranesi");
  });
});

describe("statistics across media", () => {
  const arrivalId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
  const arrival = { id: arrivalId, medium: "film", title: "Arrival", authors: ["Denis Villeneuve"], status: "finished", completedOn: `${new Date().getFullYear()}-01-01`, details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 } as Work;
  const piranesi: Book = { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false, createdAt: 0, updatedAt: 0, revision: 1, highlightCount: 2 };
  const favourites = { id: "favourites", version: 1, title: "Favourite passages", count: "passages", show: "number" } as const;

  async function renderMixed(layout?: readonly { widget: string }[]) {
    const base = await bridge().statistics.get();
    const evaluate = vi.fn().mockResolvedValue([{ kind: "number", value: 7 }]);
    const save = vi.fn();
    override({
      statistics: { get: vi.fn().mockResolvedValue({ ...base, media: counted(
        [{ book: piranesi, highlights: [keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc31", firstBookId, true), keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc32", firstBookId, false)], standaloneNotes: [] }],
        [{ work: arrival, highlights: [keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc41", arrivalId, false)], standaloneNotes: [] }],
      ) }) },
      dashboards: { describe: vi.fn().mockResolvedValue(layout ? { widgets: [favourites], statistics: layout } : {}), save },
      widgets: { evaluate },
    });
    await render("#/statistics");
    return { evaluate, save };
  }

  const tabs = () => Array.from(document.querySelectorAll("[role='tablist'][aria-label='Medium'] [role='tab']"));
  const tab = (name: string) => tabs().find((element) => element.textContent?.startsWith(name)) as HTMLButtonElement;

  it("names only the media with something finished, never a count of none", async () => {
    await renderMixed();
    // Piranesi is still being read: one film watched, and no "0 books finished" beside it.
    expect(document.body.textContent).toContain("Finished1film watched this year");
    expect(document.body.textContent).not.toContain("0 books finished");
  });

  it("offers one row of medium tabs with counts, and every widget follows the tab chosen", async () => {
    await renderMixed();
    expect(document.querySelector("h1")?.textContent).toBe("What stayed with you");
    expect(tabs().map((element) => element.textContent)).toEqual(["All media4", "Books3", "Films1"]);
    expect(document.body.textContent).toContain("Works with writing");
    // Where it came from stacks each month by medium, with a table for screen readers.
    const months = Array.from(document.querySelectorAll("figure.ui-bars table")).find((table) => table.querySelector("caption")?.textContent === "Quotes and reflections by month");
    expect(Array.from(months?.querySelectorAll("thead th") ?? []).map((cell) => cell.textContent)).toEqual(["Books", "Films", "Total"]);
    expect(Array.from(months?.querySelectorAll("tbody tr:last-child td") ?? []).map((cell) => cell.textContent)).toEqual(["3", "1", "4"]);

    await click(tab("Films"));
    expect(document.querySelector("h1")?.textContent).toBe("Your watching");
    expect(tab("Films").getAttribute("aria-selected")).toBe("true");
    expect(document.body.textContent).toContain("Films with writing");
    expect(document.body.textContent).toContain("Most quoted films");
    expect(document.querySelector(`a[href='#/works/${arrivalId}']`)?.textContent).toBe("Arrival");
    expect(document.querySelector(`a[href='#/library/${firstBookId}']`)).toBeNull();
    expect(document.body.textContent).toContain("Finished1film watched this year");

    await click(tab("Books"));
    expect(document.querySelector("h1")?.textContent).toBe("Your reading");
  });

  it("follows the period chosen", async () => {
    await renderMixed();
    await choose(document.querySelector<HTMLButtonElement>("[role='combobox'][aria-label='Period']"), "all");
    const years = Array.from(document.querySelectorAll("figure.ui-bars table")).find((table) => table.querySelector("caption")?.textContent === "Quotes and reflections by year");
    expect(years?.querySelector("tbody tr th")?.textContent).toBe(String(new Date().getFullYear()));
    expect(document.body.textContent).toContain("all time");
  });

  it("shows custom widgets under All media, named as books, and under Books, but on no other tab", async () => {
    const { evaluate } = await renderMixed([{ widget: "quotes" }, { widget: "custom:favourites" }]);
    expect(document.body.textContent).toContain("Favourite passages · books");
    expect(evaluate).toHaveBeenCalledWith([favourites]);
    await click(tab("Books"));
    expect(document.body.textContent).toContain("Favourite passages");
    expect(document.body.textContent).not.toContain("· books");
    await click(tab("Films"));
    expect(document.body.textContent).not.toContain("Favourite passages");
    await click(button("Customise"));
    expect(document.body.textContent).toContain("Shows on the All media and Books tabs");
  });

  it("counts weekdays, lengths, hours and recent quotes for whichever tab is chosen", async () => {
    await renderMixed([{ widget: "weekdays" }, { widget: "lengths" }, { widget: "hours" }, { widget: "recent" }]);
    const total = (caption: string) => Array.from(Array.from(document.querySelectorAll("figure.ui-bars table")).find((table) => table.querySelector("caption")?.textContent === caption)?.querySelectorAll("tbody td") ?? [])
      .reduce((sum, cell) => sum + Number(cell.textContent), 0);
    expect(total("Quotes by weekday")).toBe(3);
    expect(total("Quotes by length in characters")).toBe(3);
    // The two book quotes came without a time from their device.
    expect(document.body.textContent).toContain("1 of 3 quotes has a time.");
    await click(tab("Films"));
    expect(total("Quotes by weekday")).toBe(1);
    expect(total("Quotes by the hour you kept them")).toBe(1);
    expect(document.querySelector(`a[href*='#/works/${arrivalId}']`)?.textContent).toBe("Arrival");
    expect(document.querySelector(`a[href*='#/library/${firstBookId}']`)).toBeNull();
  });

  it("names what is in progress in the tab's own words, and says where works stand", async () => {
    await renderMixed([{ widget: "reading-now" }, { widget: "standing" }]);
    expect(document.body.textContent).toContain("In progress");
    expect(document.body.textContent).toContain("1 watched");
    await click(tab("Books"));
    expect(document.body.textContent).toContain("Currently reading");
    await click(tab("Films"));
    expect(document.body.textContent).toContain("Watched1");
    // A status with nothing in it is left out.
    expect(document.body.textContent).not.toContain("Want to watch0");
  });

  it("says where an added widget shows when the tab in view has nothing for it, and goes there", async () => {
    const { save } = await renderMixed();
    save.mockImplementation(async (dashboard: string, layout: unknown) => (layout ? { [dashboard]: layout } : {}));
    await click(tab("Films"));
    await click(button("Customise"));
    await click(button("In progress"));
    await click(button("Done"));
    const toast = document.querySelector("[data-toast]");
    expect(toast?.textContent).toContain("“In progress” is added, but has nothing to show here");
    expect(toast?.textContent).toContain("Shows on the All media and Books tabs");
    await click(button("Go to Books"));
    expect(tab("Books").getAttribute("aria-selected")).toBe("true");
    expect(document.body.textContent).toContain("Currently reading");
  });

  it("takes that notice away with the page, as its button only works there", async () => {
    const { save } = await renderMixed();
    save.mockImplementation(async (dashboard: string, layout: unknown) => (layout ? { [dashboard]: layout } : {}));
    await click(tab("Films"));
    await click(button("Customise"));
    await click(button("In progress"));
    await click(button("Done"));
    expect(document.querySelector("[data-toast]")).not.toBeNull();
    await visit("#/library");
    expect(document.querySelector("[data-toast]")).toBeNull();
  });

  it("says so when the library has nothing for an added widget yet, once for several", async () => {
    const { save } = await renderMixed();
    save.mockImplementation(async (dashboard: string, layout: unknown) => (layout ? { [dashboard]: layout } : {}));
    await click(button("Customise"));
    await click(button("Platforms"));
    await click(button("Done"));
    expect(document.querySelector("[data-toast]")?.textContent).toContain("It appears once your library has something for it");
    act(() => clearToasts());
    await click(button("Customise"));
    await click(button("Characters you quote"));
    await click(button("Anime and other shows"));
    await click(button("Done"));
    // Platforms was there already, so only the two new ones are named.
    expect(Array.from(document.querySelectorAll("[data-toast]")).map((toast) => toast.textContent)).toEqual(["2 widgets you added have nothing to show hereCharacters you quote, Anime and other shows"]);
  });

  it("keeps a widget on the page once it is added and Done is pressed", async () => {
    const { save } = await renderMixed();
    save.mockImplementation(async (dashboard: string, layout: unknown) => (layout ? { [dashboard]: layout } : {}));
    await click(button("Customise"));
    await click(button("By weekday"));
    await click(button("Done"));
    expect(button("Customise")).toBeDefined();
    expect(document.body.textContent).toContain("By weekday");
    // It is in plain sight, so there is nothing to explain.
    expect(document.querySelector("[data-toast]")).toBeNull();
  });
});

describe("customising a dashboard", () => {
  it("removes, adds, and resizes widgets, then saves the layout", async () => {
    const save = vi.fn().mockImplementation(async (dashboard: string, layout: unknown) => (layout ? { [dashboard]: layout } : {}));
    override({ dashboards: { describe: vi.fn().mockResolvedValue({}), save } });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("Remove Voices you quote"));
    expect(document.body.textContent).not.toContain("Susanna ClarkeAuthor");
    await click(button("Recently kept"));
    await choose(document.querySelector<HTMLButtonElement>("[role='combobox'][aria-label='Where it came from width']"), "full");
    await click(button("Done"));
    const [dashboard, layout] = save.mock.calls[0] as [string, { widget: string; width?: string }[]];
    expect(dashboard).toBe("statistics");
    expect(layout.map(({ widget }) => widget)).not.toContain("voices");
    expect(layout.at(-1)?.widget).toBe("recent");
    expect(layout.find(({ widget }) => widget === "months")).toEqual({ widget: "months", width: "full" });
    expect(button("Customise")).toBeDefined();
  });

  it("uses a saved layout and stores the default as no layout", async () => {
    const save = vi.fn().mockResolvedValue({});
    override({ dashboards: { describe: vi.fn().mockResolvedValue({ statistics: [{ widget: "lengths" }] }), save } });
    await render("#/statistics");
    expect(document.body.textContent).toContain("Quote length");
    expect(document.body.textContent).not.toContain("Books with writing");
    await click(button("Customise"));
    await click(button("Default layout"));
    await click(button("Done"));
    expect(save).toHaveBeenCalledWith("statistics", null);
    expect(document.body.textContent).toContain("Books with writing");
  });

  it("offers the passage and reading widgets only to add, and shows them once added", async () => {
    const base = await bridge().statistics.get();
    // One quote last year, timed by its device at nine in the evening.
    const now = new Date();
    const at = new Date(now.getFullYear() - 1, now.getMonth(), 1, 21).getTime();
    const book: Book = { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], status: "reading", archived: false, createdAt: 0, updatedAt: 0, revision: 1, highlightCount: 1 };
    override({
      statistics: { get: vi.fn().mockResolvedValue({ ...base, media: counted([{ book, highlights: [{ ...keptQuote("98da45c8-a8ea-42fc-aaae-8d75ec12dc51", firstBookId, false), createdAt: at, sourceCreatedAt: at }], standaloneNotes: [] }]) }) },
      dashboards: { describe: vi.fn().mockResolvedValue({ statistics: [{ widget: "reading-now" }, { widget: "hours" }, { widget: "pick-up" }, { widget: "on-this-day" }] }), save: vi.fn() },
    });
    await render("#/statistics");
    await choose(document.querySelector<HTMLButtonElement>("[role='combobox'][aria-label='Period']"), "all");
    expect(document.body.textContent).toContain("Currently reading");
    expect(document.querySelector<HTMLAnchorElement>("a[href*='#/library/']")?.textContent).toBe("Piranesi");
    expect(document.body.textContent).toContain("mostly at night");
    // Nothing kept from Piranesi for a year, so it counts as waiting.
    expect(document.body.textContent).toContain("Pick back up");
    expect(document.body.textContent).toContain("in earlier years");
  });

  it("leaves the new widgets off the default pages", async () => {
    await render("#/statistics");
    const optional = ["In progress", "Time of day", "Recently kept", "Pick back up", "On this day", "Where things stand", "By decade", "Familiar faces", "Platforms"];
    for (const title of [...optional, "Currently reading"]) {
      expect(document.body.textContent).not.toContain(title);
    }
    await click(button("Customise"));
    for (const title of optional) {
      expect(button(title)).toBeDefined();
    }
  });

  it("puts the edit back with Cancel", async () => {
    const save = vi.fn();
    override({ dashboards: { describe: vi.fn().mockResolvedValue({}), save } });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("Remove What these numbers use"));
    await click(button("Cancel"));
    expect(document.body.textContent).toContain("What these numbers use");
    expect(save).not.toHaveBeenCalled();
  });
});

describe("custom widgets", () => {
  const favourites = { id: "favourites", version: 1, title: "Favourites by weekday", count: "passages", groupBy: "weekday", where: [{ field: "tag", is: "Favourite" }], show: "bars", sort: "label", limit: 24 } as const;
  const groups = { kind: "groups", groups: [{ key: "mon", label: "Mon", value: 3 }, { key: "tue", label: "Tue", value: 1 }], total: 4, missing: 0, hidden: 0 } as const;

  function dialog(): HTMLDialogElement {
    const open = document.querySelector<HTMLDialogElement>("dialog[open][aria-labelledby$='-heading']");
    if (!open) throw new Error("The widget builder is not open");
    return open;
  }

  function field(label: string): HTMLInputElement | HTMLButtonElement {
    const element = Array.from(dialog().querySelectorAll("label")).find((candidate) => candidate.textContent?.startsWith(label))?.control
      ?? dialog().querySelector<HTMLButtonElement>(`[role="combobox"][aria-label='${label}']`);
    if (!(element instanceof HTMLInputElement || element instanceof HTMLButtonElement)) throw new Error(`Field ${label} is missing`);
    return element;
  }

  async function type(input: HTMLInputElement | HTMLButtonElement, value: string): Promise<void> {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
    });
  }

  it("builds a widget with a live preview, saves it, and places it on the page", async () => {
    const evaluate = vi.fn().mockImplementation(async (widgets: readonly { groupBy?: string; show: string }[]) => widgets.map((widget) => (
      widget.groupBy === "tag" ? { kind: "groups", groups: [{ key: "favourite", label: "Favourite", value: 4 }], total: 4, missing: 0, hidden: 0 } : groups
    )));
    const saveWidget = vi.fn().mockImplementation(async (widget: unknown) => ({ widgets: [widget] }));
    const save = vi.fn().mockImplementation(async (dashboard: string, layout: unknown) => ({ [dashboard]: layout }));
    override({ dashboards: { describe: vi.fn().mockResolvedValue({}), save }, widgets: { evaluate, save: saveWidget } });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("New widget"));
    await type(field("Title"), "Favourites by weekday");
    await choose(field("Group by") as HTMLButtonElement, "weekday");
    await click(button("Add a filter", dialog()));
    await choose(field("Filter 1 field") as HTMLButtonElement, "tag");
    // The filter offers the tags in this library.
    const value = field("Filter 1 value") as HTMLButtonElement;
    await choose(value, "Favourite");
    expect(value.textContent).toContain("Favourite");
    await choose(value, "Favourite");
    // The preview draws the count with the shared charts.
    expect(dialog().querySelector("figure.ui-bars caption")?.textContent).toBe("Favourites by weekday");
    expect(dialog().textContent).toContain("Only where tag is Favourite.");
    await click(button("Add widget", dialog()));
    expect(saveWidget).toHaveBeenCalledWith({ id: "favourites-by-weekday", version: 1, title: "Favourites by weekday", count: "passages", groupBy: "weekday", where: [{ field: "tag", is: "Favourite" }], show: "bars", limit: 24, sort: "label" });
    expect(document.querySelector("dialog[open][aria-labelledby$='-heading']")).toBeNull();
    await click(button("Done"));
    const [, layout] = save.mock.calls[0] as [string, { widget: string }[]];
    expect(layout.at(-1)).toEqual({ widget: "custom:favourites-by-weekday" });
  });

  it("asks for a title before saving", async () => {
    const saveWidget = vi.fn();
    override({ widgets: { save: saveWidget } });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("New widget"));
    await click(button("Add widget", dialog()));
    expect(saveWidget).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain("Give the widget a title.");
  });

  it("shows a saved custom widget and edits it from its toolbar", async () => {
    const evaluate = vi.fn().mockImplementation(async (widgets: readonly unknown[]) => widgets.map(() => groups));
    const saveWidget = vi.fn().mockImplementation(async (widget: unknown) => ({ widgets: [widget], statistics: [{ widget: "custom:favourites" }] }));
    override({
      dashboards: { describe: vi.fn().mockResolvedValue({ widgets: [favourites], statistics: [{ widget: "passages" }, { widget: "custom:favourites" }] }), save: vi.fn() },
      widgets: { evaluate, save: saveWidget },
    });
    await render("#/statistics");
    const caption = Array.from(document.querySelectorAll("figure.ui-bars caption")).find((element) => element.textContent === "Favourites by weekday");
    expect(caption?.closest("figure")?.querySelector("tbody tr td")?.textContent).toBe("3");
    expect(evaluate).toHaveBeenCalledWith([favourites]);
    await click(button("Customise"));
    await click(button("Edit Favourites by weekday"));
    expect((field("Title") as HTMLInputElement).value).toBe("Favourites by weekday");
    await choose(field("Show as") as HTMLButtonElement, "ranked");
    await click(button("Save widget", dialog()));
    expect(saveWidget).toHaveBeenCalledWith({ ...favourites, show: "ranked", limit: 6, sort: "count" });
  });

  it("deletes a custom widget after asking", async () => {
    const deleteWidget = vi.fn().mockResolvedValue({ statistics: [{ widget: "passages" }] });
    override({
      dashboards: { describe: vi.fn().mockResolvedValue({ widgets: [favourites], statistics: [{ widget: "passages" }, { widget: "custom:favourites" }] }), save: vi.fn() },
      widgets: { delete: deleteWidget },
    });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("Delete Favourites by weekday"));
    expect(confirmation()?.textContent).toContain("Delete “Favourites by weekday”?");
    await click(button("Delete widget", confirmation()));
    expect(deleteWidget).toHaveBeenCalledWith("favourites");
    expect(button("Edit Favourites by weekday")).toBeUndefined();
    // Still customising: the confirmation's buttons did not end the session.
    expect(button("Done")).toBeDefined();
  });

  it("imports widget files into the list of widgets to add", async () => {
    const importWidgets = vi.fn().mockResolvedValue({ layouts: { widgets: [favourites] }, added: ["Favourites by weekday"], unchanged: 1 });
    override({ widgets: { import: importWidgets } });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("Import widgets"));
    expect(importWidgets).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("Added “Favourites by weekday”");
    expect(document.body.textContent).toContain("One widget was already here.");
    await click(button("Favourites by weekday"));
    expect(button("Edit Favourites by weekday")).toBeDefined();
  });

  it("says why an import was refused", async () => {
    override({ widgets: { import: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'widgets:import': Error: bad.json: This is not a Leaflogue widget file")) } });
    await render("#/statistics");
    await click(button("Customise"));
    await click(button("Import widgets"));
    expect(document.body.textContent).toContain("Nothing was imported. bad.json: This is not a Leaflogue widget file");
  });
});

describe("duplicates", () => {
  it("suggests reviewing a likely duplicate book on the library page", async () => {
    override({ library: { findDuplicates: vi.fn().mockResolvedValue({ books: [{ bookIds: [firstBookId, secondBookId], title: "Piranesi" }], passages: [] }) } });
    await render("#/library");
    expect(document.body.textContent).toContain("These may be the same book imported twice.");
    expect(document.querySelector(`a[href='#/library/${firstBookId}?merge=${secondBookId}']`)?.textContent).toBe("Review");
  });
});

describe("connected readers", () => {
  it("offers a plugged-in Kobo and reads it without a file dialog", async () => {
    const chooseFile = vi.fn();
    const chooseReader = vi.fn().mockResolvedValue({
      token: "0f7b7f76-5ba7-4b59-8f0d-4c1a5f8c2c1b",
      fileName: "KoboReader.sqlite",
      provider: "kobo",
      sourceProfiles: [],
      newSourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c",
      suggestedSourceName: "Kobo — KOBOeReader",
      preview: { document: { formatVersion: 1, books: [{ providerRecordId: "book", title: "Piranesi", authors: [] }], annotations: [] }, warnings: [] },
    });
    override({ imports: { chooseFile, chooseReader, listReaders: vi.fn().mockResolvedValue([{ id: "a".repeat(32), kind: "kobo", label: "KOBOeReader" }]) } });
    await render();
    await click(button("Import"));
    const dialog = document.querySelector("main")!;
    expect(dialog.textContent).toContain("Your Kobo KOBOeReader is plugged in.");
    await click(button("Import from Kobo", dialog));
    expect(chooseReader).toHaveBeenCalledWith("a".repeat(32));
    expect(chooseFile).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("KoboReader.sqlite (Kobo database)");
  });

  const koboImport = () => ({
    token: crypto.randomUUID(),
    fileName: "KoboReader.sqlite",
    provider: "kobo",
    sourceProfiles: [],
    newSourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c",
    suggestedSourceName: "Kobo — KOBOeReader",
    preview: { document: { formatVersion: 1, books: [{ providerRecordId: "book", title: "Piranesi", authors: [] }], annotations: [] }, warnings: [] },
  });
  const receipt = { booksCreated: 1, booksReused: 0, highlightsCreated: 4, annotationsUpdated: 0, notesCreated: 0, conflictsCreated: 0 };
  const kobo = { id: "a".repeat(32), kind: "kobo", label: "KOBOeReader" } as const;

  it("offers to import from a reader automatically after importing from it", async () => {
    const approveReader = vi.fn().mockResolvedValue({ readerId: kobo.id, kind: "kobo", label: "KOBOeReader", approvedAt: 1 });
    override({ imports: {
      chooseReader: vi.fn().mockResolvedValue(koboImport()),
      commit: vi.fn().mockResolvedValue(receipt),
      listReaders: vi.fn().mockResolvedValue([kobo]),
      listApprovals: vi.fn().mockResolvedValue([]),
      approveReader,
    } });
    await render("#/import");
    const page = document.querySelector("main")!;
    expect(button("Import from KOBOeReader automatically", page)).toBeUndefined();
    await click(button("Import from Kobo", page));
    await click(button("Import highlights and reflections", page));
    expect(page.textContent).toContain("Import complete");
    await click(button("Import from KOBOeReader automatically", page));
    expect(approveReader).toHaveBeenCalledWith(kobo.id);
    expect(page.textContent).toContain("KOBOeReader imports automatically whenever it's connected while Leaflogue is open.");
  });

  it("does not offer approval for a file chosen by hand", async () => {
    override({ imports: {
      chooseFile: vi.fn().mockResolvedValue(koboImport()),
      commit: vi.fn().mockResolvedValue(receipt),
      listApprovals: vi.fn().mockResolvedValue([]),
      approveReader: vi.fn(),
    } });
    await render("#/import");
    const page = document.querySelector("main")!;
    await click(button("Choose file", page));
    await click(button("Import highlights and reflections", page));
    expect(page.textContent).toContain("Import complete");
    expect(page.textContent).not.toContain("automatically");
  });

  it("lists automatic imports in the bell and opens a reader that needs a choice", async () => {
    let announce: ((event: unknown) => void) | undefined;
    const chooseReader = vi.fn().mockResolvedValue(koboImport());
    override({ imports: {
      chooseReader,
      listReaders: vi.fn().mockResolvedValue([kobo]),
      onAutomaticImport: vi.fn((listener: (event: unknown) => void) => { announce = listener; return () => undefined; }),
    } as never });
    await render();
    await act(async () => {
      announce!({ outcome: "imported", reader: kobo, sourceName: "My Kobo", receipt, finishedAt: 1 });
      announce!({ outcome: "review", reader: kobo, finishedAt: 2 });
    });
    const bell = document.querySelector<HTMLElement>("summary[aria-label^='Notifications']")!;
    expect(bell.getAttribute("aria-label")).toContain("1 reader to review");
    const popover = document.querySelector("section[aria-label='Import notifications']")!;
    expect(popover.textContent).toContain("Imported automatically: 4 added, 0 updated");
    expect(popover.textContent).toContain("Some books need a choice before they're imported.");
    await click(button("Review import", popover));
    expect(window.location.hash).toBe("#/import");
    expect(chooseReader).toHaveBeenCalledWith(kobo.id);
  });

  it("asks for the browser's OK from the bell when an approved drive can't be read, and clears once allowed", async () => {
    let announce: ((event: unknown) => void) | undefined;
    const allowReader = vi.fn().mockResolvedValue(undefined);
    override({ imports: {
      allowReader,
      onAutomaticImport: vi.fn((listener: (event: unknown) => void) => { announce = listener; return () => undefined; }),
    } as never });
    await render();
    const kindle = { id: "b".repeat(32), kind: "kindle", label: "Kindle" };
    await act(async () => { announce!({ outcome: "needs-permission", reader: kindle, finishedAt: 3 }); });
    const bell = document.querySelector<HTMLElement>("summary[aria-label^='Notifications']")!;
    expect(bell.getAttribute("aria-label")).toContain("1 reader waiting for your OK");
    const popover = document.querySelector("section[aria-label='Import notifications']")!;
    expect(popover.textContent).toContain("Your browser needs your OK to read Kindle again before it imports.");
    await click(button("Allow reading Kindle", popover as HTMLElement));
    expect(allowReader).toHaveBeenCalledWith(kindle.id);
    expect(button("Allow reading Kindle", popover as HTMLElement)).toBeUndefined();
  });

  it("lists automatic imports from before the window opened once, even when one is also heard live", async () => {
    const earlier = { outcome: "imported", reader: kobo, sourceName: "My Kobo", receipt, finishedAt: 1 };
    let announce: ((event: unknown) => void) | undefined;
    override({ imports: {
      recentAutomaticImports: vi.fn().mockResolvedValue([earlier]),
      onAutomaticImport: vi.fn((listener: (event: unknown) => void) => { announce = listener; return () => undefined; }),
    } as never });
    await render();
    await act(async () => { announce!(earlier); });
    const popover = document.querySelector("section[aria-label='Import notifications']")!;
    expect(popover.textContent?.match(/Imported automatically: 4 added/gu)).toHaveLength(1);
  });
});

describe("synced change review", () => {
  const conflictId = "e1b7a0d4-3c55-4b43-9d53-4f7a3b0d2c11";
  const conflict = {
    id: conflictId, kind: "note", bookId: firstBookId, bookTitle: "Piranesi",
    preservedBody: "Written offline on the train", preservedOnThisDevice: true,
    currentBody: "Written on the laptop", passageText: "The House is kept",
    restore: "copy", currentRevision: 4, createdAt: 1,
  };

  it("is announced by the notification bell only while something waits", async () => {
    await render();
    expect(document.querySelector("summary[aria-label='Import notifications']")).not.toBeNull();
    expect(document.querySelector(".ll-notification-count")).toBeNull();

    override({ sync: { listConflicts: vi.fn().mockResolvedValue({ conflicts: [conflict], total: 1 }) } });
    await visit("#/highlights");
    expect(document.querySelector("summary")?.getAttribute("aria-label")).toBe("Notifications, 1 synced version to review");
    expect(document.querySelector(".ll-notification-count")?.textContent).toBe("1");
    expect(document.querySelector(".ll-popover a[href='#/sync/conflicts']")?.textContent).toBe("1 synced version to review");
    expect(document.querySelector(".ll-popover")?.textContent).not.toContain("All caught up.");
  });

  it("compares both versions without device details and restores with the revision shown", async () => {
    let resolved = false;
    const resolveConflict = vi.fn().mockImplementation(async () => { resolved = true; });
    const listConflicts = vi.fn().mockImplementation(async () => resolved ? { conflicts: [], total: 0 } : { conflicts: [conflict], total: 1 });
    override({ sync: { listConflicts, resolveConflict } });
    await render("#/sync/conflicts");
    await act(async () => { await tick(); await tick(); });
    expect(document.title).toBe("Review synced changes | Leaflogue");
    expect(document.querySelector("h1")?.textContent).toBe("Review synced changes");
    expect(document.body.textContent).toContain("Reflection written on this device");
    await click(button("Compare versions"));
    const text = document.querySelector(".ll-conflicts")?.textContent ?? "";
    expect(text).toContain("On the passage");
    expect(text).toContain("Written on the laptop");
    expect(text).toContain("Written offline on the train");
    expect(text).toContain("Restoring adds this version as a new reflection");
    expect(text).toContain("already in your library stays untouched");
    await click(button("Restore this version"));
    expect(resolveConflict).toHaveBeenCalledWith({ id: conflictId, resolution: "restore", expectedRevision: 4 });
    expect(document.querySelector(".ll-empty")?.textContent).toBe("No synced changes need review.");
  });

  it("asks before discarding and offers no restore when the book is archived", async () => {
    const resolveConflict = vi.fn().mockResolvedValue(undefined);
    override({ sync: { listConflicts: vi.fn().mockResolvedValue({
      conflicts: [{ ...conflict, restore: "unavailable", currentBody: undefined }], total: 1,
    }), resolveConflict } });
    await render("#/sync/conflicts");
    await click(button("Compare versions"));
    expect(button("Restore this version")).toBeUndefined();
    expect(document.body.textContent).toContain("This reflection was deleted.");
    expect(document.body.textContent).toContain("Its book is archived.");
    await click(button("Discard this version"));
    expect(confirmation()?.textContent).toContain("cannot be recovered");
    await click(button("Cancel", confirmation()));
    expect(resolveConflict).not.toHaveBeenCalled();
    await click(button("Discard this version"));
    await act(async () => {
      confirmation()?.dispatchEvent(new Event("cancel", { cancelable: true }));
      await tick();
    });
    expect(confirmation()).toBeUndefined();
    expect(resolveConflict).not.toHaveBeenCalled();
  });

  it("refreshes a stale review instead of applying it", async () => {
    const listConflicts = vi.fn().mockResolvedValue({ conflicts: [conflict], total: 1 });
    override({ sync: { listConflicts, resolveConflict: vi.fn().mockRejectedValue(new Error("changed")) } });
    await render("#/sync/conflicts");
    const reads = listConflicts.mock.calls.length;
    await click(button("Compare versions"));
    await click(button("Restore this version"));
    expect(document.querySelector("[role='alert']")?.textContent).toContain("changed while you were reviewing it");
    expect(listConflicts.mock.calls.length).toBeGreaterThan(reads);
  });
});

describe("command palette", () => {
  const books: Book[] = [
    { id: firstBookId, title: "Piranesi", authors: ["Susanna Clarke"], series: "House", status: "reading", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 },
    { id: secondBookId, title: "The Left Hand of Darkness", authors: ["Ursula K. Le Guin"], status: "unread", archived: false, createdAt: 1, updatedAt: 2, revision: 1, highlightCount: 0 },
  ];
  const tag = { id: tagId, name: "Revisit", bookCount: 1, highlightCount: 2, createdAt: 1, updatedAt: 1, revision: 1 } as const;
  const thread = { id: threadId, name: "Impossible architecture", passageCount: 1, createdAt: 1, updatedAt: 1, revision: 1 } as const;
  const collection = { id: collectionId, name: "Quiet wonders", bookCount: 1, createdAt: 1, updatedAt: 1, revision: 1 } as const;
  const enabledAi = {
    enabled: true,
    selectedConnection: "gemini",
    connections: [{ id: "gemini", provider: "gemini", label: "Google Gemini", models: ["gemini-3.8-flash"], defaultModel: "gemini-3.8-flash", selectedModel: "gemini-3.8-flash", capabilities: ["chat"], credential: "saved" as const, consented: true, removable: false }],
    providers: [{ id: "gemini", models: ["gemini-3.8-flash"], defaultModel: "gemini-3.8-flash" }],
    assistant: { library: true, appState: true, suggestions: true },
  };

  function installPaletteLibrary(listHighlights = vi.fn().mockImplementation(async (query: HighlightQuery) => ({
    entries: query.search
      ? [entry(), entry({ id: "0d5f8b6e-1f7a-4c3e-9b2d-6a1e4f2c8b90" as HighlightId, text: "Statues stand in every hall.", notes: [{ id: "f1c2d3e4-5a6b-4c7d-8e9f-a0b1c2d3e4f5" as NoteId, bookId: firstBookId, highlightId: "0d5f8b6e-1f7a-4c3e-9b2d-6a1e4f2c8b90" as HighlightId, markdown: "The weather of the soul, again.", origin: "reader", createdAt: 1, updatedAt: 1, revision: 1 }] })]
      : query.bookId === firstBookId ? [entry()] : [],
    hasMore: false,
  })), extraWorks: readonly Work[] = []) {
    override({
      library: {
        listBooks: vi.fn().mockResolvedValue(books),
        listHighlights,
        getBookContents: vi.fn().mockImplementation(async (id: BookId) => ({ book: books.find((book) => book.id === id), highlights: await listed(id), standaloneNotes: [] })),
      },
      organization: {
        listTags: vi.fn().mockResolvedValue([tag]),
        listCollections: vi.fn().mockResolvedValue([collection]),
        getBook: vi.fn().mockImplementation(async (id: BookId) => ({ bookId: id, collectionIds: [], tagIds: [], highlightTags: [] })),
      },
      threads: { list: vi.fn().mockResolvedValue([thread]) },
      works: { list: vi.fn().mockResolvedValue({ items: [...books.map((book) => ({ ...book, medium: "book", details: {} })), ...extraWorks], hasMore: false }) },
    });
    return { listHighlights };
  }

  const palette = () => document.querySelector<HTMLDialogElement>("dialog[aria-label='Search and commands']");
  const field = () => palette()!.querySelector<HTMLInputElement>("[role='combobox']")!;
  const options = () => Array.from(palette()?.querySelectorAll<HTMLElement>("[role='option']") ?? []);
  const titles = () => options().map((option) => option.querySelector("span > span")?.textContent ?? "");
  const groupNames = () => Array.from(palette()?.querySelectorAll("[role='group'] > [role='presentation']") ?? []).map((heading) => heading.textContent);
  const selected = () => options().find((option) => option.getAttribute("aria-selected") === "true");

  async function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.activeElement ?? window): Promise<void> {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
      await tick();
      await tick();
    });
  }

  async function openPalette(): Promise<void> {
    await press("k", { ctrlKey: true }, window);
  }

  async function type(text: string): Promise<void> {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field(), text);
      field().dispatchEvent(new Event("input", { bubbles: true }));
      await tick();
      await tick();
    });
  }

  /** Let the debounced passage search answer. */
  async function settle(ms = 200): Promise<void> {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await tick();
    });
  }

  it("opens with ⌘K (Ctrl K) or the header's search button, and gives focus back when closed", async () => {
    installPaletteLibrary();
    await render();
    const bar = document.querySelector<HTMLButtonElement>(".ui-header button[aria-label='Search and commands']")!;
    expect(bar).not.toBeNull();
    const start = document.querySelector<HTMLElement>("[aria-label='Main navigation'] a")!;
    start.focus();
    await openPalette();
    expect(palette()?.open).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(field().getAttribute("aria-expanded")).toBe("true");
    expect(field().getAttribute("aria-controls")).toBe(palette()!.querySelector("[role='listbox']")!.id);
    await press("Escape");
    expect(palette()?.open).toBe(false);
    expect(document.activeElement).toBe(start);

    // Pressing the search button opens the palette.
    await act(async () => { bar.focus(); await tick(); });
    await click(bar);
    expect(palette()?.open).toBe(true);
    expect(document.activeElement).toBe(field());
    // ⌘K again closes it, and the bar it returns to does not reopen it.
    await openPalette();
    expect(palette()?.open).toBe(false);
    expect(document.activeElement).toBe(bar);
    expect(palette()?.open).toBe(false);
  });

  it("shows recent items, this page's commands, and the prefixes before anything is typed", async () => {
    installPaletteLibrary();
    await render();
    await openPalette();
    expect(palette()!.textContent).toContain("Narrow with");
    for (const hint of [">actions", "#tags", "@authors", "/pages and settings"]) expect(palette()!.textContent).toContain(hint);
    // The library adds its own commands, such as managing collections.
    // A shelf of covers comes first: what is being read now.
    expect(groupNames()).toEqual(["Continue", "This page", "Pages", "Actions"]);
    expect(titles()[0]).toBe("Piranesi");
    expect(titles()).toContain("Manage collections");
    // An action's shortcut is shown beside it.
    const sidebar = options().find((option) => option.textContent?.includes("Hide the sidebar"));
    expect(sidebar?.querySelector("kbd")?.textContent).toBe("Ctrl+B");

    await type("pira");
    expect(titles()[0]).toBe("Piranesi");
    await press("Enter");
    expect(window.location.hash).toBe(`#/library/${firstBookId}`);

    await openPalette();
    // Already on the shelf, it is not listed again under Recent.
    expect(groupNames()[0]).toBe("Continue");
    expect(titles().filter((title) => title === "Piranesi")).toHaveLength(1);
    expect((JSON.parse(localStorage.getItem("leaflogue.palette")!) as { recent: unknown[] }).recent[0]).toMatchObject({ key: `book:${firstBookId}`, title: "Piranesi" });
    // The book page's own commands are offered while it is open.
    expect(groupNames()).toContain("This page");
    expect(titles()).toContain("Mark as finished");
  });

  it("moves through results with the arrow keys, wrapping at either end, and runs the selected one", async () => {
    installPaletteLibrary();
    await render();
    await openPalette();
    await type("/");
    const count = options().length;
    expect(count).toBeGreaterThan(3);
    expect(selected()).toBe(options()[0]);
    expect(field().getAttribute("aria-activedescendant")).toBe(options()[0]!.id);
    await press("ArrowDown");
    expect(selected()).toBe(options()[1]);
    expect(field().getAttribute("aria-activedescendant")).toBe(options()[1]!.id);
    await press("ArrowUp");
    await press("ArrowUp");
    expect(selected()).toBe(options()[count - 1]);
    await press("ArrowDown");
    await press("ArrowDown");
    expect(selected()?.textContent).toContain("Writing");
    await press("Enter");
    expect(palette()?.open).toBe(false);
    expect(window.location.hash).toBe("#/highlights");
  });

  it("narrows to actions, tags, authors, or pages and settings with a prefix", async () => {
    installPaletteLibrary();
    await render();
    await openPalette();
    await type(">");
    expect(new Set(groupNames())).toEqual(new Set(["Actions", "This page"]));
    expect(titles()).toContain("Add to library");
    expect(titles()).not.toContain("Piranesi");

    await type("#");
    expect(groupNames()).toEqual(["Tags"]);
    expect(titles()).toEqual(["Revisit"]);
    await press("Enter");
    expect(window.location.hash).toBe(`#/highlights?tag=${tagId}`);

    await openPalette();
    await type("@le guin");
    expect(groupNames()).toEqual(["Library"]);
    expect(titles()).toEqual(["The Left Hand of Darkness"]);

    await type("/statistics");
    expect(new Set(groupNames())).toEqual(new Set(["Pages"]));
    await type("/backup");
    expect(groupNames()).toEqual(["Settings"]);
    expect(titles().slice(0, 2)).toEqual(["Create a backup", "Restore a backup"]);
  });

  it("finds films and their quotes too, opening each on the film's page", async () => {
    const filmId = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41" as BookId;
    const film = { id: filmId, medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], status: "finished", details: {}, archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 1 } as unknown as Work;
    const quote = entry({ id: "0d5f8b6e-1f7a-4c3e-9b2d-6a1e4f2c8b91" as HighlightId, bookId: filmId, bookTitle: "Perfect Days", medium: "film", text: "Next time is next time. Now is now." });
    installPaletteLibrary(vi.fn().mockImplementation(async (query: HighlightQuery) => ({ entries: query.search ? [quote] : [], hasMore: false })), [film]);
    await render();
    await openPalette();
    await type("perfect");
    expect(titles()).toContain("Perfect Days");
    await type("next time");
    await settle();
    expect(titles()).toContain("Next time is next time. Now is now.");
    await press("Enter");
    expect(window.location.hash).toBe(`#/works/${filmId}?highlight=${quote.id}`);
  });

  it("finds books, threads, collections, passages, and notes together, ending with a search of all highlights", async () => {
    const { listHighlights } = installPaletteLibrary();
    await render();
    await openPalette();
    await type("weather");
    // Passages wait for a pause in typing.
    expect(listHighlights).not.toHaveBeenCalledWith(expect.objectContaining({ search: "weather" }));
    await settle();
    expect(listHighlights).toHaveBeenCalledWith({ search: "weather", sort: "relevance", medium: "any", limit: 8 });
    expect(groupNames()).toEqual(expect.arrayContaining(["Quotes", "Reflections"]));
    expect(titles()).toContain("Every room of the House keeps its weather.");
    expect(titles()).toContain("The weather of the soul, again.");
    expect(groupNames().at(-1)).toBe("Search");
    expect(titles().at(-1)).toBe("Search Writing for “weather”");

    await press("ArrowUp");
    await press("Enter");
    expect(window.location.hash).toBe("#/highlights?q=weather");
    expect(document.querySelector<HTMLInputElement>("main input[type='search']")?.value).toBe("weather");

    await openPalette();
    // After the shelf of what is being read, the recent search.
    expect(titles()[1]).toBe("“weather”");
    await press("ArrowDown");
    await press("Enter");
    // A recent search fills the palette again rather than running.
    expect(field().value).toBe("weather");

    await type("archi");
    expect(titles()).toContain("Impossible architecture");
    await type("quiet");
    expect(titles()[0]).toBe("Quiet wonders");
    await press("Enter");
    expect(window.location.hash).toBe(`#/library?collection=${collectionId}`);
  });

  it("ignores a passage search answer that arrives after a newer one", async () => {
    let answerFirst: ((page: { entries: HighlightListEntry[]; hasMore: boolean }) => void) | undefined;
    const listHighlights = vi.fn().mockImplementation((query: HighlightQuery) => query.search === "hous"
      ? new Promise((resolve) => { answerFirst = resolve; })
      : Promise.resolve({ entries: query.search ? [entry({ text: "The House is kept by tides." })] : [], hasMore: false }));
    installPaletteLibrary(listHighlights);
    await render();
    await openPalette();
    await type("hous");
    await settle();
    await type("house");
    await settle();
    await act(async () => { answerFirst?.({ entries: [entry({ text: "An old answer about a hous." })], hasMore: false }); await tick(); });
    expect(titles()).toContain("The House is kept by tides.");
    expect(titles()).not.toContain("An old answer about a hous.");
  });

  it("opens a passage centred on its book page, and copies it with Ctrl Enter", async () => {
    installPaletteLibrary();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await render();
    await openPalette();
    await type("every room");
    await settle();
    const index = titles().indexOf("Every room of the House keeps its weather.");
    for (let step = 0; step < index; step += 1) await press("ArrowDown");
    expect(palette()!.textContent).toContain("copy the passage");
    await press("Enter", { ctrlKey: true });
    expect(writeText).toHaveBeenCalledWith("Every room of the House keeps its weather.");
    await openPalette();
    await type("every room");
    await settle();
    for (let step = 0; step < titles().indexOf("Every room of the House keeps its weather."); step += 1) await press("ArrowDown");
    await press("Enter");
    expect(window.location.hash).toBe(`#/library/${firstBookId}?highlight=${highlightId}`);
  });

  it("opens Settings at the chosen control and focuses it", async () => {
    installPaletteLibrary();
    override({ ai: { describe: vi.fn().mockResolvedValue(enabledAi) } });
    await render();
    await openPalette();
    await type("check for updates automatically");
    expect(titles()[0]).toBe("Check for updates automatically");
    expect(options()[0]!.textContent).toContain("Settings · Backups and your data");
    await press("Enter");
    expect(window.location.hash).toBe("#/settings");
    await settle(150);
    const checkbox = document.querySelector<HTMLInputElement>("[data-setting='updates-automatic']");
    expect(checkbox).not.toBeNull();
    expect(document.activeElement).toBe(checkbox);
    expect(checkbox!.closest("label")!.hasAttribute("data-setting-flash")).toBe(true);

    // A control inside a closed section opens the section first.
    await openPalette();
    await type("ai provider");
    await press("Enter");
    await settle(150);
    expect(document.activeElement?.getAttribute("data-setting")).toBe("ai-provider");
    expect(document.activeElement?.closest("details")?.open).toBe(true);
  });

  it("marks every setting the palette lists on the Settings page", async () => {
    const { SETTINGS } = await import("./palette/settings-index");
    override({
      ai: { describe: vi.fn().mockResolvedValue(enabledAi), saveAssistantAccess: vi.fn().mockResolvedValue(enabledAi) },
      remote: { describe: vi.fn().mockResolvedValue({ configured: true, provider: "convex", host: "example.convex.cloud", deployment: "example", source: "file", transport: "tls", syncKeySaved: true }) },
      windows: { open: vi.fn().mockResolvedValue(undefined), reopen: vi.fn().mockResolvedValue(undefined), restoration: vi.fn().mockResolvedValue(false), background: vi.fn().mockResolvedValue({ keepRunning: false, openAtLogin: false }) },
      imports: { listRememberedReaders: vi.fn().mockResolvedValue([]), forgetReader: vi.fn() },
    });
    await render("#/settings");
    await settle(50);
    const missing = SETTINGS.filter(({ id, host }: { id: string; host?: string }) => host !== "web" && !document.querySelector(`[data-setting='${id}']`)).map(({ id }) => id);
    expect(missing).toEqual([]);
  });

  it("watches a folder of Boox exports from the Import page, and forgets it in Settings", async () => {
    const folder = { id: "b".repeat(32), kind: "boox", label: "Boox exports" } as const;
    const connectReader = vi.fn().mockResolvedValueOnce(folder).mockRejectedValueOnce(new Error("Error invoking remote method: nothing there"));
    const chooseReader = vi.fn().mockRejectedValue(new Error("unreadable"));
    override({ imports: { connectReader, chooseReader } });
    await render("#/import");
    expect(document.body.textContent).toContain("Watch a folder of Boox exports, such as one your cloud storage syncs");
    await click(button("Watch a Boox folder"));
    expect(chooseReader).toHaveBeenCalledWith(folder.id);
    await click(button("Watch a Boox folder"));
    expect(document.body.textContent).toContain("Leaflogue found no Boox exports in that folder.");
  });

  it("lists the Boox folders it watches in Settings, and forgets one", async () => {
    const folder = { id: "b".repeat(32), kind: "boox", label: "Boox exports" } as const;
    const forgetReader = vi.fn().mockResolvedValue(undefined);
    override({ imports: {
      listRememberedReaders: vi.fn().mockResolvedValue([folder]), forgetReader,
      listApprovals: vi.fn().mockResolvedValue([{ readerId: folder.id, kind: "boox", label: "Boox exports", approvedAt: 1, sourceName: "My Boox" }]),
    } });
    await render("#/settings");
    await settle(50);
    const list = document.querySelector("ul[aria-label='Watched Boox folders']")!;
    expect(list.textContent).toContain("Boox exports");
    await click(button("Forget Boox exports", list as HTMLElement));
    expect(forgetReader).toHaveBeenCalledWith(folder.id);
    expect(document.querySelector("ul[aria-label='Watched Boox folders']")).toBeNull();
    expect(document.querySelector("#settings-imports")?.textContent).toContain("None yet. Choose Watch a Boox folder on the Import page");
    // It no longer imports automatically either.
    expect(document.querySelector("#settings-imports")?.textContent).toContain("No readers import automatically.");
  });

  describe("in the web app", () => {
    async function asWebApp(host: Record<string, unknown> = {}) {
      const current = await bridge().system.getCapabilities();
      const web = { kind: "web", backend: "convex", deployment: "https://quiet-otter-123.convex.cloud", account: "reader@example.test", ...host } as const;
      override({
        host: web,
        ai: { describe: vi.fn().mockResolvedValue(enabledAi) },
        session: { signOut: vi.fn().mockResolvedValue(undefined), changeDeployment: vi.fn().mockResolvedValue(undefined) },
        system: { getCapabilities: vi.fn().mockResolvedValue({ ...current, host: web }) },
      });
    }

    it("marks every setting it lists on the web Settings page, and lists nothing the web lacks", async () => {
      const { settingsFor } = await import("./palette/settings-index");
      installPaletteLibrary();
      await asWebApp();
      // A browser that can connect drives, as Chrome and Edge can.
      override({ imports: { listRememberedReaders: vi.fn().mockResolvedValue([]), forgetReader: vi.fn() } });
      const web = settingsFor({ kind: "web", backend: "convex" }).map(({ id }) => id);
      for (const desktopOnly of ["themes-folder", "theme-import", "sync-url", "backup-create", "backup-restore", "export", "updates-check", "storage-locations"]) expect(web).not.toContain(desktopOnly);
      await render("#/settings");
      await settle(50);
      expect(web.filter((id) => !document.querySelector(`[data-setting='${id}']`))).toEqual([]);
    });

    it("lists drives that import automatically and stops one, where the browser can connect drives", async () => {
      await asWebApp();
      const removeApproval = vi.fn().mockResolvedValue(undefined);
      override({ imports: {
        listApprovals: vi.fn().mockResolvedValue([{ readerId: "a".repeat(32), kind: "kindle", label: "Kindle", sourceName: "My Kindle", approvedAt: 1 }]),
        removeApproval,
      } });
      await render("#/settings");
      const section = document.querySelector("#settings-imports")!;
      expect(section.textContent).toContain("KindleKindle · into My Kindle");
      expect(document.querySelector("[data-setting='auto-import']")).not.toBeNull();
      await click(button("Stop importing from Kindle automatically", section as HTMLElement));
      expect(removeApproval).toHaveBeenCalledWith("a".repeat(32));
    });

    it("lists the drives this browser remembers and forgets one", async () => {
      await asWebApp();
      const forgetReader = vi.fn().mockResolvedValue(undefined);
      override({ imports: {
        listApprovals: vi.fn().mockResolvedValue([]),
        removeApproval: vi.fn(),
        listRememberedReaders: vi.fn().mockResolvedValue([
          { id: "a".repeat(32), kind: "kobo", label: "KOBOeReader" },
          { id: "c".repeat(32), kind: "koreader", label: "KOBOeReader" },
        ]),
        forgetReader,
      } });
      await render("#/settings");
      const list = document.querySelector("ul[aria-label='Drives this browser remembers']")!;
      expect(list.textContent).toContain("KOReader on KOBOeReader");
      await click(button("Forget KOReader on KOBOeReader", list as HTMLElement));
      expect(forgetReader).toHaveBeenCalledWith("c".repeat(32));
      expect(list.textContent).not.toContain("KOReader on KOBOeReader");
    });

    it("says where automatic import works in a browser that can't connect drives", async () => {
      await asWebApp();
      override({ imports: { listApprovals: undefined, removeApproval: undefined } });
      await render("#/settings");
      expect(document.querySelector("#settings-imports")?.textContent).toContain("In Chrome or Edge, connect your Kobo, Kindle, PocketBook, Tolino or KOReader drive, or a folder of Boox exports, on the Import page");
    });

    it("searches the library and offers only what a browser can do", async () => {
      installPaletteLibrary();
      await asWebApp();
      await render();
      await openPalette();
      await type(">");
      const actions = titles();
      expect(actions).toEqual(expect.arrayContaining(["Import highlights from a file", "Add to library", "Sign out"]));
      for (const missing of ["Export your library", "Create a backup", "Check for updates", "Sync now"]) expect(actions).not.toContain(missing);
      await type("/");
      expect(titles()).not.toContain("Review synced changes");
      await type("backup");
      expect(titles().filter((title) => /backup/iu.test(title) && !title.startsWith("Search Writing"))).toEqual([]);
      await type("theme folder");
      expect(titles()).not.toContain("Themes folder");
      await type("piranesi");
      expect(titles()[0]).toBe("Piranesi");
      await press("Enter");
      expect(window.location.hash).toBe(`#/library/${firstBookId}`);
    });

    it("signs out from the palette through Settings", async () => {
      installPaletteLibrary();
      await asWebApp();
      const signOut = vi.fn().mockResolvedValue(undefined);
      override({ session: { signOut } });
      await render();
      await openPalette();
      await type(">sign out");
      expect(titles()[0]).toBe("Sign out");
      await press("Enter");
      await settle(100);
      expect(window.location.hash).toBe("#/settings");
      expect(signOut).toHaveBeenCalledOnce();
    });
  });

  it("runs app actions: hiding the sidebar and adding a book", async () => {
    installPaletteLibrary();
    await render("#/highlights");
    await openPalette();
    await type(">sidebar");
    expect(titles()[0]).toBe("Hide the sidebar");
    await press("Enter");
    expect(document.querySelector("[aria-label='Main navigation']")?.hasAttribute("data-expanded")).toBe(false);

    await openPalette();
    await type(">add to library");
    await press("Enter");
    expect(window.location.hash).toBe("#/library");
    expect(document.querySelector<HTMLDialogElement>("dialog[aria-labelledby]:has(input[name='title'])")?.open ?? Array.from(document.querySelectorAll("dialog[open] h2")).some((heading) => heading.textContent === "Add to your library")).toBe(true);
  });

  it("switches between light and dark from the palette", async () => {
    installPaletteLibrary();
    await render();
    await openPalette();
    await type(">dark mode");
    expect(titles()[0]).toBe("Switch to dark mode");
    await press("Enter");
    expect(saveAppearance).toHaveBeenCalledWith({ themeId: appearanceConfiguration().themeId, mode: "dark" });
  });

  it("offers AI actions only while AI is switched on", async () => {
    installPaletteLibrary();
    await render(`#/library/${firstBookId}?highlight=${highlightId}`);
    await openPalette();
    await type(">explain");
    expect(titles()).not.toContain("Explain this passage");
    await press("Escape");

    if (root) act(() => root?.unmount());
    root = createRoot(container!);
    override({ ai: { describe: vi.fn().mockResolvedValue(enabledAi), describeExplainTask: vi.fn().mockReturnValue(new Promise(() => undefined)) } });
    await render(`#/library/${firstBookId}?highlight=${highlightId}`);
    await openPalette();
    await type(">explain");
    expect(titles()).toContain("Explain this passage");
    await press("Enter");
    expect(document.querySelector("#context-assistant-tab")?.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("#reading-context")?.hasAttribute("hidden")).toBe(false);
  });

  it("imports straight from a plugged-in reader", async () => {
    installPaletteLibrary();
    const chooseReader = vi.fn().mockResolvedValue(undefined);
    override({ imports: { chooseReader, listReaders: vi.fn().mockResolvedValue([{ id: "a".repeat(32), kind: "kobo", label: "KOBOeReader" }]) } });
    await render();
    await openPalette();
    await type(">kobo");
    expect(titles()[0]).toBe("Import from your Kobo");
    await press("Enter");
    expect(window.location.hash).toBe("#/import");
    expect(chooseReader).toHaveBeenCalledWith("a".repeat(32));
  });
});


it("shows live sync phases, counters, and completion in Settings", async () => {
  const listeners = new Set<(status: import("@leaflogue/contracts").SyncStatus) => void>();
  override({ remote: { describe: vi.fn().mockResolvedValue({ configured: true, provider: "convex", host: "example.convex.cloud", deployment: "example", source: "file", transport: "tls", syncKeySaved: true }) }, sync: {
    status: vi.fn().mockResolvedValue({ state: "idle" }),
    onStatus: (listener: (status: import("@leaflogue/contracts").SyncStatus) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } });
  await render(); await visit("#/settings");
  const status = document.querySelector('section[aria-label="Synchronization status"]');
  expect(status).not.toBeNull();
  await act(async () => {
    for (const listener of listeners) listener({ state: "syncing", progress: { phase: "pull", pushed: 12, pulled: 150, superseded: 2, bootstrapped: 0, remaining: 0 } });
    await tick();
  });
  expect(status?.textContent).toContain("Receiving changes…");
  expect(status?.textContent).toContain("12 sent · 150 received · 2 already current · 0 queued");
  expect(status?.querySelector("progress")?.hasAttribute("value")).toBe(false);
  await act(async () => {
    for (const listener of listeners) listener({ state: "idle", lastFinishedAt: 1700000000000, lastResult: { status: "complete", bootstrapped: 0, pushed: 12, pulled: 180, superseded: 2 } });
    await tick();
  });
  expect(status?.textContent).toContain("12 sent, 180 received, 2 already current");
  expect(status?.querySelector("progress")).toBeNull();
});

it("never shows a late reply for the previous book on the next book's page", async () => {
  const titles: Record<string, string> = { [firstBookId]: "Piranesi", [secondBookId]: "The Left Hand of Darkness" };
  const book = (id: BookId, title = titles[id]!): Book => ({ id, title, authors: [], status: "unread", archived: false, createdAt: 1, updatedAt: 1, revision: 1, highlightCount: 0 });
  let finishLate: ((value: unknown) => void) | undefined;
  const getBookContents = vi.fn().mockImplementation(async (id: BookId) => ({ book: book(id), highlights: [], standaloneNotes: [] }));
  override({ library: { getBookContents } });
  await render(`#/library/${firstBookId}`);
  expect(document.querySelector("h1")?.textContent).toBe("Piranesi");
  // A change starts a refresh of the first book, which answers only after the reader has moved on.
  getBookContents.mockImplementationOnce(() => new Promise((resolve) => { finishLate = resolve; }));
  await act(async () => { window.dispatchEvent(new Event("leaflogue:annotations-changed")); await tick(); });
  await visit(`#/library/${secondBookId}`);
  expect(document.querySelector("h1")?.textContent).toBe("The Left Hand of Darkness");
  await act(async () => { finishLate!({ book: book(firstBookId, "Piranesi (stale)"), highlights: [], standaloneNotes: [] }); await tick(); await tick(); });
  expect(document.querySelector("h1")?.textContent).toBe("The Left Hand of Darkness");
});
