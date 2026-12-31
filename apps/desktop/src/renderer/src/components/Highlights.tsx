import { useLibraryVersion } from "../library-changes";
import { HighlightColourDot, HighlightColourItems, useHighlightColourChoice } from "./HighlightColourPicker";
import { useQuotePin } from "./quote-pins";
import { useHighlightPalette, highlightColour } from "./highlight-colours";
import { useContextActions } from "./ContextPanel";

import { Icon, Menu, MenuItem, MenuSeparator, MenuSub } from "@leaflogue/ui";

import { Select, SelectItem } from "@leaflogue/ui";
import { memo, useCallback, useContext, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type RefObject, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ArrowDownWideNarrow, BookOpen, CalendarDays, Filter, Globe, History, MoreHorizontal, AddToThread, Palette, Pencil, Pin, Plus, Rows3, Search, StickyNote, Tags, Trash2 } from "../components/icons";
import { WORK_MEDIA, type BookId, type HighlightId, type HighlightListEntry, type HighlightQuery, type ReflectionListEntry, type ReflectionQuery, type ResolvedCoverImage, type Tag, type TagId, type Work, type WorkMedium } from "@leaflogue/contracts";
import { SlideMarker, TitleRow } from "@leaflogue/ui";
import { useQuotePlace } from "./quote-place";
import { findSourceCue, getWorkAdapter, textSourceKind } from "@leaflogue/domain";
import { listAllWorks } from "./works-list";
import { useRestoredScroll, useSessionState } from "./session-state";
import { useNearScreen } from "./near-screen";
import { keepUnchanged } from "./keep-unchanged";
import { useSearchMarks } from "./search-marks";
import { href, navigate } from "../router";
import { useAppStateContribution } from "../app-state";
import { aiAvailable } from "../palette/actions";
import { useCommands } from "../palette/commands";
import { scheduleDelete } from "./undo";
import { DatePicker } from "./DatePicker";
import { Cover, Dialog, Empty, FilterToggle, ImportTrigger, InlineError, Loading, MEDIUM_ICON, PassageText } from "./shared";
import styles from "./knowledge.module.css";
import { CardsSkeleton, TabsSkeleton } from "./skeletons";
import sheet from "./highlights.module.css";
import { HighlightForm, NoteCard, NoteForm } from "./PassageForms";
import { HighlightTags, HighlightThreads, ImportedOriginal, PassageContext } from "./PassageActions";
import { PublishPassage } from "./PublishPassage";
import { announceAnnotationsChanged } from "./annotations-changed";

const PAGE_SIZE = 20;

/** A click on a Writing or thread card opens it, unless it selected text or hit a control inside the card. */
export function opensFromCard(event: ReactMouseEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.button !== 0 || !window.getSelection()?.isCollapsed) return false;
  // A dialog or menu the card opened sits in a portal; React still bubbles its clicks here.
  if (!event.currentTarget.contains(event.target as Node)) return false;
  return !(event.target as Element).closest("a, button, input, select, textarea, summary, [role='button'], [role='menuitem']");
}

/**
 * Where a quote can be seen in context, named for its button: a book's
 * reader, or the lyrics or transcript a song, film or episode keeps.
 * Undefined where there is none, such as a game or a web page without a reader.
 */
function inContextLabel(passage: HighlightListEntry, workspace: ReturnType<typeof useContextActions>): string | undefined {
  if (!workspace) return undefined;
  if (!passage.medium) return window.leaflogue.reader ? "Read in context" : undefined;
  return textSourceKind(passage.medium) && window.leaflogue.sources ? `Show in ${getWorkAdapter(passage.medium).source.label.toLocaleLowerCase()}` : undefined;
}

/**
 * Opening a quote from Writing brings its context alongside when there is
 * some to show: a book whose file is linked opens at the passage, and a
 * song, film or episode opens its lyrics or transcript at the quote's line
 * only when that line is there to find. Anything else leaves the panel shut.
 */
async function openLinkedBook(passage: HighlightListEntry, workspace: ReturnType<typeof useContextActions>): Promise<void> {
  if (!workspace || !inContextLabel(passage, workspace)) return;
  if (passage.medium) {
    const source = await window.leaflogue.sources!.get(passage.bookId).catch(() => undefined);
    if (source && findSourceCue(source.cues, passage) !== undefined) workspace.showPassage(passage);
    return;
  }
  if (!window.leaflogue.reader) return;
  try {
    if (await window.leaflogue.reader.open(passage.bookId)) workspace.showPassage(passage);
  } catch {
    // A link that no longer resolves: the panel says what's wrong and how to relink.
    workspace.showPassage(passage);
  }
}

/**
 * `refreshList` re-reads this list only. Forms and note cards announce their own
 * change with `leaflogue:annotations-changed`, so announcing it again from the
 * list would make every listener (the book page, the reader) refresh twice.
 */
// Memoised: focusing one card, or loading the next page, leaves the others as they are.
/** A strip's date, short: the year only when it isn't this one. The full date is its tooltip. */
export function StripDate({ at }: { readonly at: number }) {
  const date = new Date(at);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleDateString(undefined, { dateStyle: "long" })}>
      {date.toLocaleDateString(undefined, thisYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })}
    </time>
  );
}

