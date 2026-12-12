import { IMPORT_PROVIDER_NAMES } from "@leaflogue/contracts";
import type { AppearanceConfiguration, Collection, ConnectedReader, HighlightListEntry, ShortcutId, SystemHost, Tag, Thread } from "@leaflogue/contracts";
import type { IconName } from "@leaflogue/ui";
import type { Work } from "@leaflogue/contracts";
import { workLabel } from "@leaflogue/domain";
import { href, navigate } from "../router";
import type { PageCommand } from "./commands";
import { normalize } from "./fuzzy";
import type { RecentEntry } from "./recent";
import { onHost, openSetting, sectionLabel, settingsFor } from "./settings-index";
import { addToLibrary, saveAppearance, shownMode, startImport } from "./actions";

/** The palette's groups, in the order they appear when nothing outranks them. */
export const GROUPS = ["Continue", "Recent", "This page", "Library", "Quotes", "Reflections", "Tags", "Threads", "Collections", "Pages", "Settings", "Actions", "Search"] as const;
export type GroupName = (typeof GROUPS)[number];

/** One row the palette can show and run. */
export interface PaletteItem {
  readonly key: string;
  readonly group: GroupName;
  readonly title: string;
  readonly subtitle?: string;
  /** Other words that should find it. */
  readonly keywords?: string;
  readonly icon: IconName;
  readonly shortcut?: string;
  /** Set in the reading serif, as a passage is. */
  readonly quote?: boolean;
  readonly run: () => void;
  readonly secondary?: { readonly label: string; readonly run: () => void };
  /** What to remember when it is chosen; `false` remembers nothing. */
  readonly remember?: Omit<RecentEntry, "at"> | false;
  /** Instead of running, put these words in the palette's input. */
  readonly fill?: string;
  /** Left out of the suggestions shown before anything is typed. */
  readonly onlyWhenSearched?: boolean;
  /** The work whose cover stands in for the icon: the work itself, or the one a quote is from. */
  readonly coverOf?: string;
}

/** What the palette reads from the library each time it opens. */
export interface PaletteSources {
  /** Every work in the library, archived ones included. */
  readonly works: readonly Work[];
  readonly tags: readonly Tag[];
  readonly collections: readonly Collection[];
  readonly threads: readonly Thread[];
  readonly readers: readonly ConnectedReader[];
  readonly ai: boolean;
  readonly appearance?: AppearanceConfiguration;
}

export const EMPTY_SOURCES: PaletteSources = { works: [], tags: [], collections: [], threads: [], readers: [], ai: false };

export interface ShellState {
  /** An action's keys as this computer writes them, if it has any. */
  readonly keys: (id: ShortcutId) => string | undefined;
  /** The desktop app or the web app: each offers only what it can do. */
  readonly host: SystemHost;
  readonly sidebarExpanded: boolean;
  readonly toggleSidebar: () => void;
  readonly syncOn: boolean;
  /** Open the sheet listing every keyboard shortcut. */
  readonly showShortcuts: () => void;
}

const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

export function excerpt(text: string, length: number): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  return flat.length > length ? `${flat.slice(0, length).trimEnd()}…` : flat;
}

function go(target: string): () => void {
  return () => navigate(target);
}

/** Every work, found by title, creator or series, opening on its own page. */
export function workItems(works: readonly Work[]): PaletteItem[] {
  return works.map((work) => {
    const series = work.medium === "book" && work.series ? `${work.series}${work.seriesNumber ? ` ${work.seriesNumber}` : ""}` : "";
    const subtitle = [work.medium === "book" ? "" : workLabel(work), work.authors.join(", ") || (work.medium === "book" ? "Author unknown" : ""), series, work.archived ? "Archived" : ""]
      .filter(Boolean).join(" · ");
    const page = href.page(work);
    return {
      key: `book:${work.id}`,
      group: "Library",
      title: work.title,
      subtitle,
      keywords: [series, work.medium === "book" ? "" : workLabel(work)].filter(Boolean).join(" "),
      icon: work.medium === "book" ? "book" : "library",
      coverOf: work.id,
      run: go(page),
      secondary: { label: "Show its quotes in Writing", run: go(href.highlights(undefined, { bookId: work.id })) },
      remember: { key: `book:${work.id}`, title: work.title, subtitle, href: page },
    };
  });
}

