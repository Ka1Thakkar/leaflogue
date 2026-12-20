import { useLibraryRefresh, useLibraryVersion } from "../library-changes";
import { useContextActions } from "./ContextPanel";


import { Icon, Select, SelectItem, DatePicker } from "@leaflogue/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { GitMerge, Pencil, RotateCcw, Shapes, StickyNote } from "../components/icons";
import type { Book, BookContents, BookId, BookMetadataSource, BookOrganization, Collection, Highlight, HighlightId, LibraryBookStatistics, NoteId, LibraryStatistics, ReadingStatus, ReadingStatusEvent, ResolvedCoverImage, Tag, Work } from "@leaflogue/contracts";
import { Bars, StatTile } from "@leaflogue/ui";
import { bookDescriptionText } from "../book-description";
import { MarkdownText } from "./MarkdownText";
import { useEditsEveryMedium } from "../host";
import { href, navigate } from "../router";
import { useAppStateContribution } from "../app-state";
import { AddHighlight, HighlightBrowser } from "./Highlights";
import { NoteCard, NoteForm } from "./PassageForms";
import { PinnedQuote, QuotePinsProvider, useWorkPins } from "./quote-pins";
import { useConfirm } from "./Confirm";
import { changeMembership, OrganizationPickers, ShelfMenu, useShelfActions } from "./work-shelf";
import { ArtStage, artStyle, authorsLabel, Cover, Dialog, Empty, ImportTrigger, InlineError, STATUS_ICON, statusLabel, useCrumb } from "./shared";
import { bookPositions, bookTimeline } from "./book-charts";
import { formatDay } from "./local-days";
import styles from "./knowledge.module.css";
import { WorkSkeleton } from "./skeletons";
import sheet from "./book.module.css";
import layout from "./work.module.css";
import { RelatedWorks, WritingPanel } from "./WorkPage";
import { ChangeMedium } from "./ChangeMedium";
import { useAction } from "./useAction";
import { useCommands } from "../palette/commands";
import { MetadataForm, ResetMetadata, resettableFields } from "./BookForms";
import { onAnnotationsChanged } from "./annotations-changed";

const NO_HIGHLIGHTS: readonly Highlight[] = [];