const Annotation = memo(function Annotation(props: Omit<AnnotationProps, "cardRef" | "restedHeight">) {
  const { highlight, focused = false, active = false } = props;
  // The one in hand stays whole: a link scrolls to it, and the palette acts on it from anywhere on the page.
  const { near, height, ref } = useNearScreen(focused || active);
  if (near) return <AnnotationCard {...props} cardRef={ref} restedHeight={height} />;
  // Its words stay on the page, for the browser's own find and for a fast scroll to land on.
  return (
    <article id={`highlight-${highlight.id}`} ref={ref} className={styles.annotation} data-resting="" style={{ height }} aria-label={cardLabel(highlight)}>
      <blockquote className={styles.quote}>{highlight.text}</blockquote>
    </article>
  );
});

const cardLabel = (highlight: HighlightListEntry) => `${highlight.medium ? "Quote" : "Highlight"} from ${highlight.bookTitle}`;

interface AnnotationProps {
  readonly cardRef: (element: HTMLElement | null) => (() => void) | undefined;
  /** How tall it was before it rested, 0 if it hasn't: a new element starts from the usual card's height, which would move the page. */
  readonly restedHeight: number;
  readonly highlight: HighlightListEntry;
  /** The passage the reader last focused or a link opened: the palette's "this passage". */
  readonly active?: boolean;
  readonly showBook: boolean;
  /** On a show's or album's page, the episode or song this quote is kept on ("S1·E2 · Title"). */
  readonly place?: string;
  /** The quote's work, for its cover beside the title where every work is mixed. */
  readonly work?: Work;
  readonly focused?: boolean;
  readonly refreshList: () => Promise<void>;
}

