import { AssistantChat } from "./AssistantChat";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DictionaryPanel, type DictionaryTarget } from "./DictionaryPanel";
import { Icon, Select, SelectItem } from "@leaflogue/ui";
import { aiAvailable } from "../palette/actions";
import { href, navigate, parseRoute, useHash } from "../router";
import type { AiChoice, AiConfigurationSummary, BookId, HighlightId, HighlightListEntry, Work } from "@leaflogue/contracts";
import { BookOpen, X } from "./icons";
import { Cover } from "./shared";
import { Reader } from "./Reader";
import { ExplainPassage, PassageContext } from "./PassageActions";
import styles from "./context-panel.module.css";

type Tab = "reader" | "assistant" | "dictionary";
const TOOLS = [{ id: "reader", label: "Reader", description: "Keep your book beside you", icon: "library" }, { id: "assistant", label: "Assistant", description: "Talk about books, films, music and games", icon: "explain" }, { id: "dictionary", label: "Dictionary", description: "Look up a word, entirely offline", icon: "library" }] as const;
interface PassageSelection {
  highlight: HighlightListEntry;
  reload: () => Promise<void>;
  readOnly: boolean;
}
interface Workspace {
  open: boolean;
  tab: Tab | undefined;
  dictionaryTarget?: DictionaryTarget;
  showDictionary: (word?: string) => void;
  book?: { id: BookId; title: string };
  passage?: PassageSelection;
  readerTarget?: { highlightId: HighlightId; requestId: number };
  showPassage: (highlight: HighlightListEntry) => void;
  expanded: boolean;
  setExpanded: (value: boolean) => void;
  showReader: (id: BookId, title: string) => void;
  showAssistant: (selection: PassageSelection) => void;
  selectTab: (tab: Tab | undefined) => void;
  toggle: () => void;
  close: () => void;
  newChat: () => void;
  chatId: number;
}
const ContextWorkspace = createContext<Workspace | undefined>(undefined);
export function useContextWorkspace() { return useContext(ContextWorkspace); }

