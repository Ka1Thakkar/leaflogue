import { AssistantChat } from "./AssistantChat";
import { saveAiChoice } from "./AiChoicePicker";
import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { DictionaryPanel, type DictionaryTarget } from "./DictionaryPanel";
import { Icon, KeyHint, SlideMarker, type IconName } from "@leaflogue/ui";
import { aiAvailable } from "../palette/actions";
import { href, navigate, parseRoute, useHash } from "../router";
import { useAppStateContribution } from "../app-state";
import { usableAiConnection, type AiChoice, type AiConfigurationSummary, type BookId, type HighlightId, type HighlightListEntry, type Work, type WorkSourceView } from "@leaflogue/contracts";
import { BookOpen } from "./icons";
import { Cover, Loading } from "./shared";
import { WorkSourcePanel, type SourceTarget } from "./WorkSourcePanel";
import { getWorkAdapter } from "@leaflogue/domain";
import { ExplainPassage, PassageContext } from "./PassageActions";
import { LAYER, useShortcut, useShortcutKeys } from "../shortcuts/ShortcutProvider";
import styles from "./context-panel.module.css";
import { announceAnnotationsChanged } from "./annotations-changed";
import { ReaderJump } from "./reader-jump";
import { useDesktop } from "../host";

/** `source` is the open work's own view (Lyrics, Tracks, Transcript, Episodes or References); `reader` is a book's. */
type Tab = "source" | "reader" | "assistant" | "dictionary";
interface TabItem { readonly id: Tab; readonly label: string; readonly icon: IconName }
// Only hosts with a reader (the desktop app) ever open it, so it loads on first use.
const Reader = lazy(() => import("./Reader").then(({ Reader }) => ({ default: Reader })));

const READER_TAB: TabItem ={ id: "reader", label: "Reader", icon: "reader" };
const ASSISTANT_TAB: TabItem = { id: "assistant", label: "Assistant", icon: "explain" };
const DICTIONARY_TAB: TabItem = { id: "dictionary", label: "Dictionary", icon: "book" };
/** Each source view's tab icon; the adapter names the tab. */
const SOURCE_ICONS: Readonly<Record<WorkSourceView, IconName>> = {
  reader: "reader", lyrics: "passages", transcript: "note-paper", tracks: "disk", episodes: "rows", references: "open",
};

/**
 * The panel's tabs, in order. A film, show, album, song or game page leads
 * with its own source and offers no Reader: only books are read here. A book
 * left open stays open (the reader keeps its place) for when a book or
 * library page shows the Reader again. The Reader needs a host that can open
 * books, and the dictionary one that can look words up.
 */