function AnnotationCard({ cardRef, restedHeight, highlight, showBook, place, work, focused = false, active = false, refreshList }: AnnotationProps) {
  const contextWorkspace = useContextActions();
  const palette = useHighlightPalette();
  const highlightInk = palette[highlightColour(highlight)].ink;
  // Where works are mixed, each card takes a wash of its own work's artwork.
  const [art, setArt] = useState<ResolvedCoverImage>();
  const { tags, reload, readOnly, aiEnabled, setActiveId } = useContext(PassageContext);
  const publishing = window.leaflogue.publishing;
  const pin = useQuotePin(highlight);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [deleted, setDeleted] = useState(false);
  // The ⋯ menu's rows open dialogs whose own buttons stay out of sight; closing one returns to ⋯.
  const more = useRef<HTMLButtonElement>(null);
  const tagsTrigger = useRef<HTMLButtonElement>(null);
  const noteTrigger = useRef<HTMLButtonElement>(null);
  const publishTrigger = useRef<HTMLButtonElement>(null);
  const originalTrigger = useRef<HTMLButtonElement>(null);
  const explain = () => contextWorkspace?.showAssistant({ highlight, reload, readOnly });
  const excerpt = highlight.text.length > 70 ? `${highlight.text.slice(0, 70).trimEnd()}…` : highlight.text;
  // The passage in hand offers its actions in the palette.
  useCommands(active && !readOnly && !deleted && !editing ? [
    ...(aiEnabled ? [{ id: "passage.explain", title: "Explain this passage", subtitle: excerpt, icon: "explain" as const, keywords: "ai companion reading", ai: true, run: explain }] : []),
    { id: "passage.add-note", title: "Add a reflection to this passage", subtitle: excerpt, icon: "note-paper" as const, run: () => noteTrigger.current?.click() },
    { id: "passage.edit", title: "Edit this passage", subtitle: excerpt, icon: "edit" as const, run: () => setEditing(true) },
  ] : []);

  function remove() {
    setError("");
    scheduleDelete({
      message: highlight.notes.length ? "Quote and its reflections deleted" : "Quote deleted",
      hide: () => setDeleted(true),
      restore: () => setDeleted(false),
      commit: async () => {
        await window.leaflogue.library.deleteHighlight({ id: highlight.id, bookId: highlight.bookId, expectedRevision: highlight.revision });
        await reload().catch(() => undefined);
      },
      failed: "That quote changed elsewhere, so it wasn't deleted.",
    });
  }

  const tagNames = highlight.tagIds.map((id) => tags.find((tag) => tag.id === id)).filter((tag): tag is Tag => tag !== undefined);
  // A book opens at the passage when its file is linked; a song, film or episode at its line in the lyrics or transcript.
  const openQuote = async () => {
    if (!inContext || deleted || !window.getSelection()?.isCollapsed) return;
    if (highlight.medium) { contextWorkspace?.showPassage(highlight); return; }
    try {
      if (await window.leaflogue.reader?.open(highlight.bookId)) contextWorkspace?.showPassage(highlight);
    } catch {
      setError("The linked book file could not be opened. Use Read in context to review its link.");
    }
  };
  const inContext = inContextLabel(highlight, contextWorkspace);
  const quotePlace = useQuotePlace(highlight);
  // The dot and the ⋯ menu both change the colour; one choice keeps them in step.
  const colour = useHighlightColourChoice(highlight, refreshList, setError);
  const editable = !readOnly;
  // On Writing a click on the card opens the work's page at the quote; its strip keeps the same actions as there.
  const page = href.page({ id: highlight.bookId, medium: highlight.medium ?? "book" }, { highlightId: highlight.id });
  const openFromWriting = () => {
    navigate(page);
    void openLinkedBook(highlight, contextWorkspace);
  };
  // Waiting out its Undo: off the page until the delete is sent or undone.
  if (deleted) return null;
  return (
    <article
      id={`highlight-${highlight.id}`}
      ref={cardRef}
      className={styles.annotation}
      {...(showBook ? { "data-opens": "", onClick: (event: ReactMouseEvent<HTMLElement>) => { if (opensFromCard(event)) openFromWriting(); } } : {})}
      style={{ "--passage-colour": highlightInk, ...(art?.accent ? { "--tint": art.accent } : {}), ...(restedHeight ? { containIntrinsicSize: `auto ${restedHeight}px` } : {}) } as CSSProperties}
      {...(art?.accent ? { "data-tinted": "" } : {})}
      aria-label={cardLabel(highlight)}
      onFocus={() => setActiveId?.(highlight.id)}
      // The passage a link opened, e.g. from Today's highlight: marked so the eye lands on it.
      {...(focused ? { "data-focused": "", "aria-current": "true" as const, tabIndex: -1 } : {})}
    >
      {/* The source strip: the colour it was kept in, where it came from, and when. */}
      <div className={styles.passageMeta} data-meta="">
        <HighlightColourDot highlight={highlight} {...(showBook || readOnly ? {} : { colour })} />
        {showBook && work && <span className={styles.metaCover} data-thumb="" aria-hidden="true"><Cover book={work} onArt={setArt} /></span>}
        {showBook && <a href={page} onClick={(event) => { event.preventDefault(); openFromWriting(); }}>{highlight.bookTitle}</a>}
        {!showBook && place && <a href={page} data-contained-place="">{place}</a>}
        {quotePlace && <span>{quotePlace}</span>}
        <StripDate at={highlight.sourceCreatedAt ?? highlight.createdAt} />
        {tagNames.length > 0 && <ul className={styles.tagChips} aria-label="Tags">{tagNames.map((tag) => <li key={tag.id}>{tag.name}</li>)}</ul>}
        {/* The way in (its work's page on Writing, its context on the work's page), a thread, and the rest under ⋯. */}
        {(showBook || inContext || editable || aiEnabled) && (
          <span className={styles.stripActions}>
            {showBook && <a className="ll-icon-button" href={page} aria-label={`Open ${highlight.bookTitle} at this quote`} title="Open"
              onClick={(event) => { event.preventDefault(); openFromWriting(); }}><Icon name="open" size={16} /></a>}
            {!showBook && inContext && (
              <button type="button" className="ll-icon-button" aria-label={inContext} title={inContext} onClick={() => contextWorkspace?.showPassage(highlight)}>
                <Icon name="open" size={16} />
              </button>
            )}
            {aiEnabled && <button type="button" className="ll-icon-button" aria-label="Explain this passage" title="Explain this passage" onClick={explain}><Icon name="ask" size={16} /></button>}
            {editable && <>
              <Dialog label="Add to thematic thread" title="Thematic threads" icon={AddToThread} iconOnly>
                {() => <HighlightThreads highlight={highlight} />}
              </Dialog>
              <Menu label="Passage actions" trigger={<button ref={more} type="button" className="ll-icon-button" aria-label="More passage actions" title="More passage actions"><MoreHorizontal size={17} aria-hidden="true" /></button>}>
                {showBook && inContext && <MenuItem asChild onSelect={() => contextWorkspace?.showPassage(highlight)}><button type="button"><BookOpen size={16} aria-hidden="true" />{inContext}</button></MenuItem>}
                <MenuSub label={<><Palette size={16} aria-hidden="true" />Highlight colour</>}><HighlightColourItems colour={colour} /></MenuSub>
                {pin && <MenuItem asChild disabled={pin.pending} onSelect={() => void pin.toggle()}><button type="button"><Pin size={16} aria-hidden="true" />{pin.label}</button></MenuItem>}
                <MenuItem asChild onSelect={() => noteTrigger.current?.click()}><button type="button"><StickyNote size={16} aria-hidden="true" />Add a reflection</button></MenuItem>
                <MenuItem asChild onSelect={() => tagsTrigger.current?.click()}><button type="button"><Tags size={16} aria-hidden="true" />Manage tags</button></MenuItem>
                <MenuItem asChild onSelect={() => setEditing(true)}><button type="button"><Pencil size={16} aria-hidden="true" />Edit quote</button></MenuItem>
                {publishing && <MenuItem asChild onSelect={() => publishTrigger.current?.click()}><button type="button"><Globe size={16} aria-hidden="true" />Publish passage</button></MenuItem>}
                {highlight.imported && <MenuItem asChild onSelect={() => originalTrigger.current?.click()}><button type="button"><History size={16} aria-hidden="true" />View imported original</button></MenuItem>}
                <MenuSeparator />
                <MenuItem asChild onSelect={remove}><button type="button" className={styles.danger}><Trash2 size={16} aria-hidden="true" />Delete highlight</button></MenuItem>
              </Menu>
            </>}
          </span>
        )}
      </div>
      {deleted && !error && <p role="status" className="ll-muted">{highlight.medium ? "Quote" : "Highlight"} deleted.</p>}
      {editing ? (
        <HighlightForm bookId={highlight.bookId} {...(highlight.medium ? { medium: highlight.medium } : {})} highlight={highlight} onClose={() => setEditing(false)} onSaved={refreshList} />
      ) : (
        <div className={styles.record}>
          <div className={styles.passage} data-search-marks="">
            <blockquote className={styles.quote} {...(showBook ? {} : { onClick: () => void openQuote() })}>
              <PassageText text={highlight.text} />
            </blockquote>
            {highlight.notes.map((note) => <NoteCard key={note.id} note={note} readOnly={readOnly || showBook} onSaved={refreshList} />)}
          </div>
        </div>
      )}
      {editable && <>
        <Dialog label="Manage tags" title="Tags for this highlight" triggerClassName={styles.menuDialogTrigger} triggerRef={tagsTrigger} returnFocusTo={more}>
          {() => <HighlightTags highlight={highlight} />}
        </Dialog>
        <Dialog label="Add a reflection" title="Add a reflection" triggerClassName={styles.menuDialogTrigger} triggerRef={noteTrigger} returnFocusTo={more}>
          {(close) => <NoteForm bookId={highlight.bookId} highlightId={highlight.id} onClose={close} onSaved={refreshList} />}
        </Dialog>
        {publishing && (
          <Dialog label="Publish passage" title="Publish this passage" triggerClassName={styles.menuDialogTrigger} triggerRef={publishTrigger} returnFocusTo={more}>
            {(close) => <PublishPassage publishing={publishing} highlight={highlight} onClose={close} />}
          </Dialog>
        )}
        {highlight.imported && (
          <Dialog label="View imported original" title="Imported original" triggerClassName={styles.menuDialogTrigger} triggerRef={originalTrigger} returnFocusTo={more}>
            {(close) => <ImportedOriginal highlight={highlight} onClose={close} />}
          </Dialog>
        )}
      </>}
      <InlineError>{error}</InlineError>
    </article>
  );
}

