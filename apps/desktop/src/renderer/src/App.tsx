import { DraftScope } from "./drafts";
import { announceLibraryChange } from "./library-changes";
import { announceAnnotationsChanged } from "./components/annotations-changed";
import { NativeDestinationLinks } from "./components/WindowTools";
import { ArtworkWorkspace } from "./components/ArtworkWorkspace";
import { UndoToasts } from "./components/undo";
import { ContextPanel, ContextPanelToggle, ContextWorkspaceProvider } from "./components/ContextPanel";
import { CaptureButton } from "./components/Capture";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Leaf } from "./components/icons";
import { openSetting } from "./palette/settings-index";
import { formatChord, type AssistantProposalCard, type ShortcutId, type SyncStatus, type SystemCapabilities } from "@leaflogue/contracts";
import { AppHeader, Icon, KeyHint, NavRail, RAIL_WIDTH, RailToggle, type Crumb, type IconName } from "@leaflogue/ui";
import { activateAppearance } from "./appearance";
import { describeSyncStatus, useSyncStatus, type SyncTone } from "./sync-status";
import { HostContext, hostOf } from "./host";
import { HighlightsPage } from "./components/Highlights";
import { automaticImportRecord, ConflictsPage, ImportNotifications, ImportTool, type ImportRecord } from "./components/Imports";
import { WorkRoute } from "./components/WorkRoute";
import { LibraryPage } from "./components/Library";
import { FirstRunSetup } from "./components/Setup";
import { CrumbProvider, ImportDialogProvider, Loading, Page } from "./components/shared";
import { StatisticsSkeleton, ThreadsSkeleton } from "./components/skeletons";
import { href, navigate, parseRoute, useHash, type Route } from "./router";
import { Dictionary } from "./components/Dictionary";
import { CommandPalette } from "./palette/CommandPalette";
import { CommandRegistryProvider } from "./palette/commands";
import { ShortcutProvider, useShortcutKeys, useShortcuts } from "./shortcuts/ShortcutProvider";
import { useKeyHints } from "./shortcuts/key-hints";
import { useAppShortcuts } from "./shortcuts/app-shortcuts";
import { HelpSheet } from "./shortcuts/HelpSheet";

// Pages most visits never open load on first use, so the first screen downloads less.
// They fetch in the background once the first screen is up, so opening one rarely waits.
const pageModules = {
  settings: () => import("./components/Settings"),
  statistics: () => import("./components/Statistics"),
  threads: () => import("./components/Threads"),
  syncConflicts: () => import("./components/SyncConflicts"),
};
const SettingsPage = lazy(() => pageModules.settings().then(({ SettingsPage }) => ({ default: SettingsPage })));
const StatisticsPage = lazy(() => pageModules.statistics().then(({ StatisticsPage }) => ({ default: StatisticsPage })));
const ThreadsPage = lazy(() => pageModules.threads().then(({ ThreadsPage }) => ({ default: ThreadsPage })));
const SyncConflictsPage = lazy(() => pageModules.syncConflicts().then(({ SyncConflictsPage }) => ({ default: SyncConflictsPage })));

function preloadPages(): () => void {
  const load = () => { for (const module of Object.values(pageModules)) void module().catch(() => undefined); };
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(load, { timeout: 5_000 });
    return () => window.cancelIdleCallback(handle);
  }
  const handle = window.setTimeout(load, 2_000);
  return () => window.clearTimeout(handle);
}

/** What a page shows while its code arrives: the same skeleton it shows while its data does. */
function pageFallback(route: Route): ReactNode {
  if (route.name === "statistics") return <StatisticsSkeleton />;
  if (route.name === "threads" || route.name === "thread") return <ThreadsSkeleton />;
  if (route.name === "sync-conflicts") return <Loading>Loading changes…</Loading>;
  return null;
}