/** Only a work's own page offers its Reader or source; other pages offer the Assistant and Dictionary alone. */
export function panelTabs(sourceWork: Work | undefined, workPage: boolean): readonly TabItem[] {
  const source = sourceWork && getWorkAdapter(sourceWork.medium).source;
  const lead = !workPage ? []
    : source && source.view !== "reader"
    ? [{ id: "source" as const, label: source.label, icon: SOURCE_ICONS[source.view] }]
    : window.leaflogue.reader ? [READER_TAB] : [];
  return [...lead, ASSISTANT_TAB, ...(window.leaflogue.system.lookupWord ? [DICTIONARY_TAB] : [])];
}
interface PassageSelection {
  highlight: HighlightListEntry;
  reload: () => Promise<void>;
  readOnly: boolean;
}
interface Workspace {
  open: boolean;
  tab: Tab;
  dictionaryTarget?: DictionaryTarget;
  showDictionary: (word?: string) => void;
  book?: { id: BookId; title: string };
  passage?: PassageSelection;
  readerTarget?: { highlightId: HighlightId; requestId: number };
  /** Where a followed reader link asked the book to open. */
  linkedLocation?: { bookId: BookId; location: ReaderLocation };
  /** A film, song or episode quote to find in its lyrics or transcript. */
  sourceTarget?: SourceTarget;
  showPassage: (highlight: HighlightListEntry) => void;
  expanded: boolean;
  /** This window is a reader pop-out: the panel is all it shows. */
  readerWindow: boolean;
  setExpanded: (value: boolean) => void;
  showReader: (id: BookId, title: string) => void;
  /** Open a book in the side reader at one of its highlights. */
  showReaderAt: (id: BookId, title: string, highlightId: HighlightId) => void;
  showAssistant: (selection: PassageSelection) => void;
  selectTab: (tab: Tab) => void;
  /** Open the panel on this tab. */
  show: (tab: Tab) => void;
  toggle: () => void;
  close: () => void;
  newChat: () => void;
  chatId: number;
}
type ReaderLocation = { sha256: string; chapter: number; paragraph: number; offset: number };
type WorkspaceActions = Pick<Workspace, "showDictionary" | "newChat" | "showPassage" | "showReader" | "showReaderAt" | "showAssistant" | "selectTab" | "show" | "toggle" | "close" | "setExpanded">;
const ContextWorkspace = createContext<Workspace | undefined>(undefined);
// The actions alone, stable for the app's life: cards and pages that only open the panel
// don't re-render each time it opens, closes or changes tab.
const ContextActions = createContext<WorkspaceActions | undefined>(undefined);
export function useContextWorkspace() { return useContext(ContextWorkspace); }
export function useContextActions() { return useContext(ContextActions); }