function formatDate(value: number | string): string {
  const date = typeof value === "string" ? new Date(`${value}T00:00:00`) : new Date(value);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function historySource(event: ReadingStatusEvent): string {
  return event.source === "reader" ? "Set by you"
    : event.source === "merge" ? "From a merged copy"
      : event.source === "kobo" ? "From Kobo"
        : event.source === "kindle" ? "From Kindle"
          : "From an import";
}

/** Open a picker's disclosure, bring it into view, and put the cursor in its search. */
function openPicker(details: HTMLDetailsElement | null): void {
  if (!details) return;
  details.open = true;
  details.scrollIntoView?.({ block: "center" });
  details.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
}

/** Requests beside the book itself. When one fails the book still shows, with that part marked. */
type AuxiliaryPart = "organization" | "collections" | "tags";

function auxiliaryProblem(failed: ReadonlySet<AuxiliaryPart>): string {
  return failed.size > 0 ? "Leaflogue couldn't load collections and tags just now." : "";
}

export function BookPage({ bookId, focusHighlightId, focusNoteId, mergeWith }: { readonly bookId: BookId; readonly focusHighlightId?: HighlightId; readonly focusNoteId?: NoteId; readonly mergeWith?: BookId }) {
  const contextWorkspace = useContextActions();
  const [confirm, confirmDialog] = useConfirm();
  const [contents, setContents] = useState<BookContents | null>();
  const [organization, setOrganization] = useState<BookOrganization>();
  const [collections, setCollections] = useState<readonly Collection[]>([]);
  const [tags, setTags] = useState<readonly Tag[]>([]);
  const [history, setHistory] = useState<readonly ReadingStatusEvent[]>();
  const [historyTruncated, setHistoryTruncated] = useState(false);
  /** Merge candidates load only when the merge section opens: undefined until then, null if the read failed. */
  const [candidates, setCandidates] = useState<readonly Book[] | null>();
  const [statusPending, setStatusPending] = useState(false);
  const { error, setError } = useAction();
  const [mergePending, setMergePending] = useState(false);
  const [mergeCandidateId, setMergeCandidateId] = useState<BookId | "">(mergeWith ?? "");
  const [repeats, setRepeats] = useState<readonly (readonly HighlightId[])[]>([]);
  useEffect(() => {
    let active = true;
    window.leaflogue.library.findDuplicates().then(
      ({ passages }) => { if (active) setRepeats(passages.filter((group) => group.bookId === bookId).map(({ highlightIds }) => highlightIds)); },
      () => undefined,
    );
    return () => { active = false; };
  }, [bookId]);
  const [mergeTarget, setMergeTarget] = useState<"current" | "candidate">("current");
  const [mergeSearch, setMergeSearch] = useState("");
  const [passagesVersion, setPassagesVersion] = useState(0);
  const [metadataSource, setMetadataSource] = useState<BookMetadataSource>();
  const [art, setArt] = useState<ResolvedCoverImage>();
  const showArt = useCallback((next: ResolvedCoverImage | undefined) => setArt(next), []);
  const bookAccent = art?.accent;
  const [statistics, setStatistics] = useState<LibraryStatistics>();
  useEffect(() => {
    let active = true;
    window.leaflogue.statistics.get().then((next) => { if (active) setStatistics(next); }, () => undefined);
    return () => { active = false; };
  }, [bookId]);

  // Core contents decide what the page is: loading, the book, a book that
  // doesn't exist, or a failed read with Retry. Every read takes a token so a
  // slow, older reply can never replace a newer one.
  const coreRequest = useRef(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const refreshBook = useCallback(async () => {
    const current = ++coreRequest.current;
    try {
      const next = await window.leaflogue.library.getBookContents(bookId);
      if (coreRequest.current !== current) return;
      setContents(next ?? null);
      setLoadFailed(false);
      setRefreshFailed(false);
    } catch {
      // Keep what is on screen; the notice offers another try.
      if (coreRequest.current === current) setRefreshFailed(true);
    }
  }, [bookId]);

  useEffect(() => {
    const changed = () => { setPassagesVersion((value) => value + 1); void refreshBook(); };
    return onAnnotationsChanged(changed);
  }, [refreshBook]);

  const refreshHistory = useCallback(async () => {
    try {
      const page = await window.leaflogue.library.listReadingStatusHistory(bookId);
      setHistory(page.events);
      setHistoryTruncated(page.hasMore);
    } catch {
      setHistory((current) => current ?? []);
      setError("Reading history could not be refreshed.");
    }
  }, [bookId, setError]);

  const auxiliaryRequest = useRef(0);
  const [auxiliaryFailed, setAuxiliaryFailed] = useState<ReadonlySet<AuxiliaryPart>>(new Set());
  const loadAuxiliary = useCallback(async () => {
    const current = ++auxiliaryRequest.current;
    // A bridge that throws instead of rejecting still only marks its own part.
    const attempt = <T,>(request: () => Promise<T>) => Promise.resolve().then(request);
    const [nextOrganization, nextCollections, nextTags, source] = await Promise.allSettled([
      attempt(() => window.leaflogue.organization.getBook(bookId)),
      attempt(() => window.leaflogue.organization.listCollections()),
      attempt(() => window.leaflogue.organization.listTags()),
      attempt(() => window.leaflogue.library.getMetadataSource(bookId)),
    ]);
    if (auxiliaryRequest.current !== current) return;
    const failed = new Set<AuxiliaryPart>();
    if (nextOrganization.status === "fulfilled") setOrganization(nextOrganization.value); else failed.add("organization");
    if (nextCollections.status === "fulfilled") setCollections(nextCollections.value); else failed.add("collections");
    if (nextTags.status === "fulfilled") setTags(nextTags.value); else failed.add("tags");
    // Without a source the reset action is simply not offered.
    setMetadataSource(source.status === "fulfilled" ? source.value : undefined);
    setAuxiliaryFailed(failed);
  }, [bookId]);

  useLibraryRefresh(() => Promise.all([
    loadAuxiliary(), refreshHistory(),
    window.leaflogue.statistics.get().then(setStatistics),
  ]));

  // The whole shelf is a large read, so it waits until someone opens the merge section.
  const candidatesRequest = useRef(0);
  const candidatesAsked = useRef(false);
  const loadCandidates = useCallback(() => {
    candidatesAsked.current = true;
    const current = ++candidatesRequest.current;
    setCandidates(undefined);
    Promise.resolve().then(() => window.leaflogue.library.listBooks()).then(
      (books) => { if (candidatesRequest.current === current) setCandidates(books.filter((book) => book.id !== bookId && !book.archived)); },
      () => { if (candidatesRequest.current === current) setCandidates(null); },
    );
  }, [bookId]);
  useEffect(() => {
    setCandidates(undefined);
    if (mergeWith) loadCandidates();
    const request = candidatesRequest;
    return () => { request.current++; candidatesAsked.current = false; };
  }, [loadCandidates, mergeWith]);

  useEffect(() => {
    const current = ++coreRequest.current;
    setContents(undefined);
    setLoadFailed(false);
    setRefreshFailed(false);
    setError("");
    Promise.resolve().then(() => window.leaflogue.library.getBookContents(bookId)).then(
      (next) => { if (coreRequest.current === current) setContents(next ?? null); },
      () => { if (coreRequest.current === current) setLoadFailed(true); },
    );
    void loadAuxiliary();
    void refreshHistory();
    // Leaving the page retires its requests: no reply may land after that.
    const requests = [coreRequest, auxiliaryRequest];
    return () => { for (const request of requests) request.current++; };
  }, [bookId, loadAttempt, loadAuxiliary, refreshHistory, setError]);

  const book = contents?.book;
  const shelf = useShelfActions(book && { ...book, medium: "book" }, { noun: "book", onRestored: refreshBook, onError: setError });
  const { setShelf } = shelf;
  useCrumb(book?.title);
  useAppStateContribution(book ? { work: { id: book.id, title: book.title, medium: "book" } } : undefined);
  const addHighlightTrigger = useRef<HTMLButtonElement>(null);
  const addNoteTrigger = useRef<HTMLButtonElement>(null);
  const metadataTrigger = useRef<HTMLButtonElement>(null);
  const collectionsDetails = useRef<HTMLDetailsElement>(null);
  const tagsDetails = useRef<HTMLDetailsElement>(null);
  // What the palette offers while this book is open.
  useCommands(book && !book.archived ? [
    ...(["reading", "finished", "paused", "unread"] as const).filter((status) => status !== book.status).map((status) => ({
      id: `book.mark-${status}`,
      title: `Mark as ${statusLabel(status).toLocaleLowerCase()}`,
      keywords: "reading status",
      icon: "check" as const,
      run: () => void setStatus(status),
    })),
    { id: "book.add-highlight", title: "Add a quote", keywords: "passage highlight keep", icon: "plus", run: () => addHighlightTrigger.current?.click() },
    { id: "book.add-note", title: "Write a reflection", keywords: "note thoughts whole book", icon: "note-paper", run: () => addNoteTrigger.current?.click() },
    { id: "book.edit-metadata", title: "Edit book details", keywords: "metadata title author series isbn publisher", icon: "edit", run: () => metadataTrigger.current?.click() },
    ...(collections.length > 0 && !auxiliaryFailed.has("organization") ? [{ id: "book.collections", title: "Add to a collection", icon: "folder" as const, run: () => openPicker(collectionsDetails.current) }] : []),
    ...(tags.length > 0 && !auxiliaryFailed.has("organization") ? [{ id: "book.tags", title: "Tag this book", icon: "tag" as const, run: () => openPicker(tagsDetails.current) }] : []),
    { id: "book.passages", title: "Show this book's passages in Highlights", icon: "passages", run: () => navigate(href.highlights(undefined, { bookId: book.id })) },
    { id: "book.archive", title: "Archive this book", icon: "archive", run: () => void setShelf(true) },
  ] : book ? [
    { id: "book.restore", title: "Restore this book to the library", icon: "restore", run: () => void setShelf(false) },
  ] : []);
  const highlights = contents?.highlights;
  // The pin lives on the book's work record; without it the page simply doesn't offer pinning.
  const [bookWork, setBookWork] = useState<Work>();
  // Re-read on a change from elsewhere, so a pin carries the work's current revision rather than a stale one.
  const workVersion = useLibraryVersion();
  useEffect(() => { setBookWork(undefined); }, [bookId]);
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => window.leaflogue.works.get(bookId)).then(
      (work) => { if (active) setBookWork(work); },
      () => undefined,
    );
    return () => { active = false; };
  }, [bookId, workVersion]);
  // Pins, medium changes and links live on the work record, which only the desktop app changes for now;
  // elsewhere the pinned passage and related works show without ways to change them.
  const worksEditable = useEditsEveryMedium();
  const pins = useWorkPins(book && !book.archived ? bookWork : undefined, highlights ?? NO_HIGHLIGHTS, setBookWork);
  const timeline = useMemo(() => highlights ? bookTimeline(highlights) : undefined, [highlights]);
  const positions = useMemo(() => highlights ? bookPositions(highlights) : undefined, [highlights]);
  const needle = mergeSearch.trim().toLocaleLowerCase();
  const mergeCandidates = (candidates ?? []).filter((candidate) => `${candidate.title} ${candidate.authors.join(" ")}`.toLocaleLowerCase().includes(needle));
  const chosenCandidate = mergeCandidates.find((candidate) => candidate.id === mergeCandidateId) ?? mergeCandidates[0];

  if (contents === undefined) {
    if (!loadFailed && !refreshFailed) return <WorkSkeleton label="Opening your book…" book />;
    return (
      <div className="ll-empty">
        <h1 className="ll-title">This book couldn't be opened</h1>
        <p className="ll-muted" role="alert">Leaflogue couldn't read this book just now. Nothing in your library was changed.</p>
        <div className={styles.actions}>
          <button type="button" className="ll-button" onClick={() => setLoadAttempt((value) => value + 1)}>Try again</button>
          <a className="ll-button-secondary" href={href.library()}>Back to library</a>
        </div>
      </div>
    );
  }
  if (contents === null || !book) {
    return (
      <div className="ll-empty">
        <h1 className="ll-title">Book not found</h1>
        <p className="ll-muted">This book is not in your local library, or has been merged into another copy.</p>
        <a className="ll-button-secondary" href={href.library()}>Back to library</a>
      </div>
    );
  }

  async function setStatus(status: ReadingStatus) {
    if (!book) return;
    setStatusPending(true);
    setError("");
    try {
      const change = await window.leaflogue.library.setBookReadingStatus({ id: book.id, status, expectedRevision: book.revision });
      setContents((current) => current ? { ...current, book: change.book } : current);
      await refreshHistory();
    } catch {
      setError("This reading status changed elsewhere. Reload the book and try again.");
    } finally {
      setStatusPending(false);
    }
  }

  async function setCompletionDate(completedOn: string | undefined) {
    if (!book) return;
    setStatusPending(true);
    setError("");
    try {
      const updated = await window.leaflogue.library.setBookCompletionDate({
        id: book.id,
        ...(completedOn ? { completedOn } : {}),
        expectedRevision: book.revision,
      });
      setContents((current) => current ? { ...current, book: updated } : current);
    } catch {
      setError("This completion date changed elsewhere. Reload the book and try again.");
    } finally {
      setStatusPending(false);
    }
  }

  async function updateMembership(kind: "collection" | "tag", next: readonly string[]) {
    if (!book) return;
    setOrganization(await changeMembership(book.id, kind, organization, kind === "collection" ? collections : tags, next));
    await refreshBook();
  }

  const readOnly = book.archived;
  const applyBook = (updated: Book) => setContents((current) => current ? { ...current, book: updated } : current);
  const standaloneNotes = contents.standaloneNotes;
  const statusIcon = STATUS_ICON[book.status];
  const series = book.series ? `${book.series}${book.seriesNumber ? ` ${book.seriesNumber}` : ""}` : undefined;
  return (
    <QuotePinsProvider value={worksEditable ? pins : undefined}>
    <div
      className={`${styles.knowledgePage} ${styles.bookWorkspace} ${layout.page}`}
      data-book-page
      style={{ ...artStyle(art), ...(bookAccent ? { "--book-accent": bookAccent } : {}) } as CSSProperties}
    >
      <ArtStage art={art} />
      {/* The same page a film gets: the cover leads, the title stands over its art. */}
      <section className={layout.hero} aria-label="About this book">
        <div className={layout.heroCover}><Cover book={book} onArt={showArt} /></div>
        <div className={layout.heroText}>
          {/* The status alone above the title, in plain words: a chip is only for something to click. */}
          <p className={layout.eyebrow} data-eyebrow>
            <b className={layout.status}>
              {!book.archived && statusIcon && <Icon name={statusIcon} size={14} />}
              {book.archived ? "Archived" : statusLabel(book.status)}
            </b>
          </p>
          <h1 className={`font-reader ${layout.title}`}>{book.title}</h1>
          {/* One citation line: who, what, and where it sits in a series. */}
          <p className={layout.byline}>
            {book.authors.length > 0 && <span>by <b>{authorsLabel(book.authors)}</b></span>}
            <span>Book</span>
            {series && <span>{series}</span>}
          </p>
          <div className={layout.actions}>
            {!readOnly && (
              <>
                {/* Saving announces leaflogue:annotations-changed, which refreshes this page once. */}
                <AddHighlight bookId={book.id} triggerRef={addHighlightTrigger} onSaved={() => undefined} />
                <Dialog label="Write reflection" title="Write a reflection" icon={StickyNote} triggerClassName="ll-button-secondary ll-button-square" iconOnly triggerRef={addNoteTrigger}>
                  {(close) => <NoteForm bookId={book.id} onClose={close} onSaved={() => undefined} />}
                </Dialog>
              </>
            )}
            {new URLSearchParams(window.location.hash.split("?")[1]).get("reader") === "1" && !window.leaflogue.reader && <p role="status" className="ll-muted">This link opens a book file in Leaflogue desktop. Libredex keeps your quotes and reflections, but does not store or deliver EPUB/PDF files.</p>}
            {window.leaflogue.reader && <button className="ll-button-secondary" onClick={() => contextWorkspace?.showReader(book.id, book.title)}>Read</button>}
            <ShelfMenu archived={book.archived} actions={shelf} />
          </div>
        </div>
        {pins && <PinnedQuote className={layout.pull} pins={pins} />}
      </section>

      {refreshFailed && (
        <p role="status" className={sheet.notice}>
          Leaflogue couldn't refresh this book, so what you see may be out of date. Your saved changes were kept.
          <button type="button" className="ll-text-button" onClick={() => void refreshBook()}>Try again</button>
        </p>
      )}

      <div className={layout.body}>
        <section aria-label="Book highlights" className={`${layout.writing} ${sheet.passages}`}>
          {readOnly && (
            <p className={styles.archivedNotice}>This book is archived. Restore it from the book actions to add or edit its quotes and reflections.</p>
          )}
          <WritingPanel
            quoteCount={contents.highlights.length}
            noteCount={standaloneNotes.length}
            notes={(
              <section className={styles.standaloneNotes} aria-labelledby="book-notes-title">
                <h2 id="book-notes-title">Reflections</h2>
                {standaloneNotes.map((note) => <NoteCard key={note.id} note={note} readOnly={readOnly} onSaved={() => undefined} focused={note.id === focusNoteId} />)}
              </section>
            )}
            quotes={({ head, before }) => (
              <HighlightBrowser
                head={head}
                before={before}
                bookId={book.id}
                focusHighlightId={focusHighlightId}
                readOnly={readOnly}
                version={passagesVersion}
              />
            )}
            empty={(
              <Empty title="No quotes yet" level="h3">
                <p className="ll-muted">Keep a line from {book.title} with Add quote, or bring your highlights in from your reader.</p>
                {!readOnly && <ImportTrigger className="ll-text-button">Import highlights</ImportTrigger>}
              </Empty>
            )}
          />
        </section>
        <div className={layout.side} data-side>
        <aside className={`ui-panel ${sheet.details}`} aria-label="Book details" data-details>
          <div className="ui-panel-head">
            <h2 className="ui-label">Details</h2>
            {!readOnly && metadataSource && resettableFields(book, metadataSource).length > 0 && (
              <Dialog label="Reset metadata field" title="Reset metadata" icon={RotateCcw} iconOnly>
                {(close) => <ResetMetadata book={book} source={metadataSource} onClose={close} onSaved={applyBook} />}
              </Dialog>
            )}
            {!readOnly && (
              <Dialog label="Edit metadata" title="Edit book metadata" icon={Pencil} iconOnly triggerRef={metadataTrigger}>
                {(close) => <MetadataForm book={book} onClose={close} onSaved={applyBook} />}
              </Dialog>
            )}
          </div>
          <div className={sheet.detailsBody}>
          <dl>
            <dt>Reading status</dt>
            <dd>
              <Select
                className={`ll-field ${styles.readingStatus}`}
                value={book.status}
                disabled={statusPending || readOnly}
                aria-label="Reading status"
                onValueChange={(value) => void setStatus(value as ReadingStatus)}
              >
                <SelectItem value="unread">Unread</SelectItem>
                <SelectItem value="reading">Reading</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
                <SelectItem value="finished">Finished</SelectItem>
              </Select>
            </dd>
            {book.status === "finished" && (
              <>
                <dt>Completed on</dt>
                <dd>
                  <DatePicker
                    className={`ll-field ${styles.readingStatus}`}

                    aria-label="Completion date"
                    value={book.completedOn ?? ""}
                    disabled={statusPending || readOnly}
                    onValueChange={(value) => void setCompletionDate(value || undefined)}
                  />
                </dd>
              </>
            )}
            {book.publisher && <><dt>Publisher</dt><dd>{book.publisher}</dd></>}
            {book.series && <><dt>Series</dt><dd>{book.series}{book.seriesNumber ? `, ${book.seriesNumber}` : ""}</dd></>}
            {book.isbn13 && <><dt>ISBN</dt><dd>{book.isbn13}</dd></>}
          </dl>
          {!!history?.length && (
            <details className={`ll-disclosure ${styles.descriptionDetails}`}>
              <summary>Reading history</summary>
              <ol className={styles.readingHistory} aria-label="Reading history">
                {history.map((event) => (
                  <li key={event.id}>
                    <span className="ui-chip" data-tone={event.status === "finished" ? "good" : event.status === "reading" ? "accent" : event.status === "paused" ? "mark" : undefined}>{statusLabel(event.status)}</span>
                    <time dateTime={new Date(event.changedAt).toISOString()}>{formatDate(event.changedAt)}</time>
                    <small>{historySource(event)}</small>
                  </li>
                ))}
              </ol>
              {historyTruncated && <p className="ll-muted">Showing the latest 100 changes.</p>}
            </details>
          )}
          {auxiliaryFailed.size > 0 && (
            <p role="status" className={sheet.notice}>
              {auxiliaryProblem(auxiliaryFailed)}
              <button type="button" className="ll-text-button" onClick={() => void loadAuxiliary()}>Try again</button>
            </p>
          )}
          <OrganizationPickers className={styles.descriptionDetails} collections={collections} tags={tags} organization={organization}
            disabled={readOnly || auxiliaryFailed.has("organization")} onChange={updateMembership}
            collectionsRef={collectionsDetails} tagsRef={tagsDetails} />
          {book.description && (
            <details className={`ll-disclosure ${styles.descriptionDetails}`}>
              <summary>Book description</summary>
              {/* Any HTML from a catalogue becomes text first; the rest reads as Markdown, raw HTML dropped. */}
              <MarkdownText className={styles.description} text={bookDescriptionText(book.description)} />
            </details>
          )}
          <InlineError>{error}</InlineError>
          {repeats.length > 0 && contents && (
            <div className={styles.repeats} role="note">
              <p>Some quotes appear more than once, perhaps from two imports. Open the extra copies to edit or delete them:</p>
              <ul>
                {repeats.map((group) => {
                  const text = contents.highlights.find(({ id }) => id === group[0])?.text ?? "";
                  return (
                    <li key={group[0]}>
                      <span>“{text.length > 80 ? `${text.slice(0, 80)}…` : text}”</span>
                      {group.slice(1).map((highlightId, index) => (
                        <a key={highlightId} className="ll-text-link" href={href.book(bookId, highlightId)}>{group.length > 2 ? `Copy ${index + 2}` : "Show the copy"}</a>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {!readOnly && (
            <details className={styles.mergeDetails} open={mergeWith ? true : undefined}
              onToggle={(event) => { if (event.currentTarget.open && !candidatesAsked.current) loadCandidates(); }}>
              <summary>
                <GitMerge size={16} aria-hidden="true" />
                Merge duplicate
              </summary>
              <p className="ll-muted">Choose the duplicate and which book should remain in your library.</p>
              <label className="ll-label">Find another copy<input className="ll-field" type="search" value={mergeSearch} placeholder="Title or author" onChange={(event) => { setMergeSearch(event.target.value); setMergeCandidateId(""); }} /></label>
              {candidates === null && (
                <p className="ll-muted" role="status">
                  Leaflogue couldn't load your other books just now.{" "}
                  <button type="button" className="ll-text-button" onClick={loadCandidates}>Try again</button>
                </p>
              )}
              {candidates === undefined && <p className="ll-muted" role="status">Loading your other books…</p>}
              {candidates && mergeCandidates.length === 0 && <p className="ll-muted">No other active book matches. Try a word from the other title or its author.</p>}
              {chosenCandidate && (
                <form className={styles.mergeForm} onSubmit={async (event) => {
                  event.preventDefault();
                  const target = mergeTarget === "current" ? book : chosenCandidate;
                  const source = mergeTarget === "current" ? chosenCandidate : book;
                  if (!await confirm({
                    title: "Merge these books?",
                    message: `Passages, reflections, and import links move to “${target.title}”, and “${source.title}” moves to Archived.`,
                    confirmLabel: "Merge books",
                  })) return;
                  setMergePending(true);
                  setError("");
                  try {
                    await window.leaflogue.library.mergeBooks({
                      sourceBookId: source.id,
                      targetBookId: target.id,
                      expectedSourceRevision: source.revision,
                      expectedTargetRevision: target.revision,
                    });
                    if (target.id === book.id) {
                      setCandidates((current) => current?.filter((candidate) => candidate.id !== source.id));
                      setMergeCandidateId("");
                      await refreshBook();
                      setPassagesVersion((current) => current + 1);
                    } else {
                      navigate(href.book(target.id));
                    }
                  } catch {
                    setError("One of these books changed before the merge completed. Review them and try again.");
                  } finally {
                    setMergePending(false);
                  }
                }}>
                  <label className="ll-label">Duplicate book<Select className="ll-field" value={chosenCandidate.id} disabled={mergePending} onValueChange={(value) => setMergeCandidateId(value as BookId)}>{mergeCandidates.map((candidate) => <SelectItem key={candidate.id} value={candidate.id}>{candidate.title} — {authorsLabel(candidate.authors)}</SelectItem>)}</Select></label>
                  <label className="ll-label">Merge into<Select className="ll-field" value={mergeTarget} disabled={mergePending} onValueChange={(value) => setMergeTarget(value as "current" | "candidate")}><SelectItem value="current">{book.title} (this book)</SelectItem><SelectItem value="candidate">{chosenCandidate.title}</SelectItem></Select></label>
                  <button className="ll-button-secondary" disabled={mergePending}>{mergePending ? "Merging books…" : "Merge books"}</button>
                </form>
              )}
            </details>
          )}
          {bookWork && !readOnly && worksEditable && (
            <Dialog label="Change medium" title="Change what this is" icon={Shapes} triggerClassName={layout.quietAction}>
              {(close) => <ChangeMedium work={bookWork} onClose={close} />}
            </Dialog>
          )}
          </div>
        </aside>
        <ReadingStats book={book} contents={contents} statistics={statistics} timeline={timeline} positions={positions} />
        {bookWork && <RelatedWorks work={bookWork} readOnly={!worksEditable} />}
        </div>
      </div>
      {confirmDialog}
      {shelf.confirmDialog}
    </div>
    </QuotePinsProvider>
  );
}

/** "#3 of 15": where this book stands among the books with passages, by some measure. */
function rankOf(books: readonly LibraryBookStatistics[], bookId: string, measure: (entry: LibraryBookStatistics) => number): string | undefined {
  const eligible = books.filter((entry) => entry.highlights > 0);
  if (eligible.length < 2) return undefined;
  const place = [...eligible].sort((a, b) => measure(b) - measure(a)).findIndex((entry) => entry.bookId === bookId);
  return place >= 0 ? `#${place + 1} of ${eligible.length}` : undefined;
}

function BookTiles({ book, contents, statistics, activeDays, firstDay, lastDay }: {
  readonly book: Book;
  readonly contents: BookContents;
  readonly statistics?: LibraryStatistics;
  readonly activeDays?: number;
  readonly firstDay?: string;
  readonly lastDay?: string;
}) {
  const passages = contents.highlights.length;
  const notes = contents.standaloneNotes.length + contents.highlights.reduce((sum, highlight) => sum + highlight.notes.length, 0);
  const withNotes = contents.highlights.filter((highlight) => highlight.notes.length > 0).length;
  const averageLength = passages ? Math.round(contents.highlights.reduce((sum, highlight) => sum + highlight.text.length, 0) / passages) : 0;
  const perDay = activeDays ? Math.round(passages / activeDays) : 0;
  const books = statistics?.books ?? [];
  const libraryRate = statistics && statistics.totals.highlights > 0 ? (statistics.highlightsWithNotes / statistics.totals.highlights) * 100 : undefined;
  const percent = (value: number) => `${value >= 10 || value === 0 ? Math.round(value) : value.toFixed(1)}%`;
  return (
    <>
      <StatTile label="Passages" value={passages.toLocaleString()} badge={rankOf(books, book.id, (entry) => entry.highlights)} size={26} />
      <StatTile label="Reflections" value={notes.toLocaleString()} badge={notes > 0 ? rankOf(books, book.id, (entry) => entry.notes) : undefined} size={26} />
      <StatTile label="Avg length" value={averageLength.toLocaleString()} badge={passages ? rankOf(books, book.id, (entry) => entry.averageLength) : undefined} size={26} />
      {activeDays !== undefined && firstDay && lastDay && (
        <StatTile label="Highlighted over" value={`${activeDays.toLocaleString()} ${activeDays === 1 ? "day" : "days"}`} badge={firstDay === lastDay ? formatDay(firstDay) : `${formatDay(firstDay)} – ${formatDay(lastDay)}`} badgeTone="quiet" size={26} />
      )}
      {activeDays !== undefined && activeDays > 0 && (
        <StatTile label="Per active day" value={perDay.toLocaleString()} badge={rankOf(books, book.id, (entry) => entry.activeDays ? entry.highlights / entry.activeDays : 0)} size={26} />
      )}
      <StatTile label="Reflection rate" value={passages ? percent((withNotes / passages) * 100) : "–"} badge={libraryRate === undefined ? undefined : `Library ${percent(libraryRate)}`} badgeTone="quiet" size={26} />
    </>
  );
}

/**
 * How this book stands in the library, folded away in the side: rankings, when
 * and where the passages came from, and the first one kept, as a way back in.
 */
function ReadingStats({ book, contents, statistics, timeline, positions }: {
  readonly book: Book;
  readonly contents: BookContents;
  readonly statistics?: LibraryStatistics;
  readonly timeline?: ReturnType<typeof bookTimeline>;
  readonly positions?: ReturnType<typeof bookPositions>;
}) {
  const first = [...contents.highlights].sort((a, b) => (a.sourceCreatedAt ?? a.createdAt) - (b.sourceCreatedAt ?? b.createdAt))[0];
  return (
    <details className={`ui-panel ${sheet.stats}`} aria-label="Reading stats">
      <summary className="ui-label">Reading stats</summary>
      <div className={sheet.statsBody}>
        <div className={sheet.statTiles}>
          <BookTiles book={book} contents={contents} statistics={statistics} activeDays={timeline?.activeDays} firstDay={timeline?.firstDay} lastDay={timeline?.lastDay} />
        </div>
        {timeline && (
          <section aria-label="When you highlighted">
            <h3 className="ui-label">When you highlighted <span className="ui-sub">per {timeline.unit}</span></h3>
            <Bars title={`Passages per ${timeline.unit}`} bars={timeline.bars} height={90} showValues={timeline.bars.length <= 8} unit="passage" />
          </section>
        )}
        {positions && (
          <section aria-label="Where in the book">
            <h3 className="ui-label">Where in the book <span className="ui-sub">{positions.placed === contents.highlights.length ? "by position" : `${positions.placed} of ${contents.highlights.length} placed`}</span></h3>
            <Bars title="Passages by position in the book" bars={positions.bars} height={90} showValues={false} unit="passage" share />
          </section>
        )}
        {first && (
          <section aria-label="Revisit">
            <h3 className="ui-label">Revisit</h3>
            <blockquote className={sheet.revisit}>{first.text.length > 280 ? `${first.text.slice(0, 280).trimEnd()}…` : first.text}</blockquote>
            <a className="ui-sub" href={href.book(contents.book.id, first.id)}>{formatDate(first.sourceCreatedAt ?? first.createdAt)} · the first passage you kept</a>
          </section>
        )}
      </div>
    </details>
  );
}