export function organizationItems({ tags, threads, collections }: PaletteSources): PaletteItem[] {
  return [
    ...tags.map((tag): PaletteItem => ({
      key: `tag:${tag.id}`,
      group: "Tags",
      title: tag.name,
      subtitle: `${plural(tag.highlightCount, "passage")} · ${plural(tag.bookCount, "book")}`,
      icon: "tag",
      run: go(href.highlights(undefined, { tagId: tag.id })),
      secondary: { label: "Show tagged books", run: go(href.library({ tagId: tag.id })) },
      remember: { key: `tag:${tag.id}`, title: tag.name, subtitle: "Tag", href: href.highlights(undefined, { tagId: tag.id }) },
    })),
    ...threads.map((thread): PaletteItem => ({
      key: `thread:${thread.id}`,
      group: "Threads",
      title: thread.name,
      subtitle: [plural(thread.passageCount, "passage"), thread.description].filter(Boolean).join(" · "),
      icon: "threads",
      run: go(href.thread(thread.id)),
      remember: { key: `thread:${thread.id}`, title: thread.name, subtitle: "Thread", href: href.thread(thread.id) },
    })),
    ...collections.map((collection): PaletteItem => ({
      key: `collection:${collection.id}`,
      group: "Collections",
      title: collection.name,
      subtitle: [plural(collection.bookCount, "book"), collection.description].filter(Boolean).join(" · "),
      icon: "folder",
      run: go(href.library({ collectionId: collection.id })),
      remember: { key: `collection:${collection.id}`, title: collection.name, subtitle: "Collection", href: href.library({ collectionId: collection.id }) },
    })),
  ];
}

const PAGES: readonly { readonly id: string; readonly title: string; readonly href: string; readonly icon: IconName; readonly keywords: string; readonly host?: SystemHost["kind"]; readonly shortcut?: ShortcutId }[] = [
  { id: "library", title: "Library", href: href.library(), icon: "library", keywords: "books shelf home", shortcut: "go.library" },
  { id: "highlights", title: "Writing", href: href.highlights(), icon: "passages", keywords: "highlights passages quotes notes reflections", shortcut: "go.writing" },
  { id: "threads", title: "Threads", href: href.threads(), icon: "threads", keywords: "themes thematic", shortcut: "go.threads" },
  { id: "statistics", title: "Statistics", href: href.statistics(), icon: "statistics", keywords: "reading numbers charts stats", shortcut: "go.statistics" },
  { id: "import", title: "Import", href: href.import(), icon: "import", keywords: "kobo kindle koreader reader file" },
  { id: "settings", title: "Settings", href: href.settings(), icon: "settings", keywords: "preferences options", shortcut: "go.settings" },
  { id: "conflicts", title: "Review import changes", href: href.conflicts(), icon: "history", keywords: "conflicts import" },
  { id: "sync-conflicts", title: "Review synced changes", href: href.syncConflicts(), icon: "sync", keywords: "conflicts sync", host: "desktop" },
];

export function pageItems({ host, keys }: Pick<ShellState, "host" | "keys">): PaletteItem[] {
  return PAGES.filter((page) => onHost(page, host)).map((page) => {
    const shortcut = page.shortcut && keys(page.shortcut);
    return {
      key: `page:${page.id}`,
      group: "Pages",
      title: page.title,
      keywords: page.keywords,
      icon: page.icon,
      ...(shortcut ? { shortcut } : {}),
      run: go(page.href),
      remember: { key: `page:${page.id}`, title: page.title, subtitle: "Page", href: page.href },
    };
  });
}

export function settingItems(host: SystemHost): PaletteItem[] {
  return settingsFor(host).map((setting) => ({
    key: `setting:${setting.id}`,
    group: "Settings",
    title: setting.label,
    subtitle: `Settings · ${sectionLabel(setting.section)}`,
    keywords: "keywords" in setting ? setting.keywords : undefined,
    icon: "sliders",
    onlyWhenSearched: true,
    run: () => openSetting({ id: setting.id }),
  }));
}