const links = [
  { href: href.library(), label: "Library", icon: "library" as IconName, shortcut: "go.library" as const, matches: (route: Route) => route.name === "library" || route.name === "book" || route.name === "work" },
  { href: href.highlights(), label: "Writing", icon: "passages" as IconName, shortcut: "go.writing" as const, matches: (route: Route) => route.name === "highlights" },
  { href: href.threads(), label: "Threads", icon: "threads" as IconName, shortcut: "go.threads" as const, matches: (route: Route) => route.name === "threads" || route.name === "thread" },
  { href: href.statistics(), label: "Statistics", icon: "statistics" as IconName, shortcut: "go.statistics" as const, matches: (route: Route) => route.name === "statistics" },
] as const;

/** Where the header's breadcrumb starts for each page; a page may add its own last step. */
function baseCrumbs(route: Route): Crumb[] {
  switch (route.name) {
    case "library": return [{ label: "Library" }];
    case "book":
    case "work": return [{ label: "Library", href: href.library() }];
    case "highlights": return [{ label: "Writing" }];
    case "threads": return [{ label: "Threads" }];
    case "thread": return [{ label: "Threads", href: href.threads() }];
    case "statistics": return [{ label: "Statistics" }];
    case "settings": return [{ label: "Settings" }];
    case "import": return [{ label: "Import" }];
    case "conflicts": return [{ label: "Library", href: href.library() }, { label: "Review import changes" }];
    case "sync-conflicts": return [{ label: "Settings", href: href.settings() }, { label: "Review synced changes" }];
  }
}

const titles: Readonly<Record<Route["name"], string>> = {
  library: "Library",
  book: "Book",
  work: "Library",
  highlights: "Writing",
  threads: "Threads",
  thread: "Thread",
  statistics: "Statistics",
  settings: "Settings",
  import: "Import",
  conflicts: "Review import changes",
  "sync-conflicts": "Review synced changes",
};

const RAIL_KEY = "leaflogue.sidebar";

/** Whether the sidebar shows its labels, and how wide it is: a per-device convenience kept in this window's storage. */
function useSidebar() {
  const [state, setState] = useState<{ expanded: boolean; width: number }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RAIL_KEY) ?? "null") as { expanded?: unknown; width?: unknown } | null;
      return {
        expanded: saved?.expanded !== false,
        width: typeof saved?.width === "number" && Number.isFinite(saved.width) ? saved.width : RAIL_WIDTH.default,
      };
    } catch {
      return { expanded: true, width: RAIL_WIDTH.default };
    }
  });
  useEffect(() => {
    try { localStorage.setItem(RAIL_KEY, JSON.stringify(state)); } catch { /* storage unavailable: the choice lasts this session */ }
  }, [state]);
  const setExpanded = useCallback((expanded: boolean) => setState((current) => ({ ...current, expanded })), []);
  const toggle = useCallback(() => setState((current) => ({ ...current, expanded: !current.expanded })), []);
  const setWidth = useCallback((width: number) => setState((current) => ({ ...current, width })), []);
  return { ...state, setExpanded, toggle, setWidth };
}

export function App() {
  return <ShortcutProvider><ContextWorkspaceProvider><Application /></ContextWorkspaceProvider></ShortcutProvider>;
}

/**
 * Settings opens over a page rather than in place of one: while its address
 * is showing, the page beneath is the last one opened before it. Closing it
 * goes back there.
 */
function usePageBeneathSettings(hash: string) {
  const settings = parseRoute(hash).name === "settings";
  const [seen, setSeen] = useState(() => ({ hash, lastPage: settings ? href.library() : hash, fromPage: false }));
  // Follow the address as it changes: remember the last page, and whether Settings was opened from one.
  if (seen.hash !== hash) {
    const wasSettings = parseRoute(seen.hash).name === "settings";
    setSeen({ hash, lastPage: settings ? seen.lastPage : hash, fromPage: settings && (wasSettings ? seen.fromPage : true) });
  }
  const { lastPage, fromPage } = seen;
  const close = useCallback(() => {
    if (fromPage) window.history.back();
    else navigate(lastPage);
  }, [fromPage, lastPage]);
  return { pageHash: settings ? lastPage : hash, settings, close };
}