export interface HighlightFilters {
  readonly search: string;
  readonly source?: "imported" | "manual";
  readonly notes?: "with" | "without";
  readonly tagId?: Tag["id"];
  readonly date?: string;
  readonly dateKind: "created" | "imported";
  readonly sort: "oldest" | "newest" | "updated";
  readonly density: "comfortable" | "compact";
  readonly bookId?: BookId;
  /** Writing's medium tab; one work's page lists its own quotes instead. */
  readonly medium?: WorkMedium | "any";
}

/** One work's quotes read in order, as they come in the work. */
const DEFAULT_FILTERS: HighlightFilters = { search: "", dateKind: "created", sort: "oldest", density: "compact" };
/** Remembered filters are read back only when they still have the shape the page expects. */
function isHighlightFilters(value: unknown): value is HighlightFilters {
  if (typeof value !== "object" || value === null) return false;
  const filters = value as Record<string, unknown>;
  return typeof filters.search === "string" && filters.search.length <= 200 &&
    ["oldest", "newest", "updated"].includes(filters.sort as string) &&
    ["comfortable", "compact"].includes(filters.density as string) &&
    ["created", "imported"].includes(filters.dateKind as string) &&
    (filters.medium === undefined || filters.medium === "any" || (WORK_MEDIA as readonly unknown[]).includes(filters.medium));
}

/** Writing gathers every medium, newest first. */
const WRITING_FILTERS: HighlightFilters = { ...DEFAULT_FILTERS, sort: "newest", medium: "any" };

function localDayBounds(date: string): { readonly dateFrom: number; readonly dateBefore: number } | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (!match) return undefined;
  const start = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { dateFrom: start.getTime(), dateBefore: end.getTime() };
}

/** Reflections Writing gathers at most; past this, a work's own page still has them all. */
const MAX_REFLECTIONS = 1_000;

/** A reflection on a whole work, as a card among the quotes it sits with on Writing. */
function ReflectionCard({ reflection, work, onSaved }: {
  readonly reflection: ReflectionListEntry;
  readonly work?: Work;
  readonly onSaved: () => Promise<void>;
}) {
  const [art, setArt] = useState<ResolvedCoverImage>();
  const page = href.page({ id: reflection.bookId, medium: reflection.medium ?? "book" }, { noteId: reflection.id });
  return (
    <article id={`reflection-${reflection.id}`} className={styles.annotation} aria-label={`Reflection on ${reflection.bookTitle}`} data-reflection="" data-opens=""
      onClick={(event) => { if (opensFromCard(event)) navigate(page); }}
      {...(art?.accent ? { "data-tinted": "", style: { "--tint": art.accent } as CSSProperties } : {})}>
      <div className={styles.passageMeta} data-meta="">
        {work && <span className={styles.metaCover} data-thumb="" aria-hidden="true"><Cover book={work} onArt={setArt} /></span>}
        <a href={page}>{reflection.bookTitle}</a>
        <StripDate at={reflection.createdAt} />
        <a className={styles.stripOpen} href={page} aria-label={`Open ${reflection.bookTitle} at this reflection`} title="Open"><Icon name="open" size={16} /></a>
      </div>
      {/* Edited on its work's page, where it opens. */}
      <NoteCard note={reflection} readOnly onSaved={onSaved} />
    </article>
  );
}