export function ContextWorkspaceProvider({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>();
  const [dictionaryTarget, setDictionaryTarget] = useState<DictionaryTarget>();
  const dictionaryRequest = useRef(0);
  const [book, setBook] = useState<Workspace["book"]>();
  const [chatId, setChatId] = useState(0);
  const [passage, setPassage] = useState<PassageSelection>();
  const [readerTarget, setReaderTarget] = useState<Workspace["readerTarget"]>();
  const readerRequest = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const route = parseRoute(useHash());
  const routeBookId = route.name === "book" ? route.bookId : undefined;
  useEffect(() => {
    if (!routeBookId) return;
    let active = true;
    void window.leaflogue.library.getBookContents(routeBookId).then((contents) => {
      if (active && contents) setBook({ id: contents.book.id, title: contents.book.title });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [routeBookId]);
  return <ContextWorkspace.Provider value={{
    open, tab, book, passage, readerTarget, expanded, setExpanded, chatId, dictionaryTarget,
    showDictionary: (word = "") => { setDictionaryTarget({ word, requestId: ++dictionaryRequest.current }); setTab("dictionary"); setOpen(true); },
    newChat: () => { setPassage(undefined); setChatId(value => value + 1); setTab("assistant"); },
    showPassage: (highlight) => { setBook({ id: highlight.bookId, title: highlight.bookTitle }); setReaderTarget({ highlightId: highlight.id, requestId: ++readerRequest.current }); setTab("reader"); setOpen(true); },
    showReader: (id, title) => { setReaderTarget(undefined); setBook({ id, title }); setTab("reader"); setOpen(true); },
    showAssistant: (next) => { setPassage(next); setTab("assistant"); setOpen(true); },
    selectTab: setTab,
    // A film, show, album, song or game has no book to read, so the panel opens on its assistant.
    toggle: () => { setOpen((value) => !value); setExpanded(false); },
    close: () => { setOpen(false); setExpanded(false); },
  }}>{children}</ContextWorkspace.Provider>;
}

export function ContextPanelToggle() {
  const context = useContextWorkspace();
  return <button className="ll-icon-button" aria-label={context?.open ? "Close context panel" : "Open context panel"} aria-expanded={context?.open ?? false} title={context?.open ? "Close context panel" : "Open context panel"} aria-controls="reading-context" onClick={() => context?.toggle()}>
    <Icon name="sidebar-right" size={17} aria-hidden="true" />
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

export function ContextPanel() {
  const context = useContextWorkspace();
  const [width, setWidth] = useState(initialWidth);
  const [choice, setChoice] = useState<AiChoice | undefined>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem("leaflogue.chat-choice") ?? "null");
      if (typeof saved === "object" && saved !== null && "connectionId" in saved && "model" in saved && typeof saved.connectionId === "string" && typeof saved.model === "string") return { connectionId: saved.connectionId, model: saved.model };
    } catch { /* Session choice still works when storage is unavailable. */ }
    return undefined;
  });
  useEffect(() => { if (choice) { try { localStorage.setItem("leaflogue.chat-choice", JSON.stringify(choice)); } catch { /* Session-only choice. */ } } }, [choice]);
  const [ai, setAi] = useState<AiConfigurationSummary>();
  const work = useOpenWork(context?.book?.id);
  const onOtherMedium = parseRoute(useHash()).name === "work";
  useEffect(() => {
    if (!context?.open) return;
    let active = true;
    const refresh = () => { void window.leaflogue.ai.describe().then((value) => { if (active) setAi(value); }).catch(() => { if (active) setAi(undefined); }); };
    refresh();
    window.addEventListener("leaflogue:ai-saved", refresh);
    return () => { active = false; window.removeEventListener("leaflogue:ai-saved", refresh); };
  }, [context?.open, context?.tab]);
  useEffect(() => {
    if (!ai) return;
    const usable = ai.connections.filter(item => item.credential !== "missing");
    const connection = usable.find(item => item.id === choice?.connectionId) ?? usable.find(item => item.id === ai.selectedConnection) ?? usable[0];
    if (connection && (choice?.connectionId !== connection.id || !connection.models.includes(choice.model))) setChoice({ connectionId: connection.id, model: connection.selectedModel });
  }, [ai, choice]);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    try { localStorage.setItem("leaflogue.context-width.v2", String(width)); } catch { /* session-only preference */ }
  }, [width]);
  useEffect(() => {
    if (context?.open) panel.current?.querySelector<HTMLElement>('[aria-label="Sidebar tool"], [data-tool-choice]')?.focus();
  }, [context?.open, context?.tab]);
  if (!context) return null;
  // Remain mounted when collapsed so tab changes and reopening preserve work.
  const { open, tab, book, passage, readerTarget, expanded } = context;
  const resize = (value: number) => setWidth(Math.min(640, Math.max(300, value)));
  return <aside ref={panel} id="reading-context" aria-label="Reading context" data-reading-context data-expanded={expanded} hidden={!open} className={styles.panel} style={{ "--context-width": `${width}px` } as CSSProperties}>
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
      {tab ? <Select className={styles.toolPicker} aria-label="Sidebar tool" value={tab} onValueChange={value => context.selectTab(TOOLS.find(tool => tool.id === value)?.id)}>
        {TOOLS.filter(tool => tool.id !== "dictionary" || window.leaflogue.system.lookupWord).map(tool => <SelectItem key={tool.id} value={tool.id}>{tool.label}</SelectItem>)}
      </Select> : <span className={styles.toolsTitle}>Tools</span>}
      {tab && <button type="button" className="ll-icon-button" aria-label="Choose a sidebar tool" onClick={() => context.selectTab(undefined)}><Icon name="plus" size={16} /></button>}
      {/* The work title appears when the panel expands over the work page. */}
      {work && <span className={styles.contextTitle} data-context-title {...(expanded ? {} : { "aria-hidden": true })}>
        <Cover book={work} />
        <b>{work.title}</b>
      </span>}
      {tab === "assistant" && <button type="button" className="ll-button-secondary" onClick={context.newChat}>New chat</button>}
      <button className="ll-icon-button" aria-label={expanded ? "Restore split view" : "Expand context panel"} title={expanded ? "Restore split view" : "Expand context panel"} onClick={() => context.setExpanded(!expanded)}><Icon name={expanded ? "collapse" : "expand"} size={17} aria-hidden="true" /></button>
      <button className="ll-icon-button" aria-label="Collapse context panel" title="Collapse context panel" onClick={() => { context.close(); document.querySelector<HTMLButtonElement>('button[aria-controls="reading-context"]')?.focus(); }}><X size={16} aria-hidden="true" /></button>
    </header>
    {!tab && <div className={styles.chooser}><h2>Open a tool</h2><p>Choose what you want beside your library.</p><div>{TOOLS.filter(tool => tool.id !== "dictionary" || window.leaflogue.system.lookupWord).map(tool => <button type="button" data-tool-choice aria-label={`Open ${tool.label}`} key={tool.id} onClick={() => context.selectTab(tool.id)}><Icon name={tool.icon} size={18} /><span><b>{tool.label}</b><small>{tool.description}</small></span><span aria-hidden="true">→</span></button>)}</div></div>}
    <section role="region" id="context-reader" aria-label="Reader" data-context-view="reader" hidden={tab !== "reader"} className={styles.body}>
      {book ? <Reader key={book.id} bookId={book.id} embedded onExplain={aiAvailable(ai) ? (highlight, readOnly) => {
        context.showAssistant({ highlight: { ...highlight, bookTitle: book.title, authors: [], imported: false, tagIds: [] }, readOnly, reload: async () => { window.dispatchEvent(new Event("leaflogue:annotations-changed")); } });
      } : undefined} target={readerTarget} active={open && tab === "reader"} onOpenInBook={(id) => { context.setExpanded(false); if (window.innerWidth <= 900) context.close(); navigate(href.book(book.id, id)); }} /> : <div className={styles.empty}><BookOpen size={28} aria-hidden="true" />{onOtherMedium
        ? <><h2>Books open here</h2><p>Films, shows, music and games have no reader. Open a book&apos;s page and choose Read to keep its EPUB beside you, even here.</p></>
        : <><h2>Keep your book beside you</h2><p>Open a book in your library and choose Read to bring its EPUB here.</p></>}</div>}
    </section>
    <section role="region" id="context-assistant" aria-label="Assistant" data-context-view="assistant" hidden={tab !== "assistant"} className={styles.body}>
      {passage ? <PassageContext.Provider value={{ tags: [], reload: passage.reload, readOnly: passage.readOnly, aiEnabled: true }}>
        <ExplainPassage key={passage.highlight.id} highlight={passage.highlight} selection={choice} onChoiceChange={setChoice} onClose={context.close} />
      </PassageContext.Provider> : <AssistantChat key={context.chatId} summary={ai} choice={choice} onChoice={setChoice} />}
    </section>
    <section role="region" id="context-dictionary" aria-label="Dictionary" data-context-view="dictionary" hidden={tab !== "dictionary"} className={styles.body}>
      <DictionaryPanel target={context.dictionaryTarget} active={open && tab === "dictionary"} />
    </section>
  </aside>;
}