function Application() {
  const sidebar = useSidebar();
  const hash = useHash();
  const { pageHash, settings: settingsOpen, close: closeSettings } = usePageBeneathSettings(hash);
  const shownRoute = parseRoute(hash);
  const route = parseRoute(pageHash);
  const [capabilities, setCapabilities] = useState<SystemCapabilities>();
  const [failed, setFailed] = useState(false);
  useEffect(preloadPages, []);
  const [crumb, setCrumb] = useState<readonly Crumb[]>();
  const [importHistory, setImportHistory] = useState<readonly ImportRecord[]>([]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [syncConflicts, setSyncConflicts] = useState(0);
  const [updateVersion, setUpdateVersion] = useState<string>();
  const previousHash = useRef(pageHash);
  useEffect(() => window.leaflogue.changes?.onChanged(() => { announceLibraryChange(); announceAnnotationsChanged(); }), []);
  useEffect(() => { if (libraryVersion) { announceLibraryChange(); announceAnnotationsChanged(); } }, [libraryVersion]);

  // Import is a page; anything that offers it goes there.
  const openImport = useCallback(() => navigate(href.import()), []);
  const setupFinished = useRef(false);
  const completeSetup = useCallback((next: SystemCapabilities) => {
    setupFinished.current = true;
    setCapabilities(next);
  }, []);

  // The setup wizard has no trigger to hand focus back to, and unmounting its
  // dialog would otherwise leave focus nowhere. Start the reader at the page.
  useEffect(() => {
    if (!setupFinished.current || capabilities?.setupRequired) return;
    setupFinished.current = false;
    document.getElementById("content")?.focus();
  }, [capabilities]);

  useEffect(() => {
    if (!window.location.hash) window.history.replaceState(null, "", href.library());
    let active = true;
    window.leaflogue.system.getCapabilities().then(
      (result) => active && setCapabilities(result),
      () => active && setFailed(true),
    );
    const stop = window.leaflogue.appearance.onChanged((result) => activateAppearance(result));
    const stopUpdates = window.leaflogue.updates.onAvailable((version) => setUpdateVersion(version));
    return () => {
      active = false;
      stop();
      stopUpdates();
    };
  }, []);

  useEffect(() => {
    if (previousHash.current !== pageHash) {
      if (!((route.name === "book" || route.name === "work") && (route.highlightId || route.noteId))) window.scrollTo?.({ top: 0 });
    }
    previousHash.current = pageHash;
    document.querySelectorAll("details[open]").forEach((details) => { if (!details.closest("[data-settings-overlay]")) details.removeAttribute("open"); });
    document.title = `${crumb?.at(-1)?.label ?? titles[shownRoute.name]} | Leaflogue`;
  }, [hash, shownRoute.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const countSyncConflicts = useCallback(() => {
    window.leaflogue.sync.listConflicts().then(
      (page) => setSyncConflicts(page.total),
      () => undefined,
    );
  }, []);
  useEffect(countSyncConflicts, [countSyncConflicts, hash, libraryVersion]);

  // When a sync brings in changes, the open page reloads to show them.
  const sync = useSyncStatus();
  const seenSync = useRef<number | undefined>(undefined);
  useEffect(() => {
    const finishedAt = sync?.lastFinishedAt;
    if (finishedAt === undefined || finishedAt === seenSync.current) return;
    seenSync.current = finishedAt;
    const result = sync?.lastResult;
    if (result && result.pulled + result.bootstrapped > 0) setLibraryVersion((current) => current + 1);
    else countSyncConflicts();
  }, [sync, countSyncConflicts]);

  const recordImport = useCallback((record: ImportRecord) => {
    setImportHistory((current) => current.some(({ id }) => id === record.id) ? current : [record, ...current].slice(0, 50));
    if (record.receipt) setLibraryVersion((current) => current + 1);
  }, []);
  // Approved readers import by themselves; each result is listed like any other import,
  // including those from before this window opened.
  useEffect(() => {
    const { onAutomaticImport, recentAutomaticImports } = window.leaflogue.imports;
    const stop = onAutomaticImport?.((event) => recordImport(automaticImportRecord(event)));
    let active = true;
    recentAutomaticImports?.().then((events) => { if (active) for (const event of events) recordImport(automaticImportRecord(event)); }, () => undefined);
    return () => { active = false; stop?.(); };
  }, [recordImport]);
  const notifications = importHistory.filter((record) => !dismissed.has(record.id));
  // Changes outside agents suggested: looked for when the window comes back and when the bell opens.
  const [agentSuggestions, setAgentSuggestions] = useState<readonly AssistantProposalCard[]>([]);
  const refreshAgentSuggestions = useCallback(() => {
    const list = window.leaflogue.system.listAgentSuggestions;
    if (!list) return;
    void list().then(setAgentSuggestions, () => undefined);
  }, []);
  useEffect(() => {
    refreshAgentSuggestions();
    window.addEventListener("focus", refreshAgentSuggestions);
    return () => window.removeEventListener("focus", refreshAgentSuggestions);
  }, [refreshAgentSuggestions]);
  // A card leaves the bell only once its suggestion is cleared, so it never comes back to be done twice.
  const settleAgentSuggestion = useCallback(async (id: string) => {
    await window.leaflogue.system.resolveAgentSuggestion?.(id);
    setAgentSuggestions((current) => current.filter((card) => card.id !== id));
  }, []);
  // Import keeps its state while the library changes under it.
  // Threads keep their list while a different thread is opened beside it.
  const pageKey = route.name === "import"
    ? route.name
    : route.name === "threads" || route.name === "thread"
    ? `threads:`
    : route.name === "highlights"
    ? `highlights:${route.search ?? ""}:${route.tagId ?? ""}:${route.bookId ?? ""}:`
    : route.name === "library"
    ? `library:${route.collectionId ?? ""}:${route.tagId ?? ""}:`
    : `${route.name}:${"bookId" in route ? route.bookId : "workId" in route ? route.workId : ""}:`;

  useEffect(() => { document.title = `${crumb?.at(-1)?.label ?? titles[shownRoute.name]} | Leaflogue`; }, [crumb, shownRoute.name]);

  const crumbs = [...baseCrumbs(route), ...(crumb ?? [])];
  const { expanded: sidebarExpanded, toggle: toggleSidebar } = sidebar;
  const syncOn = sync !== undefined && sync.state !== "off";


  const [helpOpen, setHelpOpen] = useState(false);
  const toggleHelp = useCallback(() => setHelpOpen((current) => !current), []);
  const showHelp = useCallback(() => setHelpOpen(true), []);
  useAppShortcuts({ toggleSidebar, syncOn, toggleHelp });
  useKeyHints();
  const sidebarKeys = useShortcutKeys("sidebar.toggle");
  const { bindings, mac: macKeys } = useShortcuts();
  const keysFor = (id: ShortcutId): { shortcut?: string } => {
    const chord = bindings[id];
    return chord ? { shortcut: formatChord(chord, macKeys) } : {};
  };

  const host = hostOf(capabilities?.host);
  const paletteShell = useMemo(() => ({ host, sidebarExpanded, toggleSidebar, syncOn, showShortcuts: showHelp }), [host, sidebarExpanded, toggleSidebar, syncOn, showHelp]);
  const mac = document.documentElement.dataset.platform === "darwin";
  // Hidden, the sidebar's toggle moves to the header at the top of whatever is showing.
  const showSidebar = sidebar.expanded ? undefined : <RailToggle expanded={false} onExpandedChange={sidebar.setExpanded} {...(sidebarKeys ? { shortcut: sidebarKeys.label, ariaShortcut: sidebarKeys.aria } : {})} />;

  return (
    <DraftScope.Provider value={window.leaflogue.dataScope?.key ?? capabilities?.storagePaths.libraryFile ?? "__pending__"}>
    <HostContext.Provider value={host}>
    <ImportDialogProvider value={openImport}>
    <CrumbProvider value={setCrumb}>
    <CommandRegistryProvider>
      <a href="#content" className="ll-skip" onClick={(event) => { event.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
      <Dictionary />
      <UndoToasts />
      <NativeDestinationLinks />
      <div className="ui-frame">
        {/* The artwork spans the whole window, so the sidebar frosts over it as the header does. */}
        <ArtworkWorkspace>
        <NavRail
          label="Main navigation"
          brand={{ label: "Leaflogue", href: href.library(), icon: <Leaf size={18} strokeWidth={1.8} aria-hidden="true" /> }}
          {...(mac ? { inset: "traffic-lights" as const } : {})}
          expanded={sidebar.expanded}
          width={sidebar.width}
          onExpandedChange={sidebar.setExpanded}
          onWidthChange={sidebar.setWidth}
          {...(sidebarKeys ? { toggleShortcut: sidebarKeys.label, toggleAriaShortcut: sidebarKeys.aria } : {})}
          items={[
            ...links.map(({ href: target, label, icon, shortcut, matches }) => ({ href: target, label, icon: <Icon name={icon} />, current: !settingsOpen && matches(route), ...keysFor(shortcut) })),
            { href: href.import(), label: "Import", icon: <Icon name="import" />, current: !settingsOpen && (route.name === "import" || route.name === "conflicts"), placement: "gap" as const, hideOnPhone: true },
            { href: href.settings(), label: "Settings", icon: <Icon name="settings" />, current: settingsOpen || route.name === "sync-conflicts", placement: "end" as const, ...keysFor("go.settings") },
          ]}
        />
          {/* The page column: its header and the page. Expanding the context panel hides the whole column. */}
          <div className="ll-center">
          <AppHeader crumbs={crumbs} titleBar={mac} start={showSidebar}>
            <CommandPalette shell={paletteShell} />
            <CaptureButton />
            <LocalState capabilities={capabilities} failed={failed} sync={sync} />
            <ImportNotifications
              history={notifications}
              syncConflicts={syncConflicts}
              updateVersion={updateVersion}
              agentSuggestions={agentSuggestions}
              onAgentSuggestionSettled={settleAgentSuggestion}
              onOpen={refreshAgentSuggestions}
              onOpenImport={openImport}
              onDismiss={(id) => setDismissed((current) => new Set([...current, ...(id ? [id] : notifications.map((record) => record.id))]))}
            />
            <ContextPanelToggle />
          </AppHeader>
          <div id="content" tabIndex={-1} className="ui-main">
            <Page key={pageKey}>
              <Suspense fallback={pageFallback(route)}>
              {route.name === "library" && <LibraryPage {...(route.collectionId ? { initialCollectionId: route.collectionId } : {})} {...(route.tagId ? { initialTagId: route.tagId } : {})} />}
              {/* Keyed by book as well as by page, so a late reply for the previous book can never land on this one. */}
              {route.name === "book" && <WorkRoute key={route.bookId} id={route.bookId} expected="book" focusHighlightId={route.highlightId} focusNoteId={route.noteId} mergeWith={route.mergeWith} />}
              {route.name === "work" && <WorkRoute key={route.workId} id={route.workId} expected="work" focusHighlightId={route.highlightId} focusNoteId={route.noteId} />}
              {route.name === "highlights" && <HighlightsPage {...(route.search ? { initialSearch: route.search } : {})} {...(route.tagId ? { initialTagId: route.tagId } : {})} {...(route.bookId ? { initialBookId: route.bookId } : {})} />}
              {(route.name === "threads" || route.name === "thread") && <ThreadsPage {...(route.name === "thread" ? { selectedId: route.threadId } : {})} />}
              {route.name === "statistics" && <StatisticsPage />}
              {route.name === "import" && <ImportTool history={importHistory} onImported={recordImport} />}
              {route.name === "conflicts" && <ConflictsPage />}
              {route.name === "sync-conflicts" && <SyncConflictsPage onChanged={countSyncConflicts} />}
              </Suspense>
            </Page>
          </div>
          </div>
          <ContextPanel sidebarToggle={showSidebar} />
        </ArtworkWorkspace>
      </div>
      {settingsOpen && <Suspense fallback={null}><SettingsPage
        capabilities={capabilities}
        onLibraryReplaced={() => setLibraryVersion((current) => current + 1)}
        onConfigLocationChanged={() => void window.leaflogue.system.getCapabilities().then(setCapabilities)}
        onClose={closeSettings}
      /></Suspense>}
      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      {capabilities?.setupRequired && (
        <FirstRunSetup capabilities={capabilities} onComplete={completeSetup} />
      )}
    </CommandRegistryProvider>
    </CrumbProvider>
    </ImportDialogProvider>
    </HostContext.Provider>
    </DraftScope.Provider>
  );
}

/** The sync icon for each state, and its colour when it needs to stand out. */
const syncLooks: Record<SyncTone, { readonly icon: IconName; readonly tone?: "busy" | "bad" }> = {
  ready: { icon: "cloud" },
  syncing: { icon: "sync" },
  synced: { icon: "cloud-check" },
  attention: { icon: "alert-triangle", tone: "busy" },
  failed: { icon: "cloud-off", tone: "bad" },
};

/**
 * Where the library lives, as one icon: on this computer, and once sync is
 * set up, how it stands with the others. Its tooltip tells the whole story;
 * pressing it syncs now, or before sync is set up, opens its settings.
 */
function LocalState({ capabilities, failed, sync }: {
  readonly capabilities?: SystemCapabilities;
  readonly failed: boolean;
  readonly sync?: SyncStatus;
}) {
  const syncKeys = useShortcutKeys("sync.now");
  const available = capabilities?.persistenceAvailable === true;
  let look: { readonly icon: IconName; readonly tone?: "busy" | "bad" };
  let label: string;
  let detail: string | undefined;
  let action: (() => void) | undefined;
  let busy = false;
  if (capabilities?.host?.kind === "web") {
    look = { icon: "cloud-check" };
    label = "Saved online";
    detail = capabilities.host.account ? `Signed in as ${capabilities.host.account}` : undefined;
  } else if (!available || !sync || sync.state === "off") {
    look = failed && !available ? { icon: "alert", tone: "bad" } : { icon: "computer" };
    label = available ? "Saved locally" : failed ? "Storage unavailable" : "Opening library…";
    detail = available ? "Sync is off. Open Settings to sync this library with your other devices." : undefined;
    if (available) action = () => openSetting({ id: "sync-provider" });
  } else {
    const described = describeSyncStatus(sync);
    look = syncLooks[described.tone];
    label = described.label;
    detail = `${described.detail} Click to sync now.`;
    busy = described.tone === "syncing";
    action = () => { void window.leaflogue.sync.run().catch(() => undefined); };
  }
  const tooltip = `${label}${detail ? `. ${detail}` : ""}${action && syncKeys && sync?.state !== "off" && available ? ` (${syncKeys.label})` : ""}`;
  return (
    <>
      <button
        type="button"
        className="ll-icon-button ll-sync-button"
        data-tone={look.tone}
        aria-label={label}
        aria-description={detail}
        aria-busy={busy}
        title={tooltip}
        disabled={!action}
        onClick={action}
      >
        <Icon name={look.icon} size={17} />
        {sync && sync.state !== "off" && <KeyHint keys={syncKeys?.label} />}
      </button>
      <span className="sr-only" role="status">{label}</span>
    </>
  );
}