export function HighlightList({
  bookId,
  filters,
  focusHighlightId,
  readOnly = false,
  aiEnabled = false,
  tags,
  version,
  empty,
  works,
  contained,
  onLoaded,
}: {
  readonly bookId?: BookId;
  /** With `bookId`, the works inside it whose quotes are listed too, and each one's place label. */
  readonly contained?: ReadonlyMap<BookId, string>;
  /** Each quote's work, by id, where quotes from many works are mixed. */
  readonly works?: ReadonlyMap<BookId, Work>;
  readonly filters: HighlightFilters;
  readonly focusHighlightId?: HighlightId;
  readonly readOnly?: boolean;
  readonly aiEnabled?: boolean;
  readonly tags: readonly Tag[];
  readonly version?: number;
  /** What an unfiltered empty list shows instead of the book invitation. */
  readonly empty?: ReactNode;
  /** Told once the first page of quotes is on screen, e.g. to put the scroll back. */
  readonly onLoaded?: () => void;
}) {
  const search = useDeferredValue(filters.search.trim());
  // The words the search matched are marked in each passage and reflection it found.
  const listRef = useRef<HTMLDivElement>(null);
  useSearchMarks(listRef, search);
  const [results, setResults] = useState<readonly HighlightListEntry[]>();
  const shown = results !== undefined;
  useEffect(() => { if (shown) onLoaded?.(); }, [shown, onLoaded]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const scrolledTo = useRef("");
  const loaded = useRef(0);
  const [activeId, setActiveId] = useState<HighlightId | undefined>(focusHighlightId);
  // The quote in hand: the one focused or opened, for "this quote" to mean it.
  useAppStateContribution(activeId ? { quoteId: activeId } : undefined);
  const query: HighlightQuery = {
    ...(bookId ?? filters.bookId ? { bookId: bookId ?? filters.bookId } : {}),
    ...(bookId && contained ? { includeContained: true } : {}),
    ...(filters.medium ? { medium: filters.medium } : {}),
    ...(search ? { search } : {}),
    ...(filters.source ? { source: filters.source } : {}),
    ...(filters.notes ? { notes: filters.notes } : {}),
    ...(filters.tagId ? { tagId: filters.tagId } : {}),
    ...(filters.date ? { dateKind: filters.dateKind, ...localDayBounds(filters.date) } : {}),
    sort: search ? "relevance" : filters.sort,
  };
  const queryKey = JSON.stringify(query);
  const filtered = Boolean(filters.search || filters.source || filters.notes || filters.tagId || filters.date);

  // Writing sets reflections on whole works among the quotes, by date. Quote
  // filters (search, tags, source, dates) are about quotes, so reflections step aside.
  const reflectionKey = !bookId && !filtered && filters.sort !== "updated" && window.leaflogue.library.listReflections !== undefined
    ? JSON.stringify({ ...(filters.medium ? { medium: filters.medium } : {}), ...(filters.bookId ? { bookId: filters.bookId } : {}) })
    : "";
  const [reflections, setReflections] = useState<readonly ReflectionListEntry[]>([]);
  const loadReflections = useCallback(async () => {
    const library = window.leaflogue.library;
    if (!reflectionKey || !library.listReflections) { setReflections([]); return; }
    const scope = JSON.parse(reflectionKey) as ReflectionQuery;
    const all: ReflectionListEntry[] = [];
    for (let offset = 0; offset < MAX_REFLECTIONS; offset += 100) {
      const page = await library.listReflections({ ...scope, offset, limit: 100 });
      all.push(...page.entries);
      if (!page.hasMore) break;
    }
    setReflections((existing) => keepUnchanged(existing, all));
  }, [reflectionKey]);
  useEffect(() => { loadReflections().catch(() => setReflections([])); }, [loadReflections, version]);

  const fetchRange = useCallback(async (count: number, wanted: () => boolean) => {
    const parsed = JSON.parse(queryKey) as HighlightQuery;
    const entries: HighlightListEntry[] = [];
    let more = true;
    // One change is announced more than once, each reading the list again: only the last read goes on.
    while (more && entries.length < count && wanted()) {
      const limit = Math.min(100, count - entries.length);
      const page = await window.leaflogue.library.listHighlights({ ...parsed, offset: entries.length, limit });
      entries.push(...page.entries);
      more = page.hasMore;
      if (page.entries.length < limit) break;
    }
    return { entries, more };
  }, [queryKey]);

  const load = useCallback(async (count: number, propagateError = false) => {
    const current = request.current + 1;
    request.current = current;
    setError("");
    try {
      const page = await fetchRange(count, () => request.current === current);
      if (request.current !== current) return;
      loaded.current = page.entries.length;
      setResults((existing) => keepUnchanged(existing, page.entries));
      setHasMore(page.more);
    } catch {
      if (request.current === current) {
        setResults((existing) => existing ?? []);
        setError(propagateError
          ? "Leaflogue could not refresh these passages. Your saved changes were not undone."
          : "Leaflogue could not read these passages. Your library was not changed.");
      }
      if (propagateError) throw new Error("Passage refresh failed");
    }
  }, [fetchRange]);

  useEffect(() => {
    setResults(undefined);
    void load(PAGE_SIZE);
  }, [load]);

  // A changed version means the parent committed a passage elsewhere on the
  // page. Refresh even when nothing was loaded yet: the first passage added to
  // an empty book must replace the empty state. The mount load above already
  // covers the initial version.
  const refreshedVersion = useRef(version);
  useEffect(() => {
    if (version === undefined || version === refreshedVersion.current) return;
    refreshedVersion.current = version;
    void load(Math.max(PAGE_SIZE, loaded.current));
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshList = useCallback(() => load(Math.max(PAGE_SIZE, loaded.current), true), [load]);
  // For changes that nothing else announces, such as deleting a passage or
  // changing its tags: refresh here, then tell the book page and the reader.
  const reload = useCallback(async () => {
    await refreshList();
    announceAnnotationsChanged();
  }, [refreshList]);
  const passageContext = useMemo(() => ({ tags, reload, readOnly, aiEnabled, setActiveId }), [tags, reload, readOnly, aiEnabled]);

  // Appends the next page instead of re-reading everything already shown.
  const loadingMoreRef = useRef(false);
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setError("");
    const current = request.current;
    setLoadingMore(true);
    try {
      const parsed = JSON.parse(queryKey) as HighlightQuery;
      const page = await window.leaflogue.library.listHighlights({ ...parsed, offset: loaded.current, limit: PAGE_SIZE });
      // A refresh or a new filter started meanwhile; its results win.
      if (request.current !== current) return;
      loaded.current += page.entries.length;
      setResults((existing) => {
        const seen = new Set(existing?.map(({ id }) => id));
        return [...(existing ?? []), ...page.entries.filter(({ id }) => !seen.has(id))];
      });
      setHasMore(page.hasMore && page.entries.length > 0);
    } catch {
      if (request.current === current) setError("Leaflogue could not load more passages. Choose Load more highlights to try again.");
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [queryKey]);

  // Load the next page as the end of the list comes into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || error || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) void loadMore();
    }, { rootMargin: "0px 0px 800px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, error, loadMore, results]);

  useEffect(() => {
    if (!focusHighlightId || !results || scrolledTo.current === focusHighlightId) return;
    const article = document.getElementById(`highlight-${focusHighlightId}`);
    if (article) {
      article.scrollIntoView?.({ block: "center" });
      article.focus({ preventScroll: true });
      scrolledTo.current = focusHighlightId;
    } else if (hasMore && !loadingMore && !filters.search && !filters.source && !filters.notes && !filters.tagId && !filters.date) {
      // A daily passage may be beyond the first page of this book.
      void loadMore();
    }
  });

  // A reflection shows once the quotes loaded so far reach its date; all of them once the list ends.
  const newestFirst = filters.sort !== "oldest";
  const dated = (quote: HighlightListEntry) => quote.sourceCreatedAt ?? quote.createdAt;
  const edge = results?.length ? dated(results.at(-1)!) : undefined;
  const shownReflections = reflectionKey ? reflections.filter((reflection) =>
    !hasMore || edge === undefined || (newestFirst ? reflection.createdAt >= edge : reflection.createdAt <= edge)) : [];
  type Item = { readonly kind: "quote"; readonly at: number; readonly quote: HighlightListEntry } | { readonly kind: "reflection"; readonly at: number; readonly reflection: ReflectionListEntry };
  const items: Item[] = [
    ...(results ?? []).map((quote) => ({ kind: "quote" as const, at: dated(quote), quote })),
    ...shownReflections.map((reflection) => ({ kind: "reflection" as const, at: reflection.createdAt, reflection })),
  ];
  if (shownReflections.length > 0) items.sort((a, b) => newestFirst ? b.at - a.at : a.at - b.at);
  return (
    <PassageContext.Provider value={passageContext}>
      <div ref={listRef} className={filters.density === "compact" ? styles.compactHighlights : undefined} aria-busy={results === undefined || filters.search.trim() !== search}>
        {search && <p className="sr-only" role="status">Search results are sorted by relevance</p>}
        <InlineError>{error}</InlineError>
        {results === undefined ? (
          <CardsSkeleton showWork={!bookId} count={bookId ? 2 : 6} />
        ) : (
          <>
            {items.length === 0 && !error && !filtered && empty}
            {items.length === 0 && !error && (filtered || !empty) && (
              <Empty title={filtered ? "No matching passages" : "No highlights yet"} level="h3">
                <p className="ll-muted">
                  {filtered
                    ? "Try another word from a quote or reflection, or clear your filters."
                    : bookId
                      ? "Keep a passage from this book with Add quote, or import annotations from your reader."
                      : "Open a book to add your first passage, or import annotations from your reader."}
                </p>
                {!filtered && (bookId
                  ? <ImportTrigger className="ll-text-button">Import highlights</ImportTrigger>
                  : <a className="ll-text-button" href={href.library()}>Go to your library</a>)}
              </Empty>
            )}
            {items.length > 0 && (
              <div className={styles.passageList} data-passages="">
                {items.map((item) => item.kind === "quote"
                  ? <Annotation key={item.quote.id} highlight={item.quote} showBook={!bookId}
                    {...(bookId && item.quote.bookId !== bookId ? { place: contained?.get(item.quote.bookId) ?? item.quote.bookTitle } : {})} {...(works?.get(item.quote.bookId) ? { work: works.get(item.quote.bookId)! } : {})} focused={item.quote.id === focusHighlightId} active={item.quote.id === activeId} refreshList={refreshList} />
                  : <ReflectionCard key={item.reflection.id} reflection={item.reflection} {...(works?.get(item.reflection.bookId) ? { work: works.get(item.reflection.bookId)! } : {})} onSaved={loadReflections} />)}
              </div>
            )}
            {hasMore && (
              <div className={styles.loadMore} ref={sentinel}>
                {/* More loads as the end comes into view; the button is only for when that can't happen or just failed. */}
                {loadingMore ? <p className="ll-muted" role="status">Loading more…</p>
                  : (error || typeof IntersectionObserver === "undefined") && <button className="ll-button-secondary" onClick={() => void loadMore()}>Load more highlights</button>}
              </div>
            )}
          </>
        )}
      </div>
    </PassageContext.Provider>
  );
}

export function HighlightBrowser({
  bookId: fixedBookId,
  focusHighlightId,
  readOnly,
  version,
  initialSearch,
  initialTagId,
  initialBookId,
  empty,
  contained,
  head,
  before,
}: {
  /** With a head (a work page's tabs), the tabs and toolbar sit together in one card above the cards. */
  readonly head?: ReactNode;
  /** Shown between the toolbar and the quotes, such as a work's reflections. */
  readonly before?: ReactNode;
  /** What an unfiltered empty list shows instead of the book invitation. */
  readonly empty?: ReactNode;
  /**
   * With `bookId`, also list the quotes of the works inside it (a show's
   * episodes, an album's songs), each labelled with its place by work id.
   */
  readonly contained?: ReadonlyMap<BookId, string>;
  readonly initialSearch?: string;
  readonly initialTagId?: TagId;
  readonly initialBookId?: BookId;
  readonly bookId?: BookId;
  readonly focusHighlightId?: HighlightId;
  readonly readOnly?: boolean;
  readonly version?: number;
}) {
  const defaults = fixedBookId ? DEFAULT_FILTERS : WRITING_FILTERS;
  // Writing, opened plainly, is where the reader left it. A link's own search, tag or work wins.
  const remembered = !fixedBookId && !initialSearch && !initialTagId && !initialBookId ? "writing" : undefined;
  const [filters, setFilters] = useSessionState<HighlightFilters>(remembered && `${remembered}.filters`, () => ({
    ...defaults,
    ...(initialSearch ? { search: initialSearch } : {}),
    ...(initialTagId ? { tagId: initialTagId } : {}),
    ...(initialBookId && !fixedBookId ? { bookId: initialBookId } : {}),
  }), isHighlightFilters);
  const [books, setBooks] = useState<readonly Work[]>();
  // Back from a work, Writing opens where the reader was, once its quotes are there to scroll to.
  const [listLoaded, setListLoaded] = useState(false);
  const markListLoaded = useCallback(() => setListLoaded(true), []);
  useRestoredScroll(remembered, books !== undefined && listLoaded);
  useAppStateContribution(fixedBookId ? undefined : { filters: { tab: filters.medium ?? "any", search: filters.search, sort: filters.sort } });
  const [tags, setTags] = useState<readonly Tag[]>([]);
  const [aiEnabled, setAiEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void window.leaflogue.organization.listTags().then((next) => active && setTags((current) => keepUnchanged(current, next)), () => undefined);
    // A disabled provider must not leave an AI action visible on a passage.
    void window.leaflogue.ai.describe().then(
      (summary) => active && setAiEnabled(aiAvailable(summary)),
      () => undefined,
    );
    if (!fixedBookId) void listAllWorks().then((next) => active && setBooks((current) => keepUnchanged(current, next)), () => active && setBooks([]));
    return () => { active = false; };
  }, [fixedBookId, version]);
  const change = <K extends keyof HighlightFilters>(key: K, value: HighlightFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const panelId = useId();
  const activeFilters = [!fixedBookId && filters.bookId, filters.source, filters.notes, filters.tagId, filters.date].filter(Boolean).length;
  const changed = filters.search || filters.source || filters.notes || filters.tagId || filters.date ||
    filters.dateKind !== defaults.dateKind || filters.sort !== defaults.sort || filters.density !== defaults.density || (!fixedBookId && filters.bookId);
  // Writing's tabs: every medium with quotes, counted from each work.
  const mediumCounts = WORK_MEDIA
    .map((medium) => [medium, (books ?? []).filter((work) => work.medium === medium).reduce((sum, work) => sum + work.highlightCount, 0)] as const)
    .filter(([medium, count]) => count > 0 || filters.medium === medium);
  const total = mediumCounts.reduce((sum, [, count]) => sum + count, 0);
  const worksById = useMemo(() => books ? new Map(books.map((work) => [work.id, work])) : undefined, [books]);
  const browser = (
    <>
      {/* Held open while the works load, so the toolbar doesn't drop when the tabs arrive. */}
      {!fixedBookId && books === undefined && <TabsSkeleton />}
      {!fixedBookId && mediumCounts.length > 1 && (
        <div className="ui-tabs" role="tablist" aria-label="Medium">
          <SlideMarker />
          {([["any", "All", total], ...mediumCounts.map(([medium, count]) => [medium, getWorkAdapter(medium).plural, count] as const)] as const).map(([value, label, count]) => (
            <button key={value} type="button" role="tab" className="ui-tab" aria-selected={(filters.medium ?? "any") === value}
              onClick={() => setFilters((current) => ({ ...current, medium: value, bookId: undefined }))}>
              <Icon name={value === "any" ? "passages" : MEDIUM_ICON[value]} size={14} />{label} {count.toLocaleString()}
            </button>
          ))}
        </div>
      )}
      <HeadCard head={head}>
      <div className={styles.toolbar}>
        <label className={styles.iconField}>
          <Search size={18} aria-hidden="true" />
          <span className={styles.srOnly}>{fixedBookId ? "Search quotes and reflections on this page" : "Search quotes and reflections"}</span>
          <input data-page-search className="ll-field" type="search" maxLength={200} placeholder="Find a word you kept…" value={filters.search} onChange={(event) => change("search", event.target.value)} />
        </label>
        <label className={`${styles.iconField} ${styles.sortField}`}>
          <ArrowDownWideNarrow size={16} aria-hidden="true" />
          <span className={styles.srOnly}>Sort by</span>
          <Select className="ll-field" value={filters.sort} onValueChange={(value) => change("sort", value as HighlightFilters["sort"])}>
            <SelectItem value="oldest">Oldest</SelectItem>
            <SelectItem value="newest">Newest</SelectItem>
            <SelectItem value="updated">Recently updated</SelectItem>
          </Select>
        </label>
        {/* Words stay in the search field; density and filters are icons beside the sort. */}
        <button type="button" className="ll-button-secondary ll-button-square" aria-label="Compact cards" aria-pressed={filters.density === "compact"}
          title={filters.density === "compact" ? "Compact cards: on" : "Compact cards: off"}
          onClick={() => change("density", filters.density === "compact" ? "comfortable" : "compact")}>
          <Rows3 size={16} aria-hidden="true" />
        </button>
        <FilterToggle iconOnly open={filtersOpen} count={activeFilters} controls={panelId} onToggle={() => setFiltersOpen((open) => !open)} />
        {changed && (
          <button type="button" className="ll-text-button" title="Clear the search and filters" onClick={() => setFilters((current) => ({ ...defaults, medium: current.medium ?? defaults.medium }))}>
            Clear all
          </button>
        )}
        <div id={panelId} className="ll-filter-panel" hidden={!filtersOpen}>
          {!fixedBookId && (
            <label className={styles.iconField}>
              <BookOpen size={18} aria-hidden="true" />
              <span className={styles.srOnly}>Work</span>
              <Select className="ll-field" value={filters.bookId ?? ""} onValueChange={(value) => change("bookId", (value || undefined) as BookId | undefined)}>
                <SelectItem value="">All works</SelectItem>
                {books?.filter((work) => work.highlightCount > 0 && (!filters.medium || filters.medium === "any" || work.medium === filters.medium))
                  .map((work) => <SelectItem key={work.id} value={work.id}>{work.title}</SelectItem>)}
              </Select>
            </label>
          )}
          <label className={styles.iconField}>
            <Filter size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Source</span>
            <Select className="ll-field" value={filters.source ?? ""} onValueChange={(value) => change("source", (value || undefined) as HighlightFilters["source"])}>
              <SelectItem value="">All sources</SelectItem>
              <SelectItem value="imported">Imported</SelectItem>
              <SelectItem value="manual">Manual</SelectItem>
            </Select>
          </label>
          <label className={styles.iconField}>
            <StickyNote size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Reflections</span>
            <Select className="ll-field" value={filters.notes ?? ""} onValueChange={(value) => change("notes", (value || undefined) as HighlightFilters["notes"])}>
              <SelectItem value="">With or without reflections</SelectItem>
              <SelectItem value="with">With reflections</SelectItem>
              <SelectItem value="without">Without reflections</SelectItem>
            </Select>
          </label>
          <label className={styles.iconField}>
            <Tags size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Tag</span>
            <Select className="ll-field" value={filters.tagId ?? ""} onValueChange={(value) => change("tagId", (value || undefined) as Tag["id"] | undefined)}>
              <SelectItem value="">All tags</SelectItem>
              {tags.map((tag) => <SelectItem key={tag.id} value={tag.id}>{tag.name}</SelectItem>)}
            </Select>
          </label>
          <label className={styles.iconField}>
            <CalendarDays size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Date type</span>
            <Select className="ll-field" value={filters.dateKind} onValueChange={(value) => change("dateKind", value === "imported" ? "imported" : "created")}>
              <SelectItem value="created">Date added</SelectItem>
              <SelectItem value="imported">Last imported</SelectItem>
            </Select>
          </label>
          <DatePicker label="Filter date" value={filters.date} onChange={(value) => change("date", value)} />
        </div>
      </div>
      </HeadCard>
      {before}
      {!fixedBookId && filters.bookId && books === undefined ? (
        <Loading>Loading your library…</Loading>
      ) : (
        <HighlightList
          bookId={fixedBookId}
          {...(contained ? { contained } : {})}
          filters={filters}
          focusHighlightId={focusHighlightId}
          readOnly={readOnly}
          aiEnabled={aiEnabled}
          tags={tags}
          version={version}
          empty={empty}
          onLoaded={markListLoaded}
          {...(worksById ? { works: worksById } : {})}
        />
      )}
    </>
  );
  if (fixedBookId) return browser;
  // Writing lays its cards out in columns, as the mockup does.
  return <div className={sheet.writing} data-writing="">{browser}</div>;
}

/** A work page's tabs and the toolbar, together in one card; elsewhere the toolbar stands alone. */
function HeadCard({ head, children }: { readonly head?: ReactNode; readonly children: ReactNode }) {
  return head ? <div className={`ui-panel ${styles.browserHead}`} data-browser-head="">{head}{children}</div> : <>{children}</>;
}

/** Writing: every quote you kept, from every medium, to read and return to. Numbers live on Statistics. */
export function HighlightsPage({ initialSearch, initialTagId, initialBookId }: { readonly initialSearch?: string; readonly initialTagId?: TagId; readonly initialBookId?: BookId } = {}) {
  // A change from another window or a sync re-reads the list without losing the filters.
  const version = useLibraryVersion();
  return (
    <div className={`${styles.knowledgePage} ${sheet.page}`}>
      <TitleRow title="Writing" />
      <HighlightBrowser version={version} {...(initialSearch ? { initialSearch } : {})} {...(initialTagId ? { initialTagId } : {})} {...(initialBookId ? { initialBookId } : {})} />
    </div>
  );
}

/** `quiet` with `iconOnly` gives a plain icon button, as in a card's strip, rather than a boxed one. */
export function AddHighlight({ bookId, medium = "book", onSaved, triggerRef, secondary = false, iconOnly = false, quiet = false }: { readonly bookId: BookId; readonly medium?: WorkMedium; readonly onSaved: () => Promise<void> | void; readonly triggerRef?: RefObject<HTMLButtonElement | null>; readonly secondary?: boolean; readonly iconOnly?: boolean; readonly quiet?: boolean }) {
  return (
    <Dialog label="Add quote" title="Keep a quote" icon={Plus} secondary={secondary} {...(iconOnly ? { iconOnly, ...(quiet ? {} : { triggerClassName: "ll-button-secondary ll-button-square" }) } : {})} {...(triggerRef ? { triggerRef } : {})}>
      {(close) => <HighlightForm bookId={bookId} medium={medium} onClose={close} onSaved={onSaved} />}
    </Dialog>
  );
}
