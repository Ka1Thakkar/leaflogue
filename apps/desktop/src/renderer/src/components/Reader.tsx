import { DestinationActions } from "./DestinationActions";
import { href } from "../router";
import { useRememberDestination } from "./WindowTools";
import { useReaderPopover } from "./reader-popover";
import { isDictionaryWord } from "./DictionaryPanel";
import { HIGHLIGHT_COLOURS } from "@leaflogue/contracts";
import { scheduleDelete, showProblem } from "./undo";
import { startOnFirstQuote } from "./first-quote-status";
import { ReaderPreferenceControls, READER_TABS, type ReaderTab } from "./ReaderPreferences";
import { applyReaderTypography, useReaderPreferences, type ReaderTypography } from "./reader-preferences";
import { readerKeyAction } from "./reader-keys";
import { highlightColour, highlightPalette, updateHighlightColour, useHighlightPalette } from "./highlight-colours";
import { usePdfPages } from "./pdf-pages";
import { searchReader, readerTextRange } from "./reader-search";
import { CalibrePicker } from "./CalibrePicker";
import { MarkdownText } from "./MarkdownText";
import { useConfirm } from "./Confirm";
import { applyReaderColors } from "./reader-colors";
import { matchReaderHighlight, matchReaderLocation, parseReaderLocation, readerHighlightCandidates, readerLocationRange, type ReaderHighlightCandidate, type ReaderLocation, type ReaderRoot, normalizedQuote, readerSelection } from "./reader-annotations";
import { createPageEstimate, measureChapter, pagesBefore, resetPageEstimate, totalPages } from "./reader-pages";
import { Icon, revealScrollbarsOnHover, Select, SelectItem } from "@leaflogue/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BookId, HighlightColour, HighlightId, ReaderDocument, ReaderTocEntry, ReaderFailureKind, BookContents, AppearanceConfiguration, Highlight as SavedHighlight } from "@leaflogue/contracts";
import { InlineError } from "./shared";
import styles from "./epub-reader.module.css";
import { ipcErrorMessage } from "../ipc-error";
import { LAYER, useShortcut, useShortcuts } from "../shortcuts/ShortcutProvider";
import { announceAnnotationsChanged, onAnnotationsChanged } from "./annotations-changed";

type Position = ReaderDocument["position"];
// Problems go to a toast: the reader keeps its pages free of error text.
const setError = (message: string) => showProblem(message);
const escape = (value: string) => value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
const GAP = 48;
/** One chapter as reading markup. Paragraph numbers are chapter-scoped, as saved positions and anchors expect. */
const splitParagraphs = new WeakMap<ReaderDocument["chapters"][number], readonly string[]>();
/** A chapter's paragraphs, split once per chapter however often the reader asks. */
/** The contents entry the reader is in: the last one starting at or before this chapter (or PDF page). */
function tocAt(toc: readonly ReaderTocEntry[], chapter: number): number {
  let found = -1;
  toc.forEach((entry, index) => { if (entry.chapter <= chapter && (found < 0 || entry.chapter >= toc[found]!.chapter)) found = index; });
  return Math.max(found, 0);
}
const sectionTitle = (book: ReaderDocument, chapter: number): string | undefined =>
  book.toc?.length && book.toc[0]!.chapter <= chapter ? book.toc[tocAt(book.toc, chapter)]!.title : book.chapters[chapter]?.title;
const chapterParagraphs = (item: ReaderDocument["chapters"][number]): readonly string[] => {
  if (item.paragraphs) return item.paragraphs;
  let paragraphs = splitParagraphs.get(item);
  if (!paragraphs) { paragraphs = item.text.split("\n\n"); splitParagraphs.set(item, paragraphs); }
  return paragraphs;
};
/** Fingerprint of what the reader draws from a book's contents: refreshes that change none of it are skipped. */
const contentsKey = ({ book, highlights, standaloneNotes }: BookContents) =>
  [book.revision, ...highlights.map(({ id, revision, notes }) => `${id}:${revision}:${notes.map((note) => `${note.id}:${note.revision}`).join(",")}`), "|", ...standaloneNotes.map(({ id, revision }) => `${id}:${revision}`)].join(";");
const chapterMarkup = (book: ReaderDocument, index: number) => {
  const item = book.chapters[index]!;
  return `<article data-chapter="${index}" data-path="${escape(item.id)}" aria-label="${escape(item.title)}">${item.html ?? chapterParagraphs(item).map((text, paragraph) => `<p data-paragraph="${paragraph}">${escape(text)}</p>`).join("")}</article>`;
};
const tagParagraphs = (root: ParentNode) => {
  for (const node of root.querySelectorAll<HTMLElement>("[data-paragraph]")) node.dataset.chapter = node.closest<HTMLElement>("article[data-chapter]")!.dataset.chapter;
};
const wholeBooks = new WeakMap<ReaderDocument, DocumentFragment>();
/**
 * Where highlights, anchors and reviewed locations are matched. EPUB pages hold
 * one chapter, so matching uses an inert copy of the whole book: parsed the same
 * way, but never laid out, styled, scripted or loaded from. PDF pages are all
 * in the reading document already.
 */
function annotationDocument(book: ReaderDocument | undefined, frame: HTMLIFrameElement | null): ReaderRoot | undefined {
  if (!book) return undefined;
  if (book.format === "pdf") {
    // Matching can run before the layout pass labels paragraphs; labelling is idempotent.
    const doc = frame?.contentDocument ?? undefined;
    const pages = doc?.getElementById("reader-pages");
    if (pages) tagParagraphs(pages);
    return doc;
  }
  let copy = wholeBooks.get(book);
  if (!copy) {
    // Template contents are inert: nothing in them renders, runs or loads.
    const template = document.createElement("template");
    template.innerHTML = book.chapters.map((_, index) => chapterMarkup(book, index)).join("");
    copy = template.content; tagParagraphs(copy); wholeBooks.set(book, copy);
  }
  return copy;
}

/** Friendly wording for a book file that could not be opened; the technical message stays secondary. */
const FAILURES: Record<ReaderFailureKind, string> = {
  missing: "Leaflogue can't find this book's file. It may have been moved, renamed or deleted.",
  changed: "The book file has changed since it was linked, so it may be a different edition.",
  unreadable: "This book file can't be opened. It may be damaged, protected or in a format Leaflogue doesn't support.",
  "invalid-link": "This book's file link is damaged.",
};
export interface OpenFailure { readonly kind: ReaderFailureKind | "unknown"; readonly calibre: boolean; readonly detail: string }
export function describeOpenFailure(failure: unknown): OpenFailure {
  const text = failure instanceof Error ? failure.message : String(failure);
  const marker = /\s*\[book-file:(missing|changed|unreadable|invalid-link)(\+calibre)?\]/u.exec(text);
  const detail = ipcErrorMessage(text).replace(/\s*\[book-file:[^\]]*\]/u, "").trim();
  return { kind: (marker?.[1] as ReaderFailureKind | undefined) ?? "unknown", calibre: Boolean(marker?.[2]), detail };
}

/** Publisher markup stays inside a scriptless, network-denied reading document. */
/** A swatch per highlight colour; the ringed one is the passage's colour, or the last one used. */
function HighlightSwatches({ current, palette, label, busy, onChoose }: { readonly current: HighlightColour; readonly palette: ReturnType<typeof useHighlightPalette>; readonly label: string; readonly busy: boolean; readonly onChoose: (colour: HighlightColour) => void }) {
  return <div role="group" aria-label={label} className={styles.swatches} aria-busy={busy}>
    {HIGHLIGHT_COLOURS.map((colour) => <button key={colour} type="button" aria-label={`Highlight ${colour}`} title={`Highlight ${colour}`} aria-pressed={colour === current} disabled={busy} data-last={colour === current ? "" : undefined} style={{ background: palette[colour].fill, color: palette[colour].ink }} onClick={() => onChoose(colour)} />)}
  </div>;
}

const EXPLAIN_AGREED_KEY = "leaflogue.reader.save-and-explain-agreed";
function explainAgreed(): boolean {
  try { return localStorage.getItem(EXPLAIN_AGREED_KEY) === "1"; } catch { return false; }
}
function agreeToExplain(): void {
  try { localStorage.setItem(EXPLAIN_AGREED_KEY, "1"); } catch { /* asked again next time */ }
}