/** The app's own actions, plus whatever the showing page offers. */
export function actionItems(sources: PaletteSources, shell: ShellState, pageCommands: readonly PageCommand[]): PaletteItem[] {
  const items: PaletteItem[] = [];
  const action = (id: string, item: Omit<PaletteItem, "key" | "group">) => items.push({ key: `cmd:${id}`, group: "Actions", ...item });
  for (const reader of sources.readers) {
    const name = IMPORT_PROVIDER_NAMES[reader.kind];
    action(`import-reader.${reader.id}`, {
      title: `Import from your ${name}`,
      subtitle: `${reader.label} is plugged in`,
      keywords: "import reader device usb highlights",
      icon: "reader",
      run: () => startImport({ kind: "reader", reader }),
      remember: false,
    });
  }
  const keys = (id: ShortcutId) => { const shortcut = shell.keys(id); return shortcut ? { shortcut } : {}; };
  action("import-file", { ...keys("import.file"), title: "Import highlights from a file", keywords: "import kobo kindle koreader clippings", icon: "import", run: () => startImport({ kind: "file" }), secondary: { label: "Open the import page", run: go(href.import()) } });
  action("add-to-library", { ...keys("add.library"), title: "Add to library", keywords: "new create book article capture", icon: "plus", run: addToLibrary });
  if (shell.host.kind === "desktop") {
    // Files saved on this computer, backups, updates and windows are the desktop app's own.
    if (window.leaflogue.windows) {
      action("new-window", { title: "New window", keywords: "window open another workspace", icon: "pop-out", run: () => void window.leaflogue.windows!.open(href.library()).catch(() => undefined) });
      action("reopen-window", { title: "Reopen closed window", keywords: "window restore undo closed last", icon: "restore", run: () => void window.leaflogue.windows!.reopen().catch(() => undefined) });
    }
    action("export", { title: "Export your library", keywords: "markdown json obsidian download", icon: "upload", run: () => openSetting({ id: "export", activate: true }), secondary: { label: "Show in Settings", run: () => openSetting({ id: "export" }) } });
    action("backup", { title: "Create a backup", keywords: "save copy library", icon: "save", run: () => openSetting({ id: "backup-create", activate: true }), secondary: { label: "Show in Settings", run: () => openSetting({ id: "backup-create" }) } });
    action("updates", { title: "Check for updates", keywords: "version upgrade release", icon: "sync", run: () => openSetting({ id: "updates-check", activate: true }), secondary: { label: "Show in Settings", run: () => openSetting({ id: "updates-check" }) } });
  } else {
    action("sign-out", { title: "Sign out", keywords: "account log out leave", icon: "sign-out", run: () => openSetting({ id: "sign-out", activate: true }), secondary: { label: "Show in Settings", run: () => openSetting({ id: "sign-out" }) } });
  }
  if (shell.syncOn) action("sync", { ...keys("sync.now"), title: "Sync now", keywords: "synchronise synchronize remote", icon: "cloud", run: () => { void window.leaflogue.sync.run().catch(() => undefined); } });
  const appearance = sources.appearance;
  if (appearance) {
    const other = shownMode(appearance) === "dark" ? "light" : "dark";
    action("toggle-mode", { title: `Switch to ${other} mode`, keywords: "appearance theme light dark night", icon: "sun", run: () => { void saveAppearance(appearance.themeId, other).catch(() => undefined); } });
    if (appearance.mode !== "system") {
      action("follow-device", { title: "Follow this device's light or dark", keywords: "appearance theme system automatic", icon: "sun", run: () => { void saveAppearance(appearance.themeId, "system").catch(() => undefined); } });
    }
    for (const theme of appearance.themes) {
      if (theme.id === appearance.themeId) continue;
      action(`theme.${theme.id}`, { title: `Use the ${theme.name} theme`, keywords: "switch theme appearance colours colors", icon: "palette", onlyWhenSearched: true, run: () => { void saveAppearance(theme.id, appearance.mode).catch(() => undefined); } });
    }
  }
  action("sidebar", {
    title: shell.sidebarExpanded ? "Hide the sidebar" : "Show the sidebar",
    keywords: "navigation rail labels",
    icon: "sidebar",
    ...keys("sidebar.toggle"),
    run: shell.toggleSidebar,
  });
  action("shortcuts", { ...keys("help.shortcuts"), title: "Show keyboard shortcuts", keywords: "keys keyboard hotkeys help", icon: "keyboard", run: shell.showShortcuts });
  const pageItems = pageCommands
    .filter((command) => !command.ai || sources.ai)
    .map((command): PaletteItem => ({
      key: `cmd:${command.id}`,
      group: "This page",
      title: command.title,
      ...(command.subtitle ? { subtitle: command.subtitle } : {}),
      ...(command.keywords ? { keywords: command.keywords } : {}),
      ...(command.shortcut ? { shortcut: command.shortcut } : {}),
      ...(command.secondary ? { secondary: command.secondary } : {}),
      icon: command.icon ?? (command.ai ? "explain" : "chevron-right"),
      run: command.run,
    }));
  return [...pageItems, ...items];
}