export function ContextWorkspaceProvider({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("reader");
  const [dictionaryTarget, setDictionaryTarget] = useState<DictionaryTarget>();
  const dictionaryRequest = useRef(0);
  const [book, setBook] = useState<Workspace["book"]>();
  // The book open in the side reader is part of what the reader is looking at.
  useAppStateContribution(book ? { reader: { workId: book.id, title: book.title } } : undefined);
  const [chatId, setChatId] = useState(0);
  const [passage, setPassage] = useState<PassageSelection>();
  const [readerTarget, setReaderTarget] = useState<Workspace["readerTarget"]>();
  const [sourceTarget, setSourceTarget] = useState<SourceTarget>();
  const readerRequest = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const route = parseRoute(useHash());
  const routeBookId = route.name === "book" ? route.bookId : undefined;
  // A reader pop-out window is the panel alone: always open, always full size; closing it closes the window.
  const readerWindow = route.name === "book" && route.readerWindow === true;
  // A link to a book's reader (`?reader=1`, perhaps at a location) opens the panel once, when it is followed.
  // Only navigation changes it: the reader never writes its own position into the address.
  const readerLink = route.name === "book" && route.reader
    ? [route.location?.sha256 ?? "", route.location?.chapter ?? "", route.location?.paragraph ?? "", route.location?.offset ?? ""].join(":")
    : undefined;
  const [linkedLocation, setLinkedLocation] = useState<{ bookId: BookId; location: ReaderLocation }>();
  useEffect(() => {
    if (!routeBookId) return;
    let active = true;
    void window.leaflogue.library.getBookContents(routeBookId).then((contents) => {
      if (!active || !contents) return;
      setBook({ id: contents.book.id, title: contents.book.title });
      if (readerLink === undefined) return;
      const [sha256 = "", ...numbers] = readerLink.split(":");
      const [chapter, paragraph, offset] = numbers.map(Number);
      setLinkedLocation(sha256 ? { bookId: routeBookId, location: { sha256, chapter: chapter!, paragraph: paragraph!, offset: offset! } } : undefined);
      setTab("reader"); setOpen(true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [routeBookId, readerLink]);
  const pageWorkId = routeBookId ?? (route.name === "work" ? route.workId : undefined);
  const latest = useRef({ open, route: route.name, pageWorkId, readerWindow });
  useEffect(() => { latest.current = { open, route: route.name, pageWorkId, readerWindow }; });
  // The Reader and a work's source live on that work's page, so opening one
  // from anywhere else (Writing, a reflection's link) goes to the page first.
  const toPageOf = (id: BookId, medium: boolean, highlightId?: HighlightId) => {
    if (latest.current.pageWorkId !== id) navigate(medium ? href.work(id) : href.book(id, highlightId));
  };
  const actions = useMemo<WorkspaceActions>(() => ({
    setExpanded,
    showDictionary: (word = "") => { setDictionaryTarget({ word, requestId: ++dictionaryRequest.current }); setTab("dictionary"); setOpen(true); },
    newChat: () => { setPassage(undefined); setChatId(value => value + 1); setTab("assistant"); },
    // A book's passage opens in the reader; any other work's quote, at its line in the work's own source.
    showPassage: (highlight) => {
      toPageOf(highlight.bookId, Boolean(highlight.medium), highlight.id);
      if (highlight.medium) {
        setSourceTarget({ workId: highlight.bookId, highlightId: highlight.id, text: highlight.text, location: highlight.location, requestId: ++readerRequest.current });
        setTab("source");
      } else {
        setBook({ id: highlight.bookId, title: highlight.bookTitle });
        setReaderTarget({ highlightId: highlight.id, requestId: ++readerRequest.current });
        setTab("reader");
      }
      setOpen(true);
    },
    showReader: (id, title) => { toPageOf(id, false); setReaderTarget(undefined); setBook({ id, title }); setTab("reader"); setOpen(true); },
    showReaderAt: (id, title, highlightId) => { toPageOf(id, false, highlightId); setBook({ id, title }); setReaderTarget({ highlightId, requestId: ++readerRequest.current }); setTab("reader"); setOpen(true); },
    showAssistant: (next) => { setPassage(next); setTab("assistant"); setOpen(true); },
    selectTab: setTab,
    show: (next) => { setTab(next); setOpen(true); },
    // A film, show, album, song or game page opens the panel on that work's own source.
    toggle: () => { if (latest.current.readerWindow) { window.close(); return; } if (!latest.current.open && latest.current.route === "work") setTab("source"); setOpen((value) => !value); setExpanded(false); },
    close: () => { if (latest.current.readerWindow) { window.close(); return; } setOpen(false); setExpanded(false); },
  }), []);
  const workspace = useMemo<Workspace>(() => ({
    open: open || readerWindow, tab, book, passage, readerTarget, linkedLocation, sourceTarget, expanded: expanded || readerWindow, readerWindow, chatId, dictionaryTarget, ...actions,
  }), [open, tab, book, passage, readerTarget, linkedLocation, sourceTarget, expanded, readerWindow, chatId, dictionaryTarget, actions]);
  return <ContextActions.Provider value={actions}><ReaderJump.Provider value={actions.showReaderAt}><ContextWorkspace.Provider value={workspace}>{children}</ContextWorkspace.Provider></ReaderJump.Provider></ContextActions.Provider>;
}

export function ContextPanelToggle() {
  const context = useContextWorkspace();
  const keys = useShortcutKeys("panel.toggle");
  const label = context?.open ? "Close context panel" : "Open context panel";
  return <button className="ll-icon-button" aria-label={label} aria-expanded={context?.open ?? false} title={keys ? `${label} (${keys.label})` : label} aria-keyshortcuts={keys?.aria} aria-controls="reading-context" onClick={() => context?.toggle()}>
    <Icon name="sidebar-right" size={17} aria-hidden="true" />
    <KeyHint keys={keys?.label} />
  </button>;
}

/** The panel's width until the reader drags it; the same whether or not storage is available. */
const DEFAULT_WIDTH = 360;

function initialWidth() {
  try {
    const saved = Number(localStorage.getItem("leaflogue.context-width.v2"));
    return Number.isFinite(saved) && saved >= 300 && saved <= 640 ? saved : DEFAULT_WIDTH;
  } catch { return DEFAULT_WIDTH; }
}

/** The open work, for its cover and art; undefined until read or when it cannot be. */
function useOpenWork(id: BookId | undefined): Work | undefined {
  const [work, setWork] = useState<Work>();
  useEffect(() => {
    let active = true;
    setWork(undefined);
    if (!id) return;
    void Promise.resolve().then(() => window.leaflogue.works.get(id)).then((next) => { if (active) setWork(next); }, () => undefined);
    return () => { active = false; };
  }, [id]);
  return work;
}

/** `sidebarToggle`: shown first in the header while the panel is expanded, since the page header that otherwise carries it is hidden. */
export function ContextPanel({ sidebarToggle }: { readonly sidebarToggle?: ReactNode } = {}) {
  const context = useContextWorkspace();
  const [width, setWidth] = useState(initialWidth);
  const [ai, setAi] = useState<AiConfigurationSummary>();
  const work = useOpenWork(context?.book?.id);
  const route = parseRoute(useHash());
  const onOtherMedium = route.name === "work";
  const routeWorkId = route.name === "work" ? route.workId : undefined;
  const routeWork = useOpenWork(routeWorkId);
  // The page's own work, once read: the source tab follows the page.
  const sourceWork = routeWork && routeWork.id === routeWorkId && getWorkAdapter(routeWork.medium).source.view !== "reader" ? routeWork : undefined;
  const workPage = route.name === "book" || route.name === "work";
  const tabs = panelTabs(sourceWork, workPage);
  useEffect(() => {
    if (!context?.open) return;
    let active = true;
    const refresh = () => { void window.leaflogue.ai.describe().then((value) => { if (active) setAi(value); }).catch(() => { if (active) setAi(undefined); }); };
    refresh();
    window.addEventListener("leaflogue:ai-saved", refresh);
    return () => { active = false; window.removeEventListener("leaflogue:ai-saved", refresh); };
  }, [context?.open]);
  // The conversation answers with the library's AI choice; switching it here changes it everywhere.
  const current = ai && usableAiConnection(ai);
  // Stable while the choice is: Explain re-reads its disclosure only when the connection or model really changes.
  const connectionId = current?.id;
  const model = current?.selectedModel;
  const effort = current?.selectedEffort;
  const choice = useMemo<AiChoice | undefined>(() => connectionId && model !== undefined ? { connectionId, model, ...(effort ? { effort } : {}) } : undefined, [connectionId, model, effort]);
  const setChoice = (next: AiChoice) => {
    const connection = ai?.connections.find(({ id }) => id === next.connectionId);
    if (!ai || !connection) return;
    void saveAiChoice(connection, next.model, ai.enabled, next.effort).then(() => window.dispatchEvent(new Event("leaflogue:ai-saved")), () => undefined);
  };
  const panel = useRef<HTMLElement>(null);
  // General chat runs only in the desktop app; elsewhere New chat just leaves an explanation.
  const desktop = useDesktop();
  useEffect(() => {
    try { localStorage.setItem("leaflogue.context-width.v2", String(width)); } catch { /* session-only preference */ }
  }, [width]);
  useEffect(() => {
    if (context?.open) panel.current?.querySelector<HTMLElement>(`[role="tab"][aria-selected="true"]`)?.focus();
  }, [context?.open, context?.tab]);
  usePanelShortcuts(context, tabs, panel);
  if (!context) return null;
  // Remain mounted when collapsed so tab changes and reopening preserve work.
  const { open, book, passage, readerTarget, linkedLocation, sourceTarget, expanded, readerWindow } = context;
  // A remembered tab that this page doesn't offer shows the nearest one that it does.
  const sourcePending = Boolean(routeWorkId) && routeWork?.id !== routeWorkId;
  const tab: Tab = (!workPage && (context.tab === "reader" || context.tab === "source")) || (context.tab === "reader" && !window.leaflogue.reader) ? "assistant"
    : context.tab === "source" && !sourceWork && !sourcePending ? "reader"
    : context.tab === "reader" && sourceWork ? "source" : context.tab;
  const titled = tab === "source" ? sourceWork : work;
  const resize = (value: number) => setWidth(Math.min(640, Math.max(300, value)));
  return <aside ref={panel} id="reading-context" aria-label="Reading context" data-reading-context data-expanded={expanded} data-reader-window={readerWindow || undefined} hidden={!open} className={styles.panel} style={{ "--context-width": `${width}px` } as CSSProperties}>
    <div role="separator" aria-label="Resize context panel" aria-orientation="vertical" aria-valuemin={300} aria-valuemax={640} aria-valuenow={width} tabIndex={expanded ? -1 : 0} className={styles.resize}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
          event.preventDefault(); resize(event.key === "Home" ? 300 : event.key === "End" ? 640 : width + (event.key === "ArrowLeft" ? 24 : -24));
        }
      }}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.currentTarget.parentElement!.getBoundingClientRect().right - event.clientX); }}
      onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
    />
    <header className={styles.header}>
      {expanded && !readerWindow && sidebarToggle}
      <div role="tablist" aria-label="Context views" className={styles.tabs} onKeyDown={(event) => {
        const at = tabs.findIndex((item) => item.id === tab);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : event.key === "ArrowRight" ? (at + 1) % tabs.length : event.key === "ArrowLeft" ? (at - 1 + tabs.length) % tabs.length : undefined;
        if (next === undefined) return;
        event.preventDefault();
        context.selectTab(tabs[next]!.id);
      }}>
        <SlideMarker />
        {tabs.map((item) => (
          <button key={item.id} role="tab" id={`context-${item.id}-tab`} aria-label={item.label} title={item.label} aria-controls={`context-${item.id}`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1}
            onClick={(event) => {
              context.selectTab(item.id);
              // A click on Reader hands the keys to the book, so page turns work at once.
              if (item.id === "reader" && event.detail > 0) requestAnimationFrame(() => panel.current?.querySelector<HTMLIFrameElement>("iframe")?.contentWindow?.focus());
            }}>
            <Icon name={item.icon} size={15} aria-hidden="true" /><span className={styles.tabLabel}>{item.label}</span>
          </button>
        ))}
      </div>
      {/* The work title appears when the panel expands over the work page. */}
      {titled && <span className={styles.contextTitle} data-context-title {...(expanded ? {} : { "aria-hidden": true })}>
        <Cover book={titled} />
        <b>{titled.title}</b>
      </span>}
      {tab === "assistant" && (desktop || passage) && <button type="button" className="ll-icon-button" aria-label="New chat" title="New chat" onClick={context.newChat}><Icon name="edit" size={16} aria-hidden="true" /></button>}
      {/* Desktop only: the reader moves to a window of its own, opening where you left off. */}
      {tab === "reader" && book && window.leaflogue.windows && !readerWindow && <button type="button" className="ll-icon-button" aria-label="Open reader in new window" title="Open reader in new window" onClick={() => { void window.leaflogue.windows!.open(href.reader(book.id, undefined, { window: true })).then(() => context.close()).catch(() => undefined); }}><Icon name="pop-out" size={16} aria-hidden="true" /></button>}
      {!readerWindow && <button className="ll-icon-button" aria-label={expanded ? "Restore split view" : "Expand context panel"} title={expanded ? "Restore split view" : "Expand context panel"} onClick={() => context.setExpanded(!expanded)}><Icon name={expanded ? "collapse" : "expand"} size={17} aria-hidden="true" /></button>}
      {/* Expanded, the page and its header are hidden, so the panel carries its own close. A pop-out closes with its window. */}
      {expanded && !readerWindow && <ContextPanelToggle />}
    </header>
    {sourceWork && <section role="tabpanel" id="context-source" aria-labelledby="context-source-tab" data-context-view="source" hidden={tab !== "source"} className={styles.body}>
      <WorkSourcePanel key={sourceWork.id} work={sourceWork} target={sourceTarget} active={open && tab === "source"} />
    </section>}
    <section role="tabpanel" id="context-reader" aria-labelledby="context-reader-tab" data-context-view="reader" hidden={tab !== "reader"} className={styles.body}>
      {book ? <Suspense fallback={<Loading>Opening the book…</Loading>}><Reader key={book.id} bookId={book.id} embedded onExplain={aiAvailable(ai) ? (highlight, readOnly) => {
        context.showAssistant({ highlight: { ...highlight, bookTitle: book.title, authors: [], imported: false, tagIds: [] }, readOnly, reload: async () => { announceAnnotationsChanged(); } });
      } : undefined} target={readerTarget} location={linkedLocation?.bookId === book.id ? linkedLocation.location : undefined} active={open && tab === "reader"} onOpenInBook={(id) => { if (readerWindow) { void window.leaflogue.windows?.open(href.book(book.id, id)); return; } context.setExpanded(false); if (window.innerWidth <= 900) context.close(); navigate(href.book(book.id, id)); }} /></Suspense> : <div className={styles.empty}><BookOpen size={28} aria-hidden="true" />{onOtherMedium
        ? <><h2>Books open here</h2><p>Films, shows, music and games have no reader. Open a book&apos;s page and choose Read to keep its EPUB beside you, even here.</p></>
        : <><h2>Keep your book beside you</h2><p>Open a book in your library and choose Read to bring its EPUB here.</p></>}</div>}
    </section>
    <section role="tabpanel" id="context-assistant" aria-labelledby="context-assistant-tab" data-context-view="assistant" hidden={tab !== "assistant"} className={styles.body}>
      {passage ? <PassageContext.Provider value={{ tags: [], reload: passage.reload, readOnly: passage.readOnly, aiEnabled: true }}>
        <ExplainPassage key={passage.highlight.id} highlight={passage.highlight} connections={ai?.connections ?? []} choice={choice} onChoiceChange={setChoice} />
      </PassageContext.Provider> : <AssistantChat key={context.chatId} summary={ai} choice={choice} onChoice={setChoice} />}
    </section>
    <section role="tabpanel" id="context-dictionary" aria-labelledby="context-dictionary-tab" data-context-view="dictionary" hidden={tab !== "dictionary"} className={styles.body}>
      <DictionaryPanel target={context.dictionaryTarget} active={open && tab === "dictionary"} />
    </section>
  </aside>;
}

/**
 * The panel's own shortcuts: open or close it, go straight to a tab, fill the
 * workspace, and close it when ⌘W finds no dialog above it.
 */
function usePanelShortcuts(context: Workspace | undefined, tabs: readonly TabItem[], panel: RefObject<HTMLElement | null>) {
  const has = (tab: Tab) => tabs.some(({ id }) => id === tab);
  const open = context?.open ?? false;
  useShortcut("panel.toggle", context && (() => context.toggle()));
  useShortcut("panel.first", context && (() => context.show(tabs[0]!.id)));
  useShortcut("panel.assistant", context && has("assistant") ? () => context.show("assistant") : undefined);
  useShortcut("panel.dictionary", context && has("dictionary") ? () => context.show("dictionary") : undefined);
  useShortcut("panel.expand", context && (() => {
    if (!open) { context.show(context.tab); context.setExpanded(true); return; }
    context.setExpanded(!context.expanded);
  }));
  useShortcut("close", context && open ? () => {
    // Focus inside the panel would be left nowhere once it hides.
    const hadFocus = panel.current?.contains(document.activeElement) ?? false;
    context.close();
    if (hadFocus) document.getElementById("content")?.focus();
  } : undefined, LAYER.panel);
}
