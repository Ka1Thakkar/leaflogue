import { useContextWorkspace } from "./ContextPanel";

import { Menu, MenuItem } from "@leaflogue/ui";

import { Select, SelectItem, DatePicker } from "@leaflogue/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Archive, ArchiveRestore, Trash2, GitMerge, MoreHorizontal, Pencil, RotateCcw, StickyNote } from "../components/icons";
import type { Book, BookContents, BookId, BookMetadataSource, BookOrganization, Collection, CollectionId, Highlight, HighlightId, LibraryBookStatistics, NoteId, LibraryStatistics, ReadingStatus, ReadingStatusEvent, ResolvedCoverImage, Tag, TagId, Work } from "@leaflogue/contracts";
import { Bars, StatTile } from "@leaflogue/ui";
import { bookDescriptionText } from "../book-description";
import { href, navigate } from "../router";
import { AddHighlight, HighlightBrowser } from "./Highlights";
import { NoteCard, NoteForm } from "./PassageForms";
import { PinnedQuote, QuotePinsProvider, useWorkPins } from "./quote-pins";
import { useConfirm } from "./Confirm";
import { ArtStage, artStyle, authorsLabel, Cover, Dialog, InlineError, Loading, SearchableMultiSelect, statusLabel, useCrumb } from "./shared";
import { bookPositions, bookTimeline } from "./book-charts";
import { formatDay } from "./reading-summary";
import styles from "./knowledge.module.css";
import sheet from "./book.module.css";
import layout from "./work.module.css";
import { RelatedWorks, WritingPanel } from "./WorkPage";
import { ChangeMedium } from "./ChangeMedium";
import { useAction } from "./useAction";
import { useCommands } from "../palette/commands";
import { MetadataForm, ResetMetadata, resettableFields } from "./BookForms";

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

/** " · Quiet wonders": which of these the book is already in, visible while collapsed. */
function memberNames(options: readonly { readonly id: string; readonly name: string }[], ids: readonly string[] = []) {
  const names = options.filter((option) => ids.includes(option.id)).map((option) => option.name);
  return names.length > 0 ? <span className="ll-muted"> · {names.join(", ")}</span> : null;
}

/** Open a picker's disclosure, bring it into view, and put the cursor in its search. */
function openPicker(details: HTMLDetailsElement | null): void {
  if (!details) return;
  details.open = true;
  details.scrollIntoView?.({ block: "center" });
  details.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
}

/** Requests beside the book itself. When one fails the book still shows, with that part marked. */
type AuxiliaryPart = "organization" | "collections" | "tags" | "books";

function auxiliaryProblem(failed: ReadonlySet<AuxiliaryPart>): string {
  const parts: string[] = [];
  if (failed.has("organization") || failed.has("collections") || failed.has("tags")) parts.push("collections and tags");
  if (failed.has("books")) parts.push("your other books, so merging is unavailable");
  return `Leaflogue couldn't load ${parts.join(" or ")} just now.`;
}