/** Passages and notes from the highlights search, split by where the words were found. */
export function passageItems(query: string, entries: readonly HighlightListEntry[]): { readonly passages: PaletteItem[]; readonly notes: PaletteItem[] } {
  const needle = normalize(query.trim());
  const passages: PaletteItem[] = [];
  const notes: PaletteItem[] = [];
  for (const entry of entries) {
    const target = href.page({ id: entry.bookId, medium: entry.medium ?? "book" }, { highlightId: entry.id });
    const copy = { label: entry.medium ? "Copy the quote" : "Copy the passage", run: () => { void navigator.clipboard?.writeText(entry.text).catch(() => undefined); } };
    const note = normalize(entry.text).includes(needle) ? undefined : entry.notes.find(({ markdown }) => normalize(markdown).includes(needle));
    if (note) {
      notes.push({
        key: `note:${note.id}`,
        group: "Reflections",
        title: excerpt(note.markdown, 140),
        subtitle: `On “${excerpt(entry.text, 50)}” · ${entry.bookTitle}`,
        icon: "note-paper",
        coverOf: entry.bookId,
        run: go(target),
        secondary: copy,
        remember: { key: `passage:${entry.id}`, title: excerpt(note.markdown, 70), subtitle: `Reflection · ${entry.bookTitle}`, href: target },
      });
    } else {
      passages.push({
        key: `passage:${entry.id}`,
        group: "Quotes",
        title: excerpt(entry.text, 160),
        subtitle: [entry.bookTitle, entry.authors.join(", ")].filter(Boolean).join(" · "),
        icon: "passages",
        coverOf: entry.bookId,
        quote: true,
        run: go(target),
        secondary: copy,
        remember: { key: `passage:${entry.id}`, title: excerpt(entry.text, 70), subtitle: entry.bookTitle, href: target },
      });
    }
  }
  return { passages: passages.slice(0, 5), notes: notes.slice(0, 3) };
}

/** The last row while searching: today's Enter-to-search, kept. */
export function searchAllItem(text: string): PaletteItem {
  return {
    key: `search:${text}`,
    group: "Search",
    title: `Search Writing for “${text}”`,
    icon: "search",
    run: go(href.highlights(text)),
    remember: { key: `search:${text}`, title: `“${text}”`, subtitle: "Search" },
  };
}

/** A remembered item, made runnable again: the live version if there is one. */
export function recentItem(entry: RecentEntry, live: ReadonlyMap<string, PaletteItem>): PaletteItem | undefined {
  const current = live.get(entry.key);
  if (current) return { ...current, group: "Recent" };
  if (entry.key.startsWith("search:")) {
    const words = entry.key.slice("search:".length);
    return { key: entry.key, group: "Recent", title: entry.title, subtitle: "Search", icon: "search", fill: words, run: () => undefined, remember: false };
  }
  if (entry.href) {
    return {
      key: entry.key,
      group: "Recent",
      title: entry.title,
      ...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
      icon: entry.key.startsWith("book:") ? "book" : entry.key.startsWith("passage:") ? "passages" : "open",
      ...(entry.key.startsWith("book:") ? { coverOf: entry.key.slice("book:".length) } : {}),
      run: go(entry.href),
      remember: { key: entry.key, title: entry.title, ...(entry.subtitle ? { subtitle: entry.subtitle } : {}), href: entry.href },
    };
  }
  // A page's command that this page does not offer.
  return undefined;
}