export function Reader({ bookId, embedded = false, target, location, active = true, onOpenInBook, onExplain }: { readonly bookId: BookId; readonly embedded?: boolean; readonly location?: { sha256: string; chapter: number; paragraph: number; offset: number }; readonly target?: { highlightId: HighlightId; requestId: number }; readonly active?: boolean; readonly onExplain?: (highlight: SavedHighlight, readOnly: boolean) => void; readonly onOpenInBook?: (id: HighlightId) => void }) {
  const remember = useRememberDestination();
  const [book, setBook] = useState<ReaderDocument>();
  const [confirm, confirmDialog] = useConfirm();
  // `keyboard` marks actions opened from the highlights list: they take focus and return it to the page.
  const [activeHighlight, setActiveHighlight] = useState<{ id: HighlightId; left: number; top: number; above?: number; note?: boolean; keyboard?: boolean; hover?: boolean }>();
  /** The open highlight, for the page's own listeners; and the timer that opens or closes it on hover. */
  const activeRef = useRef(activeHighlight);
  useEffect(() => { activeRef.current = activeHighlight; }, [activeHighlight]);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const highlightActions = useRef<HTMLDivElement>(null);
  const keyboardHighlight = useRef(false);
  const [noteMarkers, setNoteMarkers] = useState<{ id: HighlightId; left: number; top: number; label: string }[]>([]);
  const refreshNoteMarkers = useRef<() => void>(() => undefined);
  const paintedRanges = useRef<{ highlight: SavedHighlight; range: Range }[]>([]);
  const [opened, setOpened] = useState(embedded);
  const [busy, setBusy] = useState(true);
  const frame = useRef<HTMLIFrameElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  // Key presses inside the book's pages go to the app's shortcuts through this.
  const { dispatch: dispatchShortcut } = useShortcuts();
  const shortcutKeys = useRef(dispatchShortcut);
  useEffect(() => { shortcutKeys.current = dispatchShortcut; }, [dispatchShortcut]);
  const readerSection = useRef<HTMLElement>(null);
  const anchor = useRef<Position>({ chapter: 0, paragraph: 0 });
  const pageRef = useRef(0);
  const countRef = useRef(1);
  const navigateRange = useRef<(range: Range) => void>(() => undefined);
  const handledTarget = useRef<number | undefined>(undefined);
  /** Bring a chapter onto the page, then go to the range `find` locates in it. */
  const goTo = useRef<(chapter: number, find: (doc: Document) => Range | undefined) => Range | undefined>(() => undefined);
  const colourRef = useRef<() => void>(() => undefined);
  // Bumped whenever another chapter is swapped into the page, so its highlights are painted.
  const [windowVersion, setWindowVersion] = useState(0);
  const menu = useRef<(x: number, y: number) => void>(() => undefined);
  const [chapter, setChapter] = useState(0);
  const { preferences, update: updatePreferences, override, setOverride, savedBookSettings, forgetBookSettings, presets, savePreset, removePreset } = useReaderPreferences(bookId);
  const [openFailure, setOpenFailure] = useState<OpenFailure>();
  // Only text-setting choices re-run typography; clock, progress and colours never do.
  const typography: ReaderTypography = useMemo(() => ({
    size: preferences.size, weight: preferences.weight, alignment: preferences.alignment, line: preferences.line, paragraph: preferences.paragraph,
    indent: preferences.indent, letter: preferences.letter, word: preferences.word, hyphenation: preferences.hyphenation, horizontal: preferences.horizontal, vertical: preferences.vertical,
  }), [preferences.size, preferences.weight, preferences.alignment, preferences.line, preferences.paragraph, preferences.indent, preferences.letter, preferences.word, preferences.hyphenation, preferences.horizontal, preferences.vertical]);
  const typographyRef = useRef(typography);
  useEffect(() => { typographyRef.current = typography; }, [typography]);
  const [optionsTab, setOptionsTab] = useState<ReaderTab>("Book");
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!preferences.clock || !active) return;
    setClock(new Date());
    const timer = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(timer);
  }, [preferences.clock, active]);
  const [pdfZoom, setPdfZoom] = useState("page");
  // Layout and listeners read the latest geometry here instead of reinstalling on every change.
  const geometry = useRef({ horizontal: preferences.horizontal, width: preferences.width, columns: preferences.columns, pdfZoom });
  useEffect(() => { geometry.current = { horizontal: preferences.horizontal, width: preferences.width, columns: preferences.columns, pdfZoom }; }, [preferences.horizontal, preferences.width, preferences.columns, pdfZoom]);
  const layoutRef = useRef<() => void>(() => undefined);
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(1);
  const [loaded, setLoaded] = useState(0);
  const readerDisplay = useMemo(() => ({ dark: preferences.dark, theme: preferences.theme }), [preferences.dark, preferences.theme]);
  const [appearance, setAppearance] = useState<AppearanceConfiguration>();
  const themeTokens = appearance?.themes.find((theme) => theme.id === appearance.themeId)?.[readerDisplay.dark ? "dark" : "light"];
  const pdfTokens = useMemo(() => readerDisplay.theme ? themeTokens : preferences.palette === "sepia" && themeTokens ? { ...themeTokens, paper: readerDisplay.dark ? "#211b14" : "#f4ecd8", ink: readerDisplay.dark ? "#e8dcc5" : "#352b20" } : undefined, [readerDisplay, themeTokens, preferences.palette]);
  const readerPaper = pdfTokens ? pdfTokens.paper : readerDisplay.dark ? "#000000" : "#ffffff";
  usePdfPages(book, bookId, frame, loaded, chapter, setError, { dark: readerDisplay.dark, theme: Boolean(pdfTokens) }, pdfTokens);
  // The pages are a separate document, so the app's scrollbar listener can't see them.
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    return loaded && doc ? revealScrollbarsOnHover(doc) : undefined;
  }, [loaded]);
  useEffect(() => {
    let active = true;
    void window.leaflogue.appearance.describe().then((value) => { if (active) setAppearance(value); }).catch(() => undefined);
    const stop = window.leaflogue.appearance.onChanged((value) => { if (active) setAppearance(value); });
    return () => { active = false; stop(); };
  }, []);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loaded || !doc?.getElementById("reader-pages")) return;
    if (book?.format === "pdf") {
      // Paint the iframe canvas itself: transparent body pixels can otherwise
      // expose Chromium's white document backdrop around the fitted PDF.
      const surround = preferences.surround === "app" ? getComputedStyle(document.documentElement).getPropertyValue("--ui-bg") : readerPaper;
      doc.documentElement.style.setProperty("background", surround, "important");
      doc.body.style.setProperty("background", surround, "important");
      // Pages not yet painted show the reader's paper, never a white sheet.
      doc.documentElement.style.setProperty("--pdf-paper", readerPaper);
      return;
    }
    const definition = appearance?.themes.find((theme) => theme.id === appearance.themeId);
    // Chapters swapped in later are coloured the same way.
    colourRef.current = () => applyReaderColors(doc, readerDisplay.dark, readerDisplay.theme ? definition?.[readerDisplay.dark ? "dark" : "light"] : preferences.palette === "sepia" ? pdfTokens : undefined);
    colourRef.current();
    if (preferences.surround === "app") doc.body.style.setProperty("background-color", getComputedStyle(document.documentElement).getPropertyValue("--ui-bg"), "important");
    doc.getElementById("reader-scroll")?.style.setProperty("background-color", readerPaper, "important");
  }, [loaded, appearance, readerDisplay, book?.format, readerPaper, preferences.palette, preferences.surround, pdfTokens]);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    const definition = appearance?.themes.find((theme) => theme.id === appearance.themeId);
    if (!loaded || !doc || !definition) return;
    const dark = readerDisplay.dark;
    const tokens = definition[dark ? "dark" : "light"];
    const paper = readerPaper;
    const palette = highlightPalette({ ...tokens, paper }, dark);
    let style = doc.getElementById("leaflogue-colour-rules");
    if (!style) { style = doc.createElement("style"); style.id = "leaflogue-colour-rules"; doc.head.append(style); }
    style.textContent = HIGHLIGHT_COLOURS.map((colour) => `::highlight(leaflogue-colour-${colour}){background:${palette[colour].fill};color:${palette[colour].text}}`).join("\n");
  }, [loaded, appearance, readerDisplay, book?.format, readerPaper]);
  const [saved, setSaved] = useState("");
  const [query, setQuery] = useState("");
  const [bookmarks, setBookmarks] = useState<readonly Position[]>([]);
  const [savingBookmark, setSavingBookmark] = useState(false);
  const results = useMemo(() => book ? searchReader(book, query) : [], [book, query]);
  useEffect(() => { setBookmarks(book?.bookmarks ?? []); setQuery(""); }, [book]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [calibreOpen, setCalibreOpen] = useState(false);
  const [contents, setContents] = useState<BookContents>();
  const selectionActions = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ text: string; sourceLocation: string; left: number; top: number; above: number }>();
  const [addingNote, setAddingNote] = useState(false);
  const [note, setNote] = useState("");
  const [savingHighlight, setSavingHighlight] = useState(false);
  const [localAnchors, setLocalAnchors] = useState<Readonly<Record<string, string>>>({});
  const [review, setReview] = useState<{ id: HighlightId; candidates: ReaderHighlightCandidate[] }>();
  const [savingAnchor, setSavingAnchor] = useState(false);
  useEffect(() => { setLocalAnchors(book?.localAnchors ?? {}); setReview(undefined); }, [book]);
  const [matchStatus, setMatchStatus] = useState({ matched: 0, unmatched: 0 });
  const [shownHighlights, setShownHighlights] = useState<readonly SavedHighlight[]>([]);
  const selectionLocked = useRef(false);
  const selectedRange = useRef<Range | undefined>(undefined);
  useReaderPopover(highlightActions, frame, activeHighlight);
  useReaderPopover(selectionActions, frame, selected);
  const [annotationVersion, setAnnotationVersion] = useState(0);
  useEffect(() => {
    let active = true;
    // Focus and every sync pass refetch; the page only redraws when something it shows changed.
    let shown = "";
    const refresh = () => {
      void window.leaflogue.library.getBookContents(bookId).then((next) => {
        const key = next ? contentsKey(next) : "";
        if (!active || (shown !== "" && key === shown)) return;
        shown = key;
        setContents(next);
      }).catch(() => undefined);
    };
    refresh();
    const stopAnnotations = onAnnotationsChanged(refresh);
    window.addEventListener("focus", refresh);
    const stop = window.leaflogue.sync.onStatus((status) => { if (status.state !== "syncing") refresh(); });
    return () => { active = false; stopAnnotations(); window.removeEventListener("focus", refresh); stop(); };
  }, [bookId]);
  // Highlights are placed against the whole book, so counts and the highlights
  // list do not depend on which chapter is on the page.
  const [placed, setPlaced] = useState<readonly { highlight: SavedHighlight; location: ReaderLocation }[]>([]);
  /** Highlights removed but still inside their Undo: unpainted, as though gone. */
  const [removing, setRemoving] = useState<ReadonlySet<HighlightId>>(new Set());
  useEffect(() => {
    const highlights = (contents?.highlights ?? []).filter(({ id }) => !removing.has(id));
    const doc = loaded && highlights.length ? annotationDocument(book, frame.current) : undefined;
    const next = book && doc ? highlights.flatMap((highlight) => {
      const location = matchReaderLocation(doc, book, { ...highlight, sourceLocation: localAnchors[highlight.id] ?? highlight.sourceLocation });
      return location ? [{ highlight, location }] : [];
    }) : [];
    setPlaced(next);
    setMatchStatus({ matched: next.length, unmatched: highlights.length - next.length });
    setShownHighlights(next.map((match) => match.highlight));
  }, [book, contents, loaded, localAnchors, removing]);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!book || !doc || !loaded) return;
    const inner = doc.defaultView as Window & typeof globalThis;
    if (!inner?.CSS?.highlights || !inner.Highlight) return;
    // Only chapters on the page have live ranges to paint.
    const matches = placed.flatMap(({ highlight, location }) => { const range = readerLocationRange(doc, location); return range ? [{ highlight, range }] : []; });
    paintedRanges.current = matches;
    const ranges = matches.map((match) => match.range);
    inner.CSS.highlights.set("leaflogue-saved", new inner.Highlight(...ranges));
    for (const colour of HIGHLIGHT_COLOURS) {
      const coloured = new inner.Highlight(...matches.filter(({ highlight }) => highlightColour(highlight) === colour).map(({ range }) => range));
      coloured.priority = 1; inner.CSS.highlights.set(`leaflogue-colour-${colour}`, coloured);
    }
    refreshNoteMarkers.current();
    return () => { paintedRanges.current = []; inner.CSS.highlights.delete("leaflogue-saved"); for (const colour of HIGHLIGHT_COLOURS) inner.CSS.highlights.delete(`leaflogue-colour-${colour}`); };
  }, [book, placed, loaded, annotationVersion, windowVersion]);
  const options = useRef<HTMLDivElement>(null);
  const jump = useRef<(chapter: number) => void>(() => undefined);
  const findField = useRef<HTMLInputElement>(null);
  const findRequested = useRef(false);
  useEffect(() => {
    if (!optionsOpen) return;
    // ⌘F opens the options at the Book tab with the cursor in "Find in this book".
    if (findRequested.current) { findRequested.current = false; findField.current?.focus(); findField.current?.select(); }
    else options.current?.focus();
  }, [optionsOpen]);
  useEffect(() => {
    if (!optionsOpen || calibreOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !options.current?.getClientRects().length || document.querySelector("dialog[open]")) return;
      const popupOpen = Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"]')).some((node) => node.dataset.state !== "closed" && node.getClientRects().length > 0);
      if (popupOpen) return;
      event.preventDefault(); event.stopPropagation(); setOptionsOpen(false); frame.current?.focus();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [optionsOpen, calibreOpen]);
  const pendingSave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const interactionAt = useRef(0);
  const title = useRef("Reading");
  useEffect(() => { title.current = contents?.book.title ?? "Reading"; }, [contents?.book.title]);
  const saveQueue = useRef(Promise.resolve());
  const save = useRef<(position: Position) => void>(() => undefined);
  useEffect(() => {
    let active = true;
    if (!book) return;
    const persist = (next: Position, observedAt: number) => {
      saveQueue.current = saveQueue.current.catch(() => undefined).then(async () => {
        await window.leaflogue.reader!.savePosition(bookId, book.sha256, next.chapter, next.paragraph, next.offset, observedAt);
        if (active) setSaved("Position saved");
      }).catch(() => { if (active) setError("Your reading position could not be saved."); });
    };
    save.current = (next) => {
      remember(href.reader(bookId, { sha256: book.sha256, ...next }), title.current, true);
      interactionAt.current = Date.now();
      anchor.current = next; clearTimeout(pendingSave.current);
      pendingSave.current = setTimeout(() => { pendingSave.current = undefined; persist(next, interactionAt.current); }, 250);
    };
    return () => {
      active = false;
      if (pendingSave.current !== undefined) { clearTimeout(pendingSave.current); persist(anchor.current, interactionAt.current); }
      pendingSave.current = undefined;
    };
  }, [book, bookId, remember]);
  // The link's location as one value, so a parent that rebuilds the same location does not reopen the book.
  const linkedLocation = location ? [location.sha256, location.chapter, location.paragraph, location.offset].join(":") : undefined;
  useEffect(() => {
    let active = true;
    const [sha256, ...numbers] = linkedLocation?.split(":") ?? [];
    const [linkedChapter = 0, paragraph = 0, offset = 0] = numbers.map(Number);
    const location = sha256 ? { sha256, chapter: linkedChapter, paragraph, offset } : undefined;
    void window.leaflogue.reader?.open(bookId).then((next) => {
      if (!active) return;
      const destination = location && next?.sha256 === location.sha256 && (next.format === "pdf" ? location.chapter < next.chapters.length : next.chapters[location.chapter] && chapterParagraphs(next.chapters[location.chapter]!).length > location.paragraph) ? location : undefined;
      if (location && !destination) setError("This link names a different or unavailable book location. Opened your saved position instead.");
      anchor.current = destination ?? next?.position ?? { chapter: 0, paragraph: 0 };
      setBook(next); setChapter(anchor.current.chapter); setOpenFailure(undefined);
    }).catch((failure: unknown) => { if (active) setOpenFailure(describeOpenFailure(failure)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [bookId, linkedLocation]);
  const visit = (position: Position, length = 0) => {
    const range = goTo.current(position.chapter, (doc) => readerTextRange(doc, position, length));
    if (!range) { setError("This location could not be opened in this edition."); return; }
    setOptionsOpen(false); save.current(position); frame.current?.focus();
  };
  const bookmarkHere = () => {
    if (savingBookmark || bookmarks.length >= 500) return;
    const current = { ...anchor.current };
    if (bookmarks.some((item) => item.chapter === current.chapter && item.paragraph === current.paragraph && (item.offset ?? 0) === (current.offset ?? 0))) { setSaved("This location is already bookmarked"); return; }
    void updateBookmarks({ add: current });
  };
  const samePlace = (a: Position, b: Position) => a.chapter === b.chapter && a.paragraph === b.paragraph && (a.offset ?? 0) === (b.offset ?? 0);
  // The list is saved whole, so re-read it first: another window with this book open may have changed it since.
  const updateBookmarks = async (change: { readonly add?: Position; readonly remove?: Position }) => {
    if (!book || savingBookmark) return;
    setSavingBookmark(true);
    try {
      const latest = (await window.leaflogue.reader!.open(bookId))?.bookmarks ?? bookmarks;
      const kept = change.remove ? latest.filter((item) => !samePlace(item, change.remove!)) : latest;
      const next = change.add && !kept.some((item) => samePlace(item, change.add!)) ? [...kept, change.add] : kept;
      setBookmarks(await window.leaflogue.reader!.saveBookmarks(bookId, book.sha256, next.slice(0, 500)));
      setSaved("Bookmarks saved");
    }
    catch { setError("Your bookmarks could not be saved. Try again."); }
    finally { setSavingBookmark(false); }
  };
  const saveReviewedLocation = async (id: HighlightId, location: string | null) => {
    if (!book || savingAnchor) return;
    setSavingAnchor(true);
    try {
      setLocalAnchors(await window.leaflogue.reader!.saveAnchor(bookId, book.sha256, id, location));
      setReview(undefined); options.current?.focus(); setSaved(location ? "Highlight location confirmed" : "Reviewed location removed");
    } catch { setError("This location could not be saved. Your highlight has not changed."); }
    finally { setSavingAnchor(false); }
  };
  const source = useMemo(() => {
    if (!book) return "";
    const publisherStyles = [...new Set(book.chapters.map((item) => item.styles ?? ""))].join("\n").replace(/<\/style/giu, "<\\/style");
    // EPUB chapters are swapped in one at a time by the layout below; laying out
    // a whole book at once costs hundreds of megabytes for a long novel.
    // PDF pages are small, absolutely placed and shown one at a time already.
    const chapters = book.format === "pdf" ? book.chapters.map((_, index) => chapterMarkup(book, index)).join("") : "";
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"><style>${publisherStyles}</style><style>
      html,body{box-sizing:border-box!important;width:100%!important;height:100%!important;margin:0!important;overflow:hidden!important}
      *{scrollbar-color:transparent transparent}[data-scrollbar-hover]{scrollbar-color:rgb(128 128 128/.55) transparent}
      body{padding:clamp(20px,4vw,48px)!important;background:#fff;color:#222;font:18px/1.65 Georgia,serif}
      #reader-scroll{box-sizing:border-box!important;max-width:68ch;width:100%;height:100%;margin:auto;padding:4px 0!important;border:0!important;overflow:hidden;outline:none}
      #reader-pages{box-sizing:border-box!important;height:100%;padding:0!important;margin:0!important;border:0!important;position:relative!important;column-count:auto!important;column-fill:auto!important;column-gap:${GAP}px!important}
      #reader-pages>article{break-before:column;box-sizing:border-box!important;width:auto!important;max-width:100%!important;padding:0 4px!important;margin:0!important}#reader-pages>article:first-child{break-before:auto}
      #reader-pages :is(p,div,section,blockquote,ul,ol,li,pre,figure,h1,h2,h3,h4,h5,h6){box-sizing:border-box!important;width:auto!important;min-width:0!important;max-width:100%!important;overflow-wrap:anywhere}
      ::highlight(leaflogue-target){background:#ffd166;color:#111;text-decoration:underline}
      ::highlight(leaflogue-saved){background:#ffe098;color:#292017}
      img{max-width:100%!important;max-height:100%!important;object-fit:contain}table{max-width:100%}pre{white-space:pre-wrap}
      [data-reader-link]{cursor:pointer}p{orphans:2;widows:2}
      ${book.format === "pdf" ? `body{padding:12px!important;background:transparent!important}#reader-scroll{max-width:none!important;padding:0!important}#reader-pages{column-width:auto!important;column-count:auto!important;column-gap:0!important;overflow:hidden}#reader-pages>article{display:none;position:absolute;inset:0;padding:0!important;overflow:hidden}#reader-pages .pdf-sheet{position:absolute!important;max-width:none!important;transform-origin:0 0;background:var(--pdf-paper,#fff)}.pdf-sheet .pdf-page-image:not([data-rendered]){visibility:hidden}.pdf-sheet .pdf-page-image{position:absolute;inset:0;width:100%!important;height:100%!important;max-height:none!important;pointer-events:none;object-fit:fill;z-index:0}.pdf-sheet [data-paragraph]{z-index:1;color:transparent!important;cursor:text;user-select:text}.pdf-sheet [data-paragraph]::selection{background:#6699ff88}` : ""}
      </style></head><body data-edition="${escape(book.sha256)}"><main id="reader-scroll"><div id="reader-pages">${chapters}</div></main></body></html>`;
  }, [book]);

  useEffect(() => {
    const doc = frame.current?.contentDocument;
    const view = doc?.getElementById("reader-scroll");
    const content = doc?.getElementById("reader-pages");
    if (!opened || !book || !doc || !view || !content) return;
    const pdf = book.format === "pdf";
    let active = true;
    let spreadPitch = 1; let columnWidth = 0; let columnCount = 1;
    // EPUB: only chapter `rendered` is in the document; `local` is its page.
    // PDF: every page stays in the document and only one is displayed.
    let rendered = -1; let local = 0;
    const estimate = createPageEstimate(book.chapters.map((item) => item.text.length));
    let layoutKey = "";
    const nodes = () => Array.from(content.querySelectorAll<HTMLElement>("[data-paragraph]"));
    if (pdf) tagParagraphs(content);
    const textNodes = (element: Element) => {
      const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT); const result: Text[] = [];
      let node: Node | null; while ((node = walker.nextNode())) result.push(node as Text);
      return result;
    };
    const character = (element: Element, offset: number) => {
      for (const text of textNodes(element)) {
        if (offset < text.length) { const range = doc.createRange(); range.setStart(text, offset); range.setEnd(text, offset + 1); return range.getBoundingClientRect(); }
        offset -= text.length;
      }
      return element.getBoundingClientRect();
    };
    const updateNoteMarkers = () => {
      if (!viewport.current?.clientWidth) { setNoteMarkers([]); return; }
      const bounds = view.getBoundingClientRect(); const frameBounds = frame.current!.getBoundingClientRect();
      const markers: { id: HighlightId; left: number; top: number; label: string }[] = [];
      for (const { highlight, range } of paintedRanges.current) {
        if (!highlight.notes.length) continue;
        const rect = Array.from(range.getClientRects()).find((rect) => rect.right > bounds.left + 1 && rect.left < bounds.right - 1 && rect.bottom > bounds.top && rect.top < bounds.bottom);
        if (!rect) continue;
        let top = frameBounds.top + rect.top;
        while (markers.some((marker) => Math.abs(marker.top - top) < 20)) top += 20;
        markers.push({ id: highlight.id, left: Math.min(frameBounds.right - 22, frameBounds.left + bounds.right + 2), top: Math.min(frameBounds.bottom - 24, top), label: `${highlight.notes.length} reflection${highlight.notes.length === 1 ? "" : "s"}: ${highlight.text.slice(0, 80)}` });
      }
      setNoteMarkers(markers);
    };
    refreshNoteMarkers.current = updateNoteMarkers;
    const pdfLayout = (index: number) => {
      for (const article of content.querySelectorAll<HTMLElement>("article[data-chapter]")) {
        article.style.display = Number(article.dataset.chapter) === index ? "block" : "none";
        const sheet = article.querySelector<HTMLElement>(".pdf-sheet"); if (!sheet) continue;
        const width = Number(sheet.dataset.pdfWidth); const height = Number(sheet.dataset.pdfHeight);
        sheet.style.setProperty("width", `${width}px`, "important"); sheet.style.setProperty("height", `${height}px`, "important");
        const { pdfZoom } = geometry.current;
        const scale = pdfZoom === "page" ? Math.min(view.clientWidth / width, view.clientHeight / height) : pdfZoom === "width" ? view.clientWidth / width : Number(pdfZoom) / 100;
        if (Number(article.dataset.chapter) === index) {
          view.style.overflow = pdfZoom === "page" ? "hidden" : "auto";
          content.style.setProperty("width", `${Math.max(view.clientWidth, width * scale)}px`, "important");
          content.style.setProperty("height", `${Math.max(view.clientHeight, height * scale)}px`, "important");
        }
        sheet.style.transform = `scale(${scale})`; sheet.style.left = `${Math.max(0, (view.clientWidth - width * scale) / 2)}px`; sheet.style.top = `${Math.max(0, (view.clientHeight - height * scale) / 2)}px`;
      }
      view.scrollLeft = 0; view.scrollTop = 0; updateNoteMarkers();
    };
    /** Swap chapter `index` into the page, typeset and coloured like the rest. */
    const render = (index: number) => {
      if (pdf || index === rendered || !book.chapters[index]) return;
      content.innerHTML = chapterMarkup(book, index); tagParagraphs(content);
      rendered = index; local = 0; view.scrollLeft = 0;
      applyReaderTypography(doc, typographyRef.current); colourRef.current();
      setChapter(index); setWindowVersion((value) => value + 1);
      // Publisher fonts first used by this chapter can change its pages once loaded.
      if (doc.fonts?.status === "loading") void doc.fonts.ready.then(() => { if (active && rendered === index) layout(); });
    };
    const pageCount = () => Math.max(1, Math.ceil((content.scrollWidth + GAP) / spreadPitch));
    /** Pages per character from the page shape alone, until a chapter has been measured. */
    const geometricRate = () => {
      const { size, line } = typographyRef.current;
      const lines = Math.max(1, Math.floor((view.clientHeight || 600) / (size * (line || 1.65))));
      const perLine = Math.max(1, Math.floor((columnWidth || 600) / (size * 0.5)));
      return 1 / Math.max(1, lines * perLine * columnCount * 0.85);
    };
    const measure = () => { const pages = pageCount(); measureChapter(estimate, rendered, pages, geometricRate()); return pages; };
    const publish = () => {
      const index = pagesBefore(estimate, rendered) + local; const total = Math.max(index + 1, totalPages(estimate));
      pageRef.current = index; countRef.current = total; setPage(index); setCount(total);
    };
    /** Show page `value` of chapter `index`; Infinity is its last page. */
    const place = (index: number, value: number) => {
      render(index);
      const pages = measure();
      local = Math.max(0, Math.min(pages - 1, value));
      view.scrollLeft = local * spreadPitch;
      publish(); updateNoteMarkers();
    };
    const pageAt = (left: number) => Math.floor((left - content.getBoundingClientRect().left + 1) / spreadPitch);
    const layout = () => {
      if (pdf) { const index = anchor.current.chapter; countRef.current = book.chapters.length; setCount(book.chapters.length); pageRef.current = index; setPage(index); setChapter(index); pdfLayout(index); return; }
      render(Math.max(0, Math.min(book.chapters.length - 1, anchor.current.chapter)));
      if (rendered < 0 || !viewport.current?.clientWidth || !view.clientWidth) return;
      // Lock the CSS column width to the same whole-pixel pitch used for turns.
      // Auto-expanded fractional columns otherwise accumulate drift hundreds of pages in.
      view.style.removeProperty("width");
      const shape = geometry.current;
      const available = Math.max(0, doc.body.clientWidth - shape.horizontal * 2);
      const columns = shape.columns !== "one" && available >= (shape.columns === "two" ? 640 : 1000) ? 2 : 1;
      view.style.setProperty("max-width", `${shape.width * columns}ch`, "important");
      const measured = Math.floor(view.getBoundingClientRect().width);
      columnWidth = Math.floor((measured - GAP * (columns - 1)) / columns); columnCount = columns;
      const width = columns * columnWidth + GAP * (columns - 1);
      view.style.setProperty("width", `${width}px`, "important");
      content.style.setProperty("width", `${width}px`, "important");
      content.style.setProperty("column-width", `${columnWidth}px`, "important");
      content.style.setProperty("column-count", String(columns), "important");
      spreadPitch = columns * (columnWidth + GAP);
      // Page counts only hold for the text settings and page shape they were measured with.
      const shapeKey = JSON.stringify([typographyRef.current, columns, columnWidth, view.clientHeight]);
      if (shapeKey !== layoutKey) { layoutKey = shapeKey; resetPageEstimate(estimate); }
      const target = content.querySelector<HTMLElement>(`[data-chapter="${anchor.current.chapter}"][data-paragraph="${anchor.current.paragraph}"]`);
      place(rendered, target ? pageAt(character(target, anchor.current.offset ?? 0).left) : 0);
    };
    const reset = () => {
      selectionLocked.current = false; setActiveHighlight(undefined); selectedRange.current = undefined; setSelected(undefined); setAddingNote(false); setNote("");
      doc.getSelection()?.removeAllRanges();
      window.dispatchEvent(new CustomEvent("leaflogue:reader-selection", { detail: null }));
      (doc.defaultView as Window & typeof globalThis).CSS?.highlights?.delete("leaflogue-target");
    };
    /** Remember the first character on the page as the reading position. */
    const remember = () => {
      const bounds = view.getBoundingClientRect();
      const first = nodes().find((node) => Array.from(node.getClientRects()).some((rect) => rect.right > bounds.left + 1 && rect.left < bounds.right - 1));
      if (!first) {
        // A page of pictures: keep the position in this chapter so a relayout stays here.
        // Only a chapter with text has a paragraph 0 the saved position can name.
        if (anchor.current.chapter === rendered) return;
        const item = book.chapters[rendered]!;
        if (chapterParagraphs(item).length) save.current({ chapter: rendered, paragraph: 0 });
        else anchor.current = { chapter: rendered, paragraph: 0 };
        return;
      }
      let low = 0; let high = first.textContent?.length ?? 0;
      while (low < high) { const mid = Math.floor((low + high) / 2); if (character(first, mid).right <= bounds.left + 1) low = mid + 1; else high = mid; }
      save.current({ chapter: Number(first.dataset.chapter), paragraph: Number(first.dataset.paragraph), ...(low ? { offset: low } : {}) });
    };
    const showPdf = (value: number) => {
      reset();
      const index = Math.max(0, Math.min(countRef.current - 1, value));
      pageRef.current = index; setPage(index); setChapter(index); pdfLayout(index); save.current({ chapter: index, paragraph: 0 });
    };
    const showPage = (index: number, value: number) => { reset(); place(index, value); remember(); };
    /** Turn within the chapter, or into the next or previous one at its edges. */
    const turnBy = (delta: number) => {
      if (pdf) { showPdf(pageRef.current + delta); return; }
      const next = local + delta; const pages = pageCount();
      if (next >= pages && rendered < book.chapters.length - 1) showPage(rendered + 1, 0);
      else if (next < 0 && rendered > 0) showPage(rendered - 1, Infinity);
      else showPage(rendered, next);
    };
    navigateRange.current = (range) => {
      const inner = doc.defaultView as Window & typeof globalThis;
      if (pdf) {
        const node = range.startContainer.nodeType === 1 ? range.startContainer as Element : range.startContainer.parentElement;
        showPdf(Number(node?.closest("article[data-chapter]")?.getAttribute("data-chapter"))); inner.CSS.highlights.set("leaflogue-target", new inner.Highlight(range)); return;
      }
      const start = range.cloneRange(); start.collapse(true);
      showPage(rendered, pageAt(start.getBoundingClientRect().left));
      inner.CSS.highlights.set("leaflogue-target", new inner.Highlight(range));
    };
    goTo.current = (index, find) => {
      const before = { chapter: rendered, page: local };
      render(index);
      const range = find(doc);
      if (range) navigateRange.current(range);
      else if (before.chapter >= 0) place(before.chapter, before.page);
      return range;
    };
    layoutRef.current = layout;
    setAnnotationVersion((value) => value + 1);
    const observer = new ResizeObserver(layout); observer.observe(viewport.current!);
    void doc.fonts?.ready.then(() => { if (active) layout(); });
    // Pictures decode after the chapter is placed and can add pages to it.
    let settling: ReturnType<typeof setTimeout> | undefined;
    const imageLoaded = () => { clearTimeout(settling); settling = setTimeout(() => { if (active) layout(); }, 50); };
    if (!pdf) content.addEventListener("load", imageLoaded, true);
    const visible = () => Boolean(viewport.current?.clientWidth) && !viewport.current?.closest("[hidden]");
    menu.current = () => { selectionLocked.current = false; setActiveHighlight(undefined); selectedRange.current = undefined; setSelected(undefined); setAddingNote(false); setNote(""); doc.getSelection()?.removeAllRanges(); window.dispatchEvent(new CustomEvent("leaflogue:reader-selection", { detail: null })); setOptionsOpen(true); };
    jump.current = (index) => { if (pdf) showPdf(index); else showPage(index, 0); };
    const key = (event: KeyboardEvent) => {
      if (!visible()) return;
      const action = readerKeyAction(event);
      if (!action) return;
      event.preventDefault();
      if (action === "menu") { const bounds = frame.current!.getBoundingClientRect(); menu.current(bounds.left + bounds.width / 2, bounds.top + 24); return; }
      if (action === "first") { if (pdf) showPdf(0); else showPage(0, 0); }
      else if (action === "last") { if (pdf) showPdf(countRef.current - 1); else showPage(book.chapters.length - 1, Infinity); }
      else turnBy(action === "next" ? 1 : -1);
    };
    // Keys pressed in the page beside the reader (scrolling Highlights with
    // PageDown, say) are that page's; in the app window the reader takes only
    // keys pressed on its own controls. Inside its pages, every key is its own.
    const appKey = (event: KeyboardEvent) => { if (readerSection.current?.contains(event.target as Node)) key(event); };
    // Key presses inside the book's pages never reach the app window; hand them to its shortcuts.
    const shortcut = (event: KeyboardEvent) => shortcutKeys.current(event);
    window.addEventListener("keydown", appKey, true); doc.addEventListener("keydown", key, true); doc.addEventListener("keydown", shortcut);
    let accumulated = 0; let lastTurn = 0; let lastEvent = 0;
    const wheel = (event: WheelEvent) => {
      if (!visible() || event.ctrlKey || event.metaKey || (pdf && geometry.current.pdfZoom !== "page")) return;
      event.preventDefault(); const now = performance.now();
      if (now - lastEvent > 180) accumulated = 0; lastEvent = now;
      accumulated += (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.clientHeight : 1);
      if (Math.abs(accumulated) >= 40 && now - lastTurn > 350) { turnBy(accumulated > 0 ? 1 : -1); accumulated = 0; lastTurn = now; }
    };
    /** The saved highlight under a point, the shortest when they overlap. */
    const hitAt = (event: MouseEvent) => paintedRanges.current.filter(({ range }) => Array.from(range.getClientRects()).some((rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)).sort((a, b) => a.highlight.text.length - b.highlight.text.length)[0];
    const openHighlightAt = (event: MouseEvent, id: HighlightId, hover = false) => {
      const bounds = frame.current!.getBoundingClientRect();
      setSelected(undefined); setNote("");
      setActiveHighlight({ id, left: bounds.left + event.clientX, top: bounds.top + event.clientY + 12, ...(hover ? { hover } : {}) });
    };
    // Resting on a saved highlight opens its menu; moving away closes it again,
    // unless it was opened by a click or the pointer went into the menu.
    const hover = (event: MouseEvent) => {
      if (event.buttons || doc.getSelection()?.toString()) return;
      const hit = hitAt(event); const open = activeRef.current;
      clearTimeout(hoverTimer.current);
      if (hit && hit.highlight.id !== open?.id && (!open || open.hover)) hoverTimer.current = setTimeout(() => openHighlightAt(event, hit.highlight.id, true), 350);
      else if (!hit && open?.hover && !open.note) hoverTimer.current = setTimeout(() => setActiveHighlight((value) => value?.hover && !value.note ? undefined : value), 400);
    };
    doc.addEventListener("mousemove", hover);
    const click = (event: MouseEvent) => {
      if (doc.getSelection()?.toString()) return;
      const hit = hitAt(event);
      if (hit) { clearTimeout(hoverTimer.current); openHighlightAt(event, hit.highlight.id); return; }
      setActiveHighlight(undefined);
      const target = event.target as Element;
      const link = target.closest<HTMLElement>("[data-reader-link]");
      if (link) {
        event.preventDefault(); const [path, id] = link.dataset.readerLink!.split("#");
        const index = book.chapters.findIndex((item) => item.id === path);
        if (index < 0) return;
        if (pdf) { showPdf(index); return; }
        render(index);
        const article = content.querySelector<HTMLElement>(`article[data-chapter="${index}"]`);
        const destination = id ? Array.from(article?.querySelectorAll<HTMLElement>("[id]") ?? []).find((item) => item.id === id) : article;
        showPage(index, destination ? pageAt(destination.getBoundingClientRect().left) : 0);
        return;
      }
      if (doc.getSelection()?.toString()) return;
      const bounds = view.getBoundingClientRect(); const x = event.clientX - bounds.left;
      if (x >= 0 && x < bounds.width * 0.12) turnBy(-1);
      else if (x > bounds.width * 0.88 && x <= bounds.width) turnBy(1);
    };
    // Right-click acts on what is under it: a selection or a saved highlight gets
    // the same menu a left-click would; anywhere else, the reader's options.
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault();
      if (doc.getSelection()?.toString()) { selection(); return; }
      const hit = hitAt(event);
      if (hit) { clearTimeout(hoverTimer.current); openHighlightAt(event, hit.highlight.id); return; }
      const bounds = frame.current!.getBoundingClientRect(); menu.current(event.clientX + bounds.left, event.clientY + bounds.top);
    };
    doc.addEventListener("contextmenu", contextMenu);
    const clearSelection = () => {
      if (selectionLocked.current) return;
      selectedRange.current = undefined; setSelected(undefined);
      window.dispatchEvent(new CustomEvent("leaflogue:reader-selection", { detail: null }));
    };
    const selection = () => {
      const selection = readerSelection(doc, book);
      if (!selection) { clearSelection(); return; }
      const rect = selection.range.getBoundingClientRect(); const bounds = frame.current!.getBoundingClientRect();
      setActiveHighlight(undefined); selectedRange.current = selection.range;
      selectionLocked.current = false; setAddingNote(false); setNote("");
      setSelected({ text: selection.text, sourceLocation: selection.sourceLocation, left: rect.left + bounds.left, top: rect.bottom + bounds.top + 8, above: rect.top + bounds.top });
      window.dispatchEvent(new CustomEvent("leaflogue:reader-selection", { detail: null }));
    };
    const selectionChanged = () => {
      if (selectionLocked.current) return;
      const current = doc.getSelection(); const previous = selectedRange.current;
      if (!current?.rangeCount || current.isCollapsed || !previous || previous.compareBoundaryPoints(0, current.getRangeAt(0)) !== 0 || previous.compareBoundaryPoints(2, current.getRangeAt(0)) !== 0) clearSelection();
    };
    doc.addEventListener("selectionchange", selectionChanged);
    doc.addEventListener("wheel", wheel, { passive: false }); doc.addEventListener("click", click); doc.addEventListener("mouseup", selection); doc.addEventListener("keyup", selection);
    return () => { active = false; clearTimeout(settling); content.removeEventListener("load", imageLoaded, true); layoutRef.current = () => undefined; doc.removeEventListener("selectionchange", selectionChanged); doc.removeEventListener("contextmenu", contextMenu); doc.removeEventListener("mousemove", hover); clearTimeout(hoverTimer.current); observer.disconnect(); window.removeEventListener("keydown", appKey, true); doc.removeEventListener("keydown", key, true); doc.removeEventListener("keydown", shortcut); doc.removeEventListener("wheel", wheel); doc.removeEventListener("click", click); doc.removeEventListener("mouseup", selection); doc.removeEventListener("keyup", selection); };
  }, [book, opened, loaded]);

  // Typography first, then layout: each runs only for the preferences it uses.
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!opened || !book || book.format === "pdf" || !doc?.getElementById("reader-pages")) return;
    applyReaderTypography(doc, typography);
  }, [book, opened, loaded, typography]);
  useEffect(() => { layoutRef.current(); }, [book, opened, loaded, typography, preferences.width, preferences.columns, pdfZoom]);

  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!target || !active || !book || !contents || !loaded || !annotationVersion || !doc?.getElementById("reader-pages") || !viewport.current?.clientWidth || handledTarget.current === target.requestId) return;
    handledTarget.current = target.requestId;
    const highlight = contents.highlights.find((highlight) => highlight.id === target.highlightId);
    const whole = annotationDocument(book, frame.current);
    const location = highlight && whole ? matchReaderLocation(whole, book, { ...highlight, sourceLocation: localAnchors[highlight.id] ?? highlight.sourceLocation }) : undefined;
    const range = location && goTo.current(location.chapter, (live) => readerLocationRange(live, location));
    if (!range) { setError(highlight ? "This highlight could not be uniquely matched to the linked source. It may belong to a different edition." : "This highlight is no longer in your library."); return; }
    setError(""); setOptionsOpen(false);
    frame.current?.contentWindow?.focus();
  }, [target, active, book, contents, loaded, annotationVersion, localAnchors]);

  function clearSelection() {
    selectionLocked.current = false; setActiveHighlight(undefined); selectedRange.current = undefined; setSelected(undefined); setAddingNote(false); setNote(""); setNote("");
    frame.current?.contentDocument?.getSelection()?.removeAllRanges();
    window.dispatchEvent(new CustomEvent("leaflogue:reader-selection", { detail: null }));
  }
  /** The colour a selection is saved in when no swatch was pressed: the last one chosen. */
  const [lastColour, setLastColour] = useState<HighlightColour>("yellow");
  const swatches = useHighlightPalette();
  async function createHighlight(explain = false, colour: HighlightColour = lastColour) {
    if (!selected || savingHighlight || contents?.book.archived) return;
    setLastColour(colour);
    if (explain) selectionLocked.current = true;
    // Asked once on this computer: after that, Save & explain just does it.
    if (explain && !explainAgreed() && !await confirm({ title: "Save and explain this selection?", message: "This saves the selected text as a library highlight, which can sync to your connected devices, then opens the Assistant. The Assistant uses your configured AI provider and its existing consent settings. You won't be asked again.", confirmLabel: "Save & explain" })) { selectionLocked.current = false; return; }
    if (explain) agreeToExplain();
    setSavingHighlight(true); setError("");
    try {
      const doc = annotationDocument(book, frame.current);
      const existing = contents?.highlights.find((highlight) => normalizedQuote(highlight.text) === normalizedQuote(selected.text) && (
        highlight.sourceLocation === selected.sourceLocation || (doc && book && matchReaderHighlight(doc, book, { ...highlight, sourceLocation: localAnchors[highlight.id] ?? highlight.sourceLocation }))
      ));
      let explained = existing;
      if (existing) {
        // Choosing a colour over a saved passage recolours it rather than saving it twice.
        if (highlightColour(existing) !== colour) await updateHighlightColour(existing, colour);
        if (note.trim()) await window.leaflogue.library.createNote({ bookId, highlightId: existing.id, markdown: note.trim() });
      } else {
        explained = await window.leaflogue.library.createHighlight({ bookId, text: selected.text, colour, sourceLocation: selected.sourceLocation, ...(note.trim() ? { noteMarkdown: note.trim() } : {}) });
        void startOnFirstQuote(bookId);
      }
      announceAnnotationsChanged();
      clearSelection();
      if (explain && explained) onExplain?.(explained, false);
    } catch { setError("The highlight could not be saved. Your selection has been kept so you can retry."); }
    finally { setSavingHighlight(false); }
  }
  function removeActiveHighlight() {
    const highlight = contents?.highlights.find((item) => item.id === activeHighlight?.id);
    if (!highlight || contents?.book.archived) return;
    const without = (current: ReadonlySet<HighlightId>) => new Set([...current].filter((id) => id !== highlight.id));
    setActiveHighlight(undefined);
    scheduleDelete({
      message: highlight.notes.length ? "Highlight and its reflections removed" : "Highlight removed",
      hide: () => setRemoving((current) => new Set([...current, highlight.id])),
      restore: () => setRemoving(without),
      commit: async () => {
        await window.leaflogue.library.deleteHighlight({ bookId, id: highlight.id, expectedRevision: highlight.revision });
        announceAnnotationsChanged();
      },
      failed: "That highlight changed elsewhere, so it wasn't removed.",
    });
  }
  async function noteActiveHighlight() {
    if (!activeHighlight || !note.trim() || savingHighlight) return;
    setSavingHighlight(true);
    try {
      await window.leaflogue.library.createNote({ bookId, highlightId: activeHighlight.id, markdown: note.trim() });
      setActiveHighlight(undefined); setNote(""); announceAnnotationsChanged();
    } catch { setError("The reflection could not be saved. Your draft has been kept."); }
    finally { setSavingHighlight(false); }
  }
  const activePassage = contents?.highlights.find((highlight) => highlight.id === activeHighlight?.id);
  useEffect(() => {
    if (activeHighlight?.keyboard) { keyboardHighlight.current = true; if (!activeHighlight.note) highlightActions.current?.focus(); return; }
    if (!activeHighlight && keyboardHighlight.current) { keyboardHighlight.current = false; if (!optionsOpen) frame.current?.focus(); }
  }, [activeHighlight, optionsOpen]);
  /** Keyboard route to a saved highlight: show its page, then open its actions. */
  function openHighlight(id: HighlightId) {
    const match = placed.find((item) => item.highlight.id === id);
    if (!match) return;
    setOptionsOpen(false);
    const range = goTo.current(match.location.chapter, (doc) => readerLocationRange(doc, match.location));
    if (!range) return;
    const rect = range.getBoundingClientRect(); const bounds = frame.current?.getBoundingClientRect();
    setSelected(undefined); setNote("");
    setActiveHighlight({ id, keyboard: true, left: (bounds?.left ?? 0) + rect.left, top: (bounds?.top ?? 0) + rect.bottom + 8, above: (bounds?.top ?? 0) + rect.top });
  }
  async function unlink() {
    const calibreLinked = book?.calibre ?? openFailure?.calibre ?? false;
    const message = `This removes the link to this book file on this device, along with your reading position, bookmarks and reviewed highlight locations for it${calibreLinked ? ", and its Calibre link" : ""}. Your original file, the book, its highlights and notes stay in place.`;
    if (!window.leaflogue.reader?.unlink || !await confirm({ title: "Unlink this book file?", message, confirmLabel: "Unlink file" })) return;
    try { await window.leaflogue.reader.unlink(bookId); setBook(undefined); setOpenFailure(undefined); setError(""); setOptionsOpen(false); setActiveHighlight(undefined); setNoteMarkers([]); }
    catch { setError("The book file link could not be removed."); }
  }
  /** Find a moved file. The same edition relinks silently; another edition needs the reader's agreement. */
  async function locate() {
    const epub = window.leaflogue.reader;
    if (!epub?.relocate) return;
    setBusy(true); setError("");
    try {
      let result = await epub.relocate(bookId);
      if (result.status === "different-edition") {
        if (!await confirm({ title: "Link a different edition?", message: "This looks like a different edition; your place and highlight locations may shift. Bookmarks that are not in this file are removed.", confirmLabel: "Link this file" })) return;
        result = await epub.relocate(bookId, true);
      }
      if (result.status === "relinked") {
        anchor.current = result.document.position; setBook(result.document); setChapter(result.document.position.chapter);
        setOpenFailure(undefined); setOpened(true); setSaved("Book file found");
      }
    } catch (failure) { setError(`The book file could not be linked. ${describeOpenFailure(failure).detail}`); }
    finally { setBusy(false); }
  }
  async function attach() {
    setBusy(true); setError("");
    try { const next = await window.leaflogue.reader!.attach(bookId); if (next) { anchor.current = next.position; setBook(next); setChapter(0); setOpened(true); } }
    catch (failure) { setError(describeOpenFailure(failure).detail || "The book file could not be linked."); } finally { setBusy(false); }
  }
  // The reader's shortcuts, only while its pages are on screen.
  const reading = () => Boolean(opened && book && active && viewport.current?.clientWidth && !viewport.current.closest("[hidden]"));
  useShortcut("reader.bookmark", () => (reading() ? bookmarkHere() : false), LAYER.panel);
  useShortcut("reader.keep", () => {
    if (!reading() || !selected || contents?.book.archived) return false;
    void createHighlight();
  }, LAYER.panel);
  // ⌘F finds in this book while the reader has the keyboard; elsewhere it searches the page.
  useShortcut("search.page", () => {
    if (!reading() || !readerSection.current?.contains(document.activeElement)) return false;
    setOptionsTab("Book");
    if (optionsOpen) { findField.current?.focus(); findField.current?.select(); return; }
    findRequested.current = true;
    setOptionsOpen(true);
  }, LAYER.panel);
  if (!window.leaflogue.reader) return null;
  return <section ref={readerSection} tabIndex={book ? 0 : undefined} data-focus-region="" className={styles.reader} aria-label={book?.format === "article" ? "Local article reader" : book?.format === "pdf" ? "Local PDF reader" : "Local EPUB reader"}>
    {confirmDialog}
    {!book && openFailure && <div role="group" aria-label="Book file problem" className={styles.failure}>
      <InlineError>{openFailure.kind === "unknown" ? "This book file could not be opened." : FAILURES[openFailure.kind]}</InlineError>
      <p className="ll-muted">{openFailure.calibre ? "Reconnect it from Calibre to keep reading, or unlink it and link the book again." : "Locate the file to keep reading. If it is the same edition, your place, bookmarks and highlight locations are kept."}</p>
      <div className={styles.pageActions}>
        {openFailure.calibre ? window.leaflogue.calibre && <button className="ll-button" onClick={() => setCalibreOpen(true)}>Reconnect from Calibre</button> : window.leaflogue.reader.relocate && <button className="ll-button" disabled={busy} onClick={() => void locate()}>Locate file…</button>}
        {window.leaflogue.reader.unlink && <button className="ll-button-secondary" disabled={busy} onClick={() => void unlink()}>Unlink book file</button>}
      </div>
      {openFailure.detail && <details className={styles.readerTools}><summary>Technical details</summary><p className="ll-muted">{openFailure.detail}</p></details>}
    </div>}
    {!book && !openFailure && <><p className="ll-muted">{target ? "Link a book file to find this highlight in its original context." : "Link an EPUB or PDF to read it here."} The file stays in its original location.</p><button className="ll-button-secondary" disabled={busy} onClick={attach}>{busy ? "Checking for book file…" : "Attach book file"}</button>{window.leaflogue.calibre && <button className="ll-button-secondary" onClick={() => setCalibreOpen(true)}>Link from Calibre</button>}<p className="ll-muted">Book files are not included in library backups.</p></>}
    {book?.source && <p className="ll-muted">Captured {new Date(book.source.capturedAt).toLocaleDateString()} from {new URL(book.source.url).hostname}. Full article text stays on this computer. <button className="ll-text-button" onClick={() => void window.leaflogue.system.openExternal(book.source!.url)}>Open source website</button></p>}
    {book && !embedded && <button className="ll-button-secondary" onClick={() => setOpened(!opened)}>{opened ? "Close reader" : book.format === "article" ? "Read article" : book.format === "pdf" ? "Read PDF" : "Read EPUB"}</button>}
    {calibreOpen && <div className={styles.overlay}><div role="dialog" aria-label="Calibre library" className={styles.options} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setCalibreOpen(false); } }}><CalibrePicker bookId={bookId} title={contents?.book.title ?? ""} onClose={() => setCalibreOpen(false)} onLinked={(next) => { anchor.current = next.position; setBook(next); setChapter(next.position.chapter); setCalibreOpen(false); setOptionsOpen(false); setOpened(true); setError(""); setOpenFailure(undefined); }} /></div></div>}
    {opened && book && <>
      <div className={styles.viewport} ref={viewport} style={{ background: preferences.surround === "app" ? "var(--ui-bg)" : readerPaper }} role="region" aria-label="Book pages" onContextMenu={(event) => { event.preventDefault(); menu.current(event.clientX, event.clientY); }}>
        <iframe ref={frame} className={styles.frame} title={book.format === "article" ? "Article pages" : book.format === "pdf" ? "PDF pages" : "EPUB pages"} sandbox="allow-same-origin" srcDoc={source} onLoad={() => setLoaded((value) => value + 1)} />
      </div>
      {!optionsOpen && !calibreOpen && active && noteMarkers.map((marker) => <button key={marker.id} className={styles.noteMarker} aria-label={marker.label} title={marker.label} style={{ left: marker.left, top: marker.top }} onClick={() => { setSelected(undefined); setActiveHighlight({ id: marker.id, left: marker.left, top: marker.top }); }}><Icon name="note-paper" size={15} aria-hidden="true" /></button>)}
      {/* A saved highlight's menu is laid out as a selection's: colours, then the same actions in the same order. */}
      {activeHighlight && activePassage && !optionsOpen && <div ref={highlightActions} tabIndex={-1} data-reader-selection role="dialog" aria-label="Saved highlight actions" className={styles.selection} style={{ left: activeHighlight.left, top: activeHighlight.top }}
        onMouseEnter={() => clearTimeout(hoverTimer.current)}
        onMouseLeave={() => { if (activeHighlight.hover && !activeHighlight.note) { clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setActiveHighlight((value) => value?.hover && !value.note ? undefined : value), 400); } }}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setActiveHighlight(undefined); } }}>
        {activeHighlight.note ? <><label className="ll-label">Reflection<textarea autoFocus className="ll-field" rows={3} maxLength={10000} value={note} onChange={(event) => setNote(event.target.value)} /></label><button className="ll-button" disabled={savingHighlight || !note.trim()} onClick={() => void noteActiveHighlight()}>Save reflection</button><button className="ll-button-secondary" onClick={() => setActiveHighlight(undefined)}>Cancel</button></> : <>
          {!contents?.book.archived && <HighlightSwatches current={highlightColour(activePassage)} palette={swatches} label="Highlight colour" busy={savingHighlight} onChoose={(colour) => { setLastColour(colour); void updateHighlightColour(activePassage, colour).catch(() => setError("The colour could not be saved. Refresh and try again.")); }} />}
          {!contents?.book.archived && <button className="ll-button-secondary" onClick={() => { setNote(""); setActiveHighlight((value) => value ? { ...value, note: true, hover: false } : value); }}>Add reflection</button>}
          {onExplain && <button className="ll-button-secondary" onClick={() => { clearSelection(); onExplain(activePassage, contents?.book.archived ?? false); }}>Explain</button>}
          {isDictionaryWord(activePassage.text) && <button className="ll-button-secondary" onClick={() => { window.dispatchEvent(new CustomEvent("leaflogue:reader-define", { detail: activePassage.text })); setActiveHighlight(undefined); }}>Define</button>}
          {onOpenInBook && <button className="ll-button-secondary" onClick={() => { onOpenInBook(activePassage.id); setActiveHighlight(undefined); }}>Open in book</button>}
          {!contents?.book.archived && <button className="ll-button-secondary" onClick={removeActiveHighlight}>Remove highlight</button>}
          {activePassage.notes.length > 0 && <div className={styles.activeNotes}>{activePassage.notes.map((note) => <MarkdownText key={note.id} text={note.markdown} />)}</div>}
        </>}
      </div>}
      {selected && !optionsOpen && <div ref={selectionActions} data-reader-selection className={styles.selection} role={addingNote ? "dialog" : "toolbar"} aria-label={addingNote ? "Reflection for selected text" : "Selected text actions"} style={{ left: selected.left, top: selected.top }} onMouseDown={(event) => { if (!addingNote) event.preventDefault(); }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); clearSelection(); } }}>
        {addingNote ? <><label className="ll-label">Reflection<textarea autoFocus className="ll-field" rows={3} maxLength={10000} value={note} onChange={(event) => setNote(event.target.value)} /></label><button className="ll-button" disabled={savingHighlight} onClick={() => void createHighlight()}>Save highlight and reflection</button></> : <>
          {/* One press saves the highlight in the colour pressed; no second step to recolour it. */}
          {!contents?.book.archived && <><HighlightSwatches current={lastColour} palette={swatches} label="Highlight in a colour" busy={savingHighlight} onChoose={(colour) => void createHighlight(false, colour)} /><button className="ll-button-secondary" onClick={() => { selectionLocked.current = true; setAddingNote(true); }}>Add reflection</button></>}
          {onExplain && !contents?.book.archived && <button className="ll-button-secondary" disabled={savingHighlight} onClick={() => void createHighlight(true)}>Save &amp; explain</button>}
          {isDictionaryWord(selected.text) && <button className="ll-button-secondary" onClick={() => { window.dispatchEvent(new CustomEvent("leaflogue:reader-define", { detail: selected.text })); clearSelection(); }}>Define</button>}
        </>}
        {addingNote && <button className="ll-button-secondary" disabled={savingHighlight} onClick={clearSelection}>Cancel</button>}
      </div>}
      {optionsOpen && !calibreOpen && <div className={styles.overlay} onClick={(event) => { if (event.target === event.currentTarget) setOptionsOpen(false); }}>
        <div ref={options} role="dialog" aria-label="Reader options" tabIndex={-1} className={styles.options} onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOptionsOpen(false); frame.current?.focus(); }
          if (event.key === "Tab") {
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea,summary,a[href],[tabindex="0"]')).filter((node) => node.getClientRects().length > 0);
            const first = controls[0]; const last = controls.at(-1);
            if (first && last && (event.target === event.currentTarget || (event.shiftKey ? event.target === first : event.target === last))) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
          }
        }}>
          <div className={styles.optionHeading}><div><p className="ui-label">Reader</p><h2>{contents?.book.title ?? "Reading"}</h2></div><button className="ll-icon-button" aria-label="Close reader options" onClick={() => { setOptionsOpen(false); frame.current?.focus(); }}><Icon name="close" size={17} aria-hidden="true" /></button></div>
          <div role="tablist" aria-label="Reader settings" className={styles.preferenceTabs}>{READER_TABS.map((tab) => <button key={tab} id={`reader-tab-${tab}`} role="tab" aria-selected={optionsTab === tab} aria-controls="reader-preferences-panel" tabIndex={optionsTab === tab ? 0 : -1} onClick={() => setOptionsTab(tab)} onKeyDown={(event) => {
            const index = READER_TABS.indexOf(tab);
            const next = event.key === "ArrowRight" ? (index + 1) % READER_TABS.length : event.key === "ArrowLeft" ? (index + READER_TABS.length - 1) % READER_TABS.length : event.key === "Home" ? 0 : event.key === "End" ? READER_TABS.length - 1 : -1;
            if (next < 0) return; event.preventDefault(); setOptionsTab(READER_TABS[next]!); document.getElementById(`reader-tab-${READER_TABS[next]}`)?.focus();
          }}>{tab}</button>)}</div>
          <div role="tabpanel" id="reader-preferences-panel" aria-labelledby={`reader-tab-${optionsTab}`} className={styles.preferencePanel}>
          <ReaderPreferenceControls tab={optionsTab} pdf={book.format === "pdf"} preferences={preferences} onChange={updatePreferences} override={override} onOverride={setOverride} savedBookSettings={savedBookSettings} onForgetBookSettings={forgetBookSettings} presets={presets} onSavePreset={savePreset} onRemovePreset={removePreset} />
          <div hidden={optionsTab !== "Book"} className={styles.bookTab}>
          <section className={styles.whereabouts} aria-label="Where you are">
            <span className="ui-label">Now reading</span>
            <strong>{sectionTitle(book, chapter) || `Section ${chapter + 1}`}</strong>
            <div className={styles.progress}><span>Page {page + 1} of {count}</span><span>{Math.round((page + 1) / count * 100)}%</span></div>
            <progress className={styles.progressBar} value={page + 1} max={count} aria-label="Reading progress" />
          </section>
          <div className={styles.goTo}>
            <label className={styles.field}><span className="ui-label">Go to</span><Select aria-label="Chapter" value={String(book.toc ? tocAt(book.toc, chapter) : chapter)} onValueChange={(value) => { jump.current(book.toc ? book.toc[Number(value)]!.chapter : Number(value)); setOptionsOpen(false); }}>{book.toc ? book.toc.map((item, index) => <SelectItem value={String(index)} key={index}>{"\u2003".repeat(item.depth)}{item.title}</SelectItem>) : book.chapters.map((item, index) => <SelectItem value={String(index)} key={item.id}>{index + 1}. {item.title}</SelectItem>)}</Select></label>
            <label className={styles.field}><span className="ui-label">Find in this book</span><input ref={findField} className="ll-field" type="search" aria-label="Search this book" placeholder="A word or phrase" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} /></label>
            {query.trim() && <p role="status" className="ll-muted">{results.length === 100 ? "First 100 matches — narrow your search for more" : results.length === 1 ? "1 match" : `${results.length} matches`}</p>}
            {query.trim() && results.length > 0 && <ol className={styles.locationList}>{results.map((result) => <li key={`${result.chapter}:${result.paragraph}:${result.offset}`}><button className="ll-button-secondary" onClick={() => visit(result, result.length)}><strong>{book.chapters[result.chapter]?.title}</strong><span>{result.excerpt}</span></button></li>)}</ol>}
            {book.format === "pdf" && <><label className="ll-label">Zoom<Select aria-label="PDF zoom" value={pdfZoom} onValueChange={setPdfZoom}><SelectItem value="page">Fit page</SelectItem><SelectItem value="width">Fit width</SelectItem>{[100, 150, 200].map((value) => <SelectItem key={value} value={String(value)}>{value}%</SelectItem>)}</Select></label><p className="ll-muted">PDF pages keep their original layout.</p></>}
          </div>
          <details className={styles.readerTools}>
            <summary><span>Bookmarks</span><span className={styles.count}>{bookmarks.length}</span></summary>
            <div className={styles.toolBody}>
            <p className="ll-muted">Saved on this device for this edition.</p>
            <button className="ll-button-secondary" disabled={savingBookmark || bookmarks.length >= 500} onClick={bookmarkHere}>Bookmark this page</button>
            <ol className={styles.locationList}>{bookmarks.map((item, index) => <li key={`${item.chapter}:${item.paragraph}:${item.offset ?? 0}`}><button className="ll-button-secondary" onClick={() => visit(item)}><strong>{book.chapters[item.chapter]?.title}</strong><span>{(book.chapters[item.chapter] && chapterParagraphs(book.chapters[item.chapter]!))?.[item.paragraph]?.slice(item.offset ?? 0, (item.offset ?? 0) + 100)}</span></button><button className="ll-button-secondary" disabled={savingBookmark} aria-label={`Remove bookmark ${index + 1}`} onClick={() => void updateBookmarks({ remove: item })}>Remove</button></li>)}</ol>
            </div>
          </details>
          <details className={styles.readerTools}>
            <summary><span>Highlights in this book</span><span className={styles.count}>{matchStatus.matched}</span></summary>
            <div className={styles.toolBody}>
            {matchStatus.matched ? <p className="ll-muted">Choose one to go to it and open its actions.</p> : <p className="ll-muted">No saved highlights are shown in this book yet.</p>}
            <ol className={styles.locationList} aria-label="Highlights in this book">{shownHighlights.map((highlight) => <li key={highlight.id}><button className="ll-button-secondary" onClick={() => openHighlight(highlight.id)}><span>{highlight.text.length > 140 ? `${highlight.text.slice(0, 140)}…` : highlight.text}</span>{highlight.notes.length > 0 && <small>{highlight.notes.length} reflection{highlight.notes.length === 1 ? "" : "s"}</small>}</button></li>)}</ol>
            </div>
          </details>
          <section className={styles.fileSection} aria-labelledby="reader-file-heading">
            <h3 id="reader-file-heading" className="ui-label">This edition</h3>
            <DestinationActions destination={() => href.reader(bookId, { sha256: book.sha256, ...anchor.current })} />
          <a href={href.book(bookId)}>Return to book and quotes</a>
          <p className="ll-muted">{matchStatus.matched} {matchStatus.matched === 1 ? "highlight" : "highlights"} shown{matchStatus.unmatched ? ` · ${matchStatus.unmatched} could not be matched to this edition` : ""}</p>
            <details className={styles.readerTools}>
              <summary><span>Review highlight locations</span></summary>
              <div className={styles.toolBody}>
              <p className="ll-muted">Choose a passage and confirm where it belongs. Your imported text, source location and reflections stay unchanged. Reviews stay on this device.</p>
            <ol className={styles.locationList}>{(contents?.highlights ?? []).map((highlight) => <li key={highlight.id}><button className="ll-button-secondary" onClick={() => {
              const doc = annotationDocument(book, frame.current);
              if (doc) setReview({ id: highlight.id, candidates: readerHighlightCandidates(doc, book, highlight.text) });
            }}><span>{highlight.text.slice(0, 140)}</span>{localAnchors[highlight.id] && <small>Location reviewed</small>}</button></li>)}</ol>
            {review && <div role="group" aria-label="Matching locations">
              <p role="status">{review.candidates.length === 100 ? "First 100 locations" : `${review.candidates.length} matching locations`}</p>
              {!review.candidates.length && <p className="ll-muted">No exact text match in this edition, allowing whitespace and quotation-mark differences. Your passage is kept in the library.</p>}
              <ol className={styles.locationList}>{review.candidates.map((candidate) => <li key={candidate.location}><div><strong>{book.chapters[candidate.chapter]?.title}</strong><p>{candidate.excerpt}</p><button className="ll-button-secondary" onClick={() => { const location = parseReaderLocation(candidate.location); if (location) goTo.current(location.chapter, (doc) => readerLocationRange(doc, location)); setOptionsOpen(false); }}>Preview location</button><button className="ll-button-secondary" disabled={savingAnchor} onClick={() => void saveReviewedLocation(review.id, candidate.location)}>Use this location</button></div></li>)}</ol>
              {localAnchors[review.id] && <button className="ll-button-secondary" disabled={savingAnchor} onClick={() => void saveReviewedLocation(review.id, null)}>Reset reviewed location</button>}
            </div>}
              </div>
            </details>
            {(window.leaflogue.calibre || window.leaflogue.reader?.unlink) && <div className={styles.fileActions}>
              {window.leaflogue.calibre && <button className="ll-button-secondary" onClick={() => setCalibreOpen(true)}>Manage Calibre link</button>}
              {window.leaflogue.reader?.unlink && <button className="ll-button-secondary" onClick={() => void unlink()}>Unlink book file</button>}
            </div>}
          </section>
          <details className={styles.shortcuts}><summary>Keyboard shortcuts</summary><dl><dt>Next page</dt><dd>→ / Space / Page Down</dd><dt>Previous page</dt><dd>← / Shift+Space / Page Up</dd><dt>Reader options</dt><dd>Shift+F10</dd></dl></details>
          </div></div>
        </div>
      </div>}
      {(preferences.progress || preferences.chapter || preferences.clock) && <div className={styles.readingInfo} aria-label="Reading information">
        {preferences.chapter && <span>{sectionTitle(book, chapter)}</span>}
        {preferences.progress && <span>{page + 1} / {count} · {Math.round((page + 1) / count * 100)}%</span>}
        {preferences.clock && <time>{clock.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>}
      </div>}
      <span className="sr-only" role="status">Page {page + 1} of {count}. {saved}</span>
    </>}
  </section>;
}