export function BookPage({ bookId, focusHighlightId, focusNoteId, mergeWith }: { readonly bookId: BookId; readonly focusHighlightId?: HighlightId; readonly focusNoteId?: NoteId; readonly mergeWith?: BookId }) {
  const contextWorkspace = useContextWorkspace();
  const [confirm, confirmDialog] = useConfirm();
  const [contents, setContents] = useState<BookContents | null>();
  const [organization, setOrganization] = useState<BookOrganization>();
  const [collections, setCollections] = useState<readonly Collection[]>([]);
  const [tags, setTags] = useState<readonly Tag[]>([]);
  const [history, setHistory] = useState<readonly ReadingStatusEvent[]>();
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [candidates, setCandidates] = useState<readonly Book[]>([]);
  const [statusPending, setStatusPending] = useState(false);
  const { pending, error, setError, run } = useAction();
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
    window.addEventListener("leaflogue:annotations-changed", changed);
    return () => window.removeEventListener("leaflogue:annotations-changed", changed);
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
    const [nextOrganization, nextCollections, nextTags, books, source] = await Promise.allSettled([
      attempt(() => window.leaflogue.organization.getBook(bookId)),
      attempt(() => window.leaflogue.organization.listCollections()),
      attempt(() => window.leaflogue.organization.listTags()),
      attempt(() => window.leaflogue.library.listBooks()),
      attempt(() => window.leaflogue.library.getMetadataSource(bookId)),
    ]);
    if (auxiliaryRequest.current !== current) return;
    const failed = new Set<AuxiliaryPart>();
    if (nextOrganization.status === "fulfilled") setOrganization(nextOrganization.value); else failed.add("organization");
    if (nextCollections.status === "fulfilled") setCollections(nextCollections.value); else failed.add("collections");
    if (nextTags.status === "fulfilled") setTags(nextTags.value); else failed.add("tags");
    if (books.status === "fulfilled") setCandidates(books.value.filter((book) => book.id !== bookId && !book.archived));
    else failed.add("books");
    // Without a source the reset action is simply not offered.
    setMetadataSource(source.status === "fulfilled" ? source.value : undefined);
    setAuxiliaryFailed(failed);
  }, [bookId]);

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
  useCrumb(book?.title);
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
  useEffect(() => {
    let active = true;
    setBookWork(undefined);
    Promise.resolve().then(() => window.leaflogue.works.get(bookId)).then(
      (work) => { if (active) setBookWork(work); },
      () => undefined,
    );
    return () => { active = false; };
  }, [bookId]);
  // Threads, the daily quote and older links reach every work through the book route.
  // A film or song is not "not found": it has its own page, which replaces this one in history.
  const elsewhere = contents === null && bookWork !== undefined && bookWork.medium !== "book";
  useEffect(() => {
    if (elsewhere) window.location.replace(href.work(bookId));
  }, [elsewhere, bookId]);
  const pins = useWorkPins(book && !book.archived ? bookWork : undefined, highlights ?? NO_HIGHLIGHTS, setBookWork);
  const timeline = useMemo(() => highlights ? bookTimeline(highlights) : undefined, [highlights]);
  const positions = useMemo(() => highlights ? bookPositions(highlights) : undefined, [highlights]);
  const needle = mergeSearch.trim().toLocaleLowerCase();
  const mergeCandidates = candidates.filter((candidate) => `${candidate.title} ${candidate.authors.join(" ")}`.toLocaleLowerCase().includes(needle));
  const chosenCandidate = mergeCandidates.find((candidate) => candidate.id === mergeCandidateId) ?? mergeCandidates[0];

  if (contents === undefined) {
    if (!loadFailed && !refreshFailed) return <Loading>Opening your book…</Loading>;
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
  if (elsewhere) return <Loading>Opening…</Loading>;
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

  async function setShelf(archived: boolean) {
    if (!book) return;
    if (archived && !await confirm({
      title: "Archive this book?",
      message: `“${book.title}” and its passages and reflections will be hidden from your active library until you restore it.`,
      confirmLabel: "Archive book",
    })) return;
    await run(async () => {
      await window.leaflogue.library.setBookArchived({ id: book.id, archived, expectedRevision: book.revision });
      if (archived) navigate(href.library());
      else await refreshBook();
    }, "This book changed before it could be moved. Reload it and try again.");
  }

  async function deleteArchived() {
    if (!book?.archived || !await confirm({
      title: "Delete from your library?",
      message: `“${book.title}” and its passages and reflections will be removed from your library. This cannot be undone in Leaflogue. Original book files are not deleted.`,
      confirmLabel: "Delete permanently",
      destructive: true,
    })) return;
    await run(async () => {
      await window.leaflogue.library.deleteBook({ id: book.id, expectedRevision: book.revision });
      contextWorkspace?.close();
      navigate(href.library());
    }, "This item changed before it could be deleted. Reload it and try again.");
  }

  async function changeMembership(kind: "collection" | "tag", next: readonly string[]) {
    if (!book) return;
    const current = new Set<string>(kind === "collection" ? organization?.collectionIds ?? [] : organization?.tagIds ?? []);
    const wanted = new Set(next);
    const options = kind === "collection" ? collections : tags;
    for (const option of options) {
      if (current.has(option.id) === wanted.has(option.id)) continue;
      setOrganization(kind === "collection"
        ? await window.leaflogue.organization.setBookCollection({ bookId: book.id, collectionId: option.id as CollectionId, included: wanted.has(option.id) })
        : await window.leaflogue.organization.setBookTag({ bookId: book.id, tagId: option.id as TagId, included: wanted.has(option.id) }));
    }
    await refreshBook();
  }

  const readOnly = book.archived;
  const applyBook = (updated: Book) => setContents((current) => current ? { ...current, book: updated } : current);
  const standaloneNotes = contents.standaloneNotes;
  const series = book.series ? `${book.series}${book.seriesNumber ? ` ${book.seriesNumber}` : ""}` : undefined;
  return (
    <QuotePinsProvider value={pins}>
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
          <p className={layout.eyebrow} data-eyebrow>
            <span className={layout.chip}>{book.archived ? "Archived" : statusLabel(book.status)}</span>
            {series && <span>{series}</span>}
          </p>
          <h1 className={`font-reader ${layout.title}`}>{book.title}</h1>
          {book.authors.length > 0 && <p className={layout.byline}><span>by <b>{authorsLabel(book.authors)}</b></span></p>}
          <div className={layout.actions}>
            {!readOnly && (
              <>
                {/* Saving announces leaflogue:annotations-changed, which refreshes this page once. */}
                <AddHighlight bookId={book.id} triggerRef={addHighlightTrigger} onSaved={() => undefined} />
                <Dialog label="Write reflection" title="Write a reflection" icon={StickyNote} secondary triggerRef={addNoteTrigger}>
                  {(close) => <NoteForm bookId={book.id} onClose={close} onSaved={() => undefined} />}
                </Dialog>
              </>
            )}
            {window.leaflogue.reader && <button className="ll-button-secondary" onClick={() => contextWorkspace?.showReader(book.id, book.title)}>Read</button>}
            <Menu trigger={<button type="button" className="ll-icon-button" aria-label="More book actions" title="More book actions"><MoreHorizontal size={18} aria-hidden="true" /></button>}>


                {book.archived ? (
                  <>
                  <MenuItem asChild disabled={pending} onSelect={() => void setShelf(false)}><button type="button" className={styles.menuAction} disabled={pending}>
                    <ArchiveRestore size={16} aria-hidden="true" />Restore to library
                  </button></MenuItem>
                  <MenuItem asChild disabled={pending} onSelect={() => void deleteArchived()}><button type="button" className={`${styles.menuAction} ${styles.danger}`} disabled={pending}>
                    <Trash2 size={16} aria-hidden="true" />Delete permanently
                  </button></MenuItem>
                  </>
                ) : (
                  <MenuItem asChild disabled={pending} onSelect={() => void setShelf(true)}><button type="button" className={`${styles.menuAction} ${styles.danger}`} disabled={pending}>
                    <Archive size={16} aria-hidden="true" />Archive book
                  </button></MenuItem>
                )}

            </Menu>
          </div>
        </div>
        {pins && <PinnedQuote className={layout.pull} pins={pins} emptyHint={`Pin one of your passages and it stays here, at the top of ${book.title}.`} />}
      </section>

      {refreshFailed && (
        <p role="status" className={sheet.notice}>
          Leaflogue couldn't refresh this book, so what you see may be out of date. Your saved changes were kept.
          <button type="button" className="ll-text-button" onClick={() => void refreshBook()}>Try again</button>
        </p>
      )}

      <div className={layout.body}>
        <section aria-label="Book highlights" className={`ui-panel ${layout.panel} ${sheet.passages}`}>
          {readOnly && (
            <p className={styles.archivedNotice}>This book is archived. Restore it from the book actions to add or edit its passages and reflections.</p>
          )}
          <WritingPanel
            quoteCount={contents.highlights.length}
            noteCount={standaloneNotes.length}
            notes={(!readOnly || standaloneNotes.length > 0) && (
              <section className={styles.standaloneNotes} aria-labelledby="book-notes-title">
                <h2 id="book-notes-title">Reflections</h2>
                {standaloneNotes.length === 0 ? (
                  <div className={sheet.bookNotesEmpty}>
                    <p>Thoughts about the whole book belong here: what stayed with you, what you'd tell a friend, or how it changed your mind. They don't need a passage.</p>
                    <button type="button" className="ll-text-button" onClick={() => addNoteTrigger.current?.click()}>
                      <StickyNote size={16} aria-hidden="true" />Write your first reflection
                    </button>
                  </div>
                ) : standaloneNotes.map((note) => <NoteCard key={note.id} note={note} readOnly={readOnly} onSaved={() => undefined} focused={note.id === focusNoteId} />)}
              </section>
            )}
            quotes={(
              <HighlightBrowser
                bookId={book.id}
                focusHighlightId={focusHighlightId}
                readOnly={readOnly}
                version={passagesVersion}
              />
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
          {collections.length > 0 && (
            <details ref={collectionsDetails} className={`ll-disclosure ${styles.descriptionDetails}`}>
              <summary>Collections{memberNames(collections, organization?.collectionIds)}</summary>
              <SearchableMultiSelect
                inline
                label="Collections"
                disabled={readOnly || auxiliaryFailed.has("organization")}
                options={collections.map((item) => ({ id: item.id, label: item.name }))}
                selected={organization?.collectionIds ?? []}
                onChange={(ids) => changeMembership("collection", ids)}
              />
            </details>
          )}
          {tags.length > 0 && (
            <details ref={tagsDetails} className={`ll-disclosure ${styles.descriptionDetails}`}>
              <summary>Tags{memberNames(tags, organization?.tagIds)}</summary>
              <SearchableMultiSelect
                inline
                label="Tags"
                disabled={readOnly || auxiliaryFailed.has("organization")}
                options={tags.map((item) => ({ id: item.id, label: item.name }))}
                selected={organization?.tagIds ?? []}
                onChange={(ids) => changeMembership("tag", ids)}
              />
            </details>
          )}
          {book.description && (
            <details className={`ll-disclosure ${styles.descriptionDetails}`}>
              <summary>Book description</summary>
              <p className={styles.description}>{bookDescriptionText(book.description)}</p>
            </details>
          )}
          <InlineError>{error}</InlineError>
          {repeats.length > 0 && contents && (
            <div className={styles.repeats} role="note">
              <p>Some passages appear more than once, perhaps from two imports. Open the extra copies to edit or delete them:</p>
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
          {!readOnly && !auxiliaryFailed.has("books") && (
            <details className={styles.mergeDetails} open={mergeWith ? true : undefined}>
              <summary>
                <GitMerge size={16} aria-hidden="true" />
                Merge duplicate
              </summary>
              <p className="ll-muted">Choose the duplicate and which book should remain in your library.</p>
              <label className="ll-label">Find another copy<input className="ll-field" type="search" value={mergeSearch} placeholder="Title or author" onChange={(event) => { setMergeSearch(event.target.value); setMergeCandidateId(""); }} /></label>
              {mergeCandidates.length === 0 && <p className="ll-muted">No other active book matches. Try a word from the other title or its author.</p>}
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
                      setCandidates((current) => current.filter((candidate) => candidate.id !== source.id));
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
          {bookWork && !readOnly && (
            <Dialog label="Change medium" title="Change what this is" secondary triggerClassName={`ll-text-button ${layout.quietAction}`}>
              {(close) => <ChangeMedium work={bookWork} onClose={close} />}
            </Dialog>
          )}
          </div>
        </aside>
        <ReadingStats book={book} contents={contents} statistics={statistics} timeline={timeline} positions={positions} />
        {bookWork && <RelatedWorks work={bookWork} />}
        </div>
      </div>
      {confirmDialog}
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
