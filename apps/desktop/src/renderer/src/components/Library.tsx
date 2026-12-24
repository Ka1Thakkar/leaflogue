import { useLibraryRefresh } from "../library-changes";

import { ContextMenu, Icon, MenuItem, MenuSeparator, Select, SelectItem, SlideMarker, type IconName } from "@leaflogue/ui";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ComponentPropsWithRef, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Archive, ArchiveRestore, ArrowDownWideNarrow, Folder, History, Library as LibraryIcon, Plus, Search, Tags, Trash2 } from "../components/icons";
import { WORK_MEDIA, type BookId, type BookOrganization, type Collection, type CollectionId, type LibraryBookStatistics, type LibraryDuplicates, type LibraryStatistics, type ReadingStatus, type Tag, type TagId, type Work, type WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter, statusLabelFor, suggestStatusChanges, workLabel } from "@leaflogue/domain";
import { TitleRow } from "@leaflogue/ui";
import { useDesktop } from "../host";
import { href, navigate } from "../router";
import { useAppStateContribution } from "../app-state";
import { countOf, creatorsLabel, Cover, Dialog, Empty, FilterToggle, ImportTrigger, InlineError, MEDIUM_ICON, STATUS_ICON, statusLabel, useArtWash } from "./shared";
import { addToLibraryRequests } from "../palette/actions";
import { useCommands } from "../palette/commands";
import styles from "./knowledge.module.css";
import { Bone, DailyQuoteSkeleton, ShelfSkeleton, TabsSkeleton } from "./skeletons";
import sheet from "./library.module.css";
import { AddToLibrary } from "./AddToLibrary";
import { DailyQuote } from "./DailyQuote";
import { listAllWorks } from "./works-list";
import { isString, oneOf, useRestoredScroll, useSessionState } from "./session-state";
import { onAnnotationsChanged } from "./annotations-changed";
import { listAllWorkLinks } from "./work-links";
import { useContainedDisplay } from "./library-display";
import { orderShelf, shelfPlacements, type ShelfPlacement, type ShelfSort } from "./shelf-order";
import { CollectionManager, TagManager } from "./Organization";
import { offerUndo, scheduleDelete } from "./undo";
import { applyStatusChanges, TidyStatuses } from "./TidyStatuses";

type StatusTab = "all" | ReadingStatus;
type MediumTab = "all" | WorkMedium;
const SHELF_PAGE_SIZE = 60;
const ANY_MEDIUM_STATUSES = ["reading", "finished", "unread", "paused"] as const;

/** A status in the words of one medium ("Watched", "Playing"), or the shared words across media. */
function statusWord(status: ReadingStatus, medium: MediumTab): string {
  return medium === "all" ? statusLabel(status) : statusLabelFor(medium, status) ?? statusLabel(status);
}

type ShelfLayout = "covers" | "cards";
const LAYOUT_KEY = "leaflogue.library-layout";

/** Covers or cards: a per-viewer convenience, so it lives in this browser and falls back to covers. */
function useShelfLayout(): [ShelfLayout, (layout: ShelfLayout) => void] {
  const [layout, setLayout] = useState<ShelfLayout>(() => {
    try { return localStorage.getItem(LAYOUT_KEY) === "cards" ? "cards" : "covers"; } catch { return "covers"; }
  });
  const choose = useCallback((next: ShelfLayout) => {
    setLayout(next);
    try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* session-only preference */ }
  }, []);
  return [layout, choose];
}

/** "Film, 2023 · Watched": what a cover alone doesn't say. Books need only their status. */
function workCaption(work: Work): string {
  const status = work.status ? statusWord(work.status, work.medium) : undefined;
  const medium = work.medium === "book" ? undefined : [workLabel(work), work.releaseYear].filter(Boolean).join(", ");
  return [medium, status].filter(Boolean).join(" · ");
}

/** Under a cover, at a glance: medium and year, status, quotes. Each mark is named for screen readers and on hover. */
function TileFacts({ work }: { readonly work: Work }) {
  const statusIcon = work.status ? STATUS_ICON[work.status] : undefined;
  const fact = (label: string, icon: IconName, text?: string) => (
    <span title={label}><Icon name={icon} size={13} /><span className="ui-visually-hidden">{label}</span>{text && <span aria-hidden="true">{text}</span>}</span>
  );
  return (
    <p className={sheet.facts}>
      {fact(workLabel(work), MEDIUM_ICON[work.medium], work.releaseYear ? String(work.releaseYear) : undefined)}
      {statusIcon && work.status && fact(statusWord(work.status, work.medium), statusIcon)}
      {work.highlightCount > 0 && fact(countOf(work.highlightCount, "quote"), "passages", work.highlightCount.toLocaleString())}
    </p>
  );
}

/**
 * A work in the Cards layout, its cover's art faintly behind the top as on the
 * Assistant's work card. Other props (a ref, the choosing handlers) reach the link.
 */
function BookCard({ book, counted, ...link }: { readonly book: Work; readonly counted?: LibraryBookStatistics } & ComponentPropsWithRef<"a">) {
  const { props: wash, onArt } = useArtWash();
  return (
    <a className={`ui-panel ll-art-wash ${sheet.book}`} href={href.page(book)} aria-label={`Open ${book.title}`} {...wash} {...link}>
      <Cover book={book} onArt={onArt} />
      <div>
        <h2>{book.title}</h2>
        {creatorsLabel(book) && <p className="ui-sub">{creatorsLabel(book)}</p>}
        {book.medium !== "book" && <p className={sheet.status}>{workCaption(book)}</p>}
        <dl>
          <div><dt className="ui-label">Quotes</dt><dd className="ui-number">{book.highlightCount.toLocaleString()}</dd></div>
          <div><dt className="ui-label">Reflections</dt><dd className="ui-number">{(counted?.notes ?? 0).toLocaleString()}</dd></div>
          <div><dt className="ui-label">Days</dt><dd className="ui-number">{(counted?.activeDays ?? 0).toLocaleString()}</dd></div>
        </dl>
      </div>
    </a>
  );
}

export function LibraryPage({ initialCollectionId, initialTagId }: { readonly initialCollectionId?: CollectionId; readonly initialTagId?: TagId } = {}) {
  // Where the reader left the shelf is where they find it on coming back from a work.
  const [shelf, setShelf] = useSessionState<"active" | "archived">("library.shelf", "active", oneOf(["active", "archived"] as const));
  const [archivedCount, setArchivedCount] = useState(0);
  // Whether this visit has loaded the shelf yet (see the archived fallback below).
  const loadedOnce = useRef(false);
  const [books, setBooks] = useState<readonly Work[]>();
  const [collections, setCollections] = useState<readonly Collection[]>([]);
  const [tags, setTags] = useState<readonly Tag[]>([]);
  const [organizations, setOrganizations] = useState<ReadonlyMap<BookId, BookOrganization>>(new Map());
  const [search, setSearch] = useSessionState("library.search", "", isString);
  const [sort, setSort] = useSessionState<ShelfSort>("library.sort", "grouped", oneOf(["grouped", "recent", "title", "creator", "quotes"] as const));
  const [placements, setPlacements] = useState<ReadonlyMap<BookId, ShelfPlacement>>(new Map());
  const display = useContainedDisplay();
  const [collection, setCollection] = useState<CollectionId | "">(initialCollectionId ?? "");
  const [tag, setTag] = useState<TagId | "">(initialTagId ?? "");
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  // A change made elsewhere, such as a work restored by Undo, re-reads the shelf.
  useEffect(() => onAnnotationsChanged(() => setVersion((current) => current + 1)), []);
  const refresh = useCallback(() => setVersion((current) => current + 1), []);
  useLibraryRefresh(refresh);
  const [duplicates, setDuplicates] = useState<LibraryDuplicates["books"]>([]);
  const [statistics, setStatistics] = useState<LibraryStatistics>();
  const [statusTab, setStatusTab] = useSessionState<StatusTab>("library.status", "all", (value): value is StatusTab => isString(value));
  const [mediumTab, setMediumTab] = useSessionState<MediumTab>("library.medium", "all", oneOf(["all", ...WORK_MEDIA] as const));
  const [layout, setLayout] = useShelfLayout();
  // Back from a work, the shelf opens where the reader was, once its covers are there.
  useRestoredScroll(`library.${shelf}`, books !== undefined);
  useAppStateContribution({ filters: { shelf, tab: mediumTab, status: statusTab, search, sort } });
  // Archived items can be chosen together, to restore or delete them at once.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<BookId>>(new Set());
  const [removing, setRemoving] = useState<ReadonlySet<BookId>>(new Set());
  const [bulkPending, setBulkPending] = useState(false);
  useEffect(() => { setSelecting(false); setSelected(new Set()); }, [shelf]);

  // The overview and duplicate check read the whole library, so they wait for the shelf to show first.
  const shelfShown = books !== undefined;
  useEffect(() => {
    if (!shelfShown) return;
    let active = true;
    // The overview is a bonus on top of the shelf: if it cannot be counted, the books still show.
    window.leaflogue.statistics.get().then((next) => { if (active) setStatistics(next); }, () => undefined);
    return () => { active = false; };
  }, [version, shelfShown]);

  useEffect(() => {
    if (!shelfShown) return;
    let active = true;
    window.leaflogue.library.findDuplicates().then(({ books: groups }) => { if (active) setDuplicates(groups); }, () => undefined);
    return () => { active = false; };
  }, [version, shelfShown]);

  useEffect(() => {
    let active = true;
    setError("");
    void (async () => {
      try {
        const [result, nextCollections, nextTags] = await Promise.all([
          // Archived works come too, to count them for the tab row's Archived switch.
          listAllWorks(true),
          window.leaflogue.organization.listCollections(),
          window.leaflogue.organization.listTags(),
        ]);
        // Episodes and songs on an album live on their show's or album's page, unless the reader lists them too.
        const separate = display === "separate";
        const listed = result.filter((book) => book.archived === (shelf === "archived") && (separate || book.medium !== "episode"));
        const archivedTotal = result.filter((book) => book.archived && (separate || book.medium !== "episode")).length;
        setArchivedCount(archivedTotal);
        // The Archived shelf is remembered for the session, but coming back to
        // the library once everything has been restored or deleted opens the
        // shelf itself rather than an empty Archived view.
        const firstLoad = !loadedOnce.current;
        loadedOnce.current = true;
        if (firstLoad && shelf === "archived" && archivedTotal === 0) { if (active) setShelf("active"); return; }
        // Songs (and listed episodes) group under their album or show. Only those are asked; a failure just leaves them ungrouped.
        const parents = listed.filter(({ medium }) => medium === "album" || (separate && medium === "show"));
        const bridge = window.leaflogue.works;
        const links = parents.length === 0 ? [] : bridge.listContainsLinks
          ? await bridge.listContainsLinks().then((all) => [...all], () => [])
          : await Promise.all(parents.map(({ id }) => listAllWorkLinks(id))).then((pages) => pages.flat(), () => []);
        const placed = shelfPlacements(listed, links);
        const shelved = separate ? listed : listed.filter((work) => !(work.medium === "recording" && placed.has(work.id)));
        // Every work's collections and tags in one call where the bridge offers it; otherwise one per work.
        const organization = window.leaflogue.organization;
        const entries = organization.listBooks
          ? (await organization.listBooks()).map((entry) => [entry.bookId, entry] as const)
          : await Promise.all(shelved.map(async (book) => [book.id, await organization.getBook(book.id)] as const));
        if (!active) return;
        setBooks(shelved);
        setPlacements(placed);
        setCollections(nextCollections);
        setTags(nextTags);
        setCollection((current) => current && !nextCollections.some(({ id }) => id === current) ? "" : current);
        setTag((current) => current && !nextTags.some(({ id }) => id === current) ? "" : current);
        setOrganizations(new Map(entries.filter((entry): entry is readonly [BookId, BookOrganization] => entry[1] !== undefined)));
      } catch {
        if (active) {
          setBooks((current) => current ?? []);
          setError("Leaflogue could not open the local library.");
        }
      }
    })();
    return () => { active = false; };
  }, [shelf, setShelf, version, display]);

  function toggle(id: BookId) {
    setSelected((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  }
  const chosenWorks = () => (books ?? []).filter(({ id }) => selected.has(id));
  const chosenNow = useMemo(() => (books ?? []).filter(({ id }) => selected.has(id)), [books, selected]);
  const bulkStatuses = useMemo(() => {
    const offered = new Set(chosenNow.flatMap(({ medium }) => getWorkAdapter(medium).statuses.map(({ value }) => value)));
    return (["unread", "reading", "paused", "finished"] as const).filter((status) => offered.has(status));
  }, [chosenNow]);
  // One medium speaks its own words ("Watched"); a mix uses the shared ones.
  const bulkMedia = new Set(chosenNow.map(({ medium }) => medium));
  const bulkWord = (status: ReadingStatus) => bulkMedia.size === 1 ? statusWord(status, [...bulkMedia][0]!) : statusLabel(status);

  // Each action takes the works it acts on: those selected together, or the one a tile's menu was opened on.
  async function setStatus(works: readonly Work[], status: ReadingStatus) {
    const changes = works.filter(({ medium }) => getWorkAdapter(medium).statuses.some(({ value }) => value === status)).map((work) => ({ work, to: status }));
    setBulkPending(true);
    const failed = await applyStatusChanges(changes, refresh);
    setBulkPending(false);
    setSelected(new Set());
    setSelecting(false);
    setError(failed ? `${countOf(failed, "work")} changed elsewhere and kept ${failed === 1 ? "its" : "their"} status.` : "");
  }

  async function archive(works: readonly Work[]) {
    setBulkPending(true);
    const archived: { id: BookId; revision: number }[] = [];
    for (const work of works) {
      try { const change = await window.leaflogue.library.setBookArchived({ id: work.id, archived: true, expectedRevision: work.revision }); archived.push({ id: work.id, revision: change.revision }); }
      catch { /* changed elsewhere: left on the shelf */ }
    }
    setBulkPending(false);
    setSelected(new Set());
    setSelecting(false);
    refresh();
    if (archived.length) offerUndo({
      message: `${countOf(archived.length, "item")} archived`,
      undo: async () => {
        for (const { id, revision } of archived) await window.leaflogue.library.setBookArchived({ id, archived: false, expectedRevision: revision });
        refresh();
      },
      failed: "Some items changed before Undo, so they stayed archived.",
    });
  }

  async function restore(works: readonly Work[]) {
    setBulkPending(true);
    let failed = 0;
    for (const work of works) {
      try { await window.leaflogue.library.setBookArchived({ id: work.id, archived: false, expectedRevision: work.revision }); }
      catch { failed += 1; }
    }
    setBulkPending(false);
    setSelected(new Set());
    setSelecting(false);
    setError(failed ? `${countOf(failed, "item")} changed before ${failed === 1 ? "it" : "they"} could be restored. Reload and try again.` : "");
    refresh();
  }

  // Deleting goes at once with an Undo; the deletes are sent once the Undo has gone.
  function remove(works: readonly Work[]) {
    const ids = new Set(works.map(({ id }) => id));
    setSelected(new Set());
    setSelecting(false);
    scheduleDelete({
      message: `${countOf(works.length, "item")} deleted`,
      hide: () => setRemoving((current) => new Set([...current, ...ids])),
      restore: () => setRemoving((current) => new Set([...current].filter((id) => !ids.has(id)))),
      commit: async () => {
        let failed = 0;
        for (const work of works) {
          try { await window.leaflogue.library.deleteBook({ id: work.id, expectedRevision: work.revision }); }
          catch { failed += 1; }
        }
        refresh();
        if (failed) throw new Error(`${failed} not deleted`);
      },
      failed: "Some items changed before they could be deleted, so they were kept.",
    });
  }

  const needle = search.trim().toLocaleLowerCase();
  const [filtersOpen, setFiltersOpen] = useState(Boolean(initialCollectionId || initialTagId));
  const panelId = useId();
  const activeFilters = [collection, tag, shelf === "archived"].filter(Boolean).length;
  const matching = useMemo(() => books?.filter((book) => {
    if (removing.has(book.id)) return false;
    const organization = organizations.get(book.id);
    return `${book.title} ${book.authors.join(" ")}`.toLocaleLowerCase().includes(needle) &&
      (!collection || organization?.collectionIds.includes(collection)) &&
      (!tag || organization?.tagIds.includes(tag));
  }), [books, organizations, needle, collection, tag, removing]);
  const inMedium = useMemo(() => matching?.filter((work) => mediumTab === "all" || work.medium === mediumTab), [matching, mediumTab]);
  const filtered = useMemo(() => inMedium && orderShelf(inMedium.filter((book) => statusTab === "all" || book.status === statusTab), sort, placements), [inMedium, statusTab, sort, placements]);
  const pageKey = JSON.stringify([shelf, needle, collection, tag, mediumTab, statusTab, sort]);
  const [paging, setPaging] = useState({ key: pageKey, page: 0 });
  // Without this, returning to an earlier filter would bring back the page it was left on.
  useEffect(() => { setPaging({ key: pageKey, page: 0 }); }, [pageKey]);
  const lastPage = Math.max(0, Math.ceil((filtered?.length ?? 0) / SHELF_PAGE_SIZE) - 1);
  const page = paging.key === pageKey ? Math.min(paging.page, lastPage) : 0;
  const firstBook = useRef<HTMLAnchorElement>(null);
  const focusPage = useRef(false);
  const changePage = (next: number) => { focusPage.current = true; setPaging({ key: pageKey, page: next }); };
  useEffect(() => {
    if (focusPage.current) { focusPage.current = false; firstBook.current?.focus(); }
  }, [page]);
  const pageStart = page * SHELF_PAGE_SIZE;
  const visibleBooks = filtered?.slice(pageStart, pageStart + SHELF_PAGE_SIZE);
  const statusCounts = (mediumTab === "all" ? ANY_MEDIUM_STATUSES : getWorkAdapter(mediumTab).statuses.map(({ value }) => value))
    .map((status) => [status, inMedium?.filter((book) => book.status === status).length ?? 0] as const)
    .filter(([status, count]) => count > 0 || status === statusTab);
  // A shelf of one medium needs no medium tabs; a chosen medium keeps its tab while a search empties it.
  const mediumCounts = WORK_MEDIA
    .map((medium) => [medium, matching?.filter((work) => work.medium === medium).length ?? 0] as const)
    .filter(([medium, count]) => count > 0 || medium === mediumTab);
  const media = new Set(books?.map(({ medium }) => medium));
  const showMediumTabs = media.size > 1 || mediumTab !== "all";
  // A shelf of one medium speaks its words ("Want to read"), as its covers do.
  const wordsFor: MediumTab = mediumTab !== "all" ? mediumTab : media.size === 1 ? [...media][0]! : "all";
  // The sort and search speak the shelf's medium: "Author" for books, "Artist" for albums, "Creator" for a mix.
  const creatorWord = wordsFor === "all" ? "Creator" : getWorkAdapter(wordsFor).creatorLabel;
  const groupedLabel = wordsFor === "book" ? "Series" : wordsFor === "recording" || wordsFor === "album" ? "Album and track" : wordsFor === "all" ? "Series and albums" : undefined;
  // Films, shows and games have no groups on the shelf, so their grouped order is simply by title.
  const shownSort: ShelfSort = !groupedLabel && sort === "grouped" ? "title" : sort;
  const chooseMedium = (medium: MediumTab) => { setMediumTab(medium); setStatusTab("all"); };
  const perBook = useMemo(() => new Map<BookId, LibraryBookStatistics>(statistics?.books.map((entry) => [entry.bookId, entry]) ?? []), [statistics]);
  // Statuses the library's own writing disagrees with: imports often arrive all "not started".
  const suggestions = useMemo(() => shelf !== "active" || !books || !statistics ? [] : suggestStatusChanges(books,
    new Map(statistics.books.map((entry) => [entry.bookId, { writing: entry.highlights + entry.notes, ...(entry.lastDay ? { lastDay: entry.lastDay } : {}) }]))), [shelf, books, statistics]);
  const worksById = useMemo(() => new Map((books ?? []).map((work) => [work.id as string, work])), [books]);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const collectionsTrigger = useRef<HTMLButtonElement>(null);
  const tagsTrigger = useRef<HTMLButtonElement>(null);
  addToLibraryRequests.useReceiver(() => addTrigger.current?.click());
  useCommands([
    { id: "library.collections", title: "Manage collections", icon: "folder", run: () => collectionsTrigger.current?.click() },
    { id: "library.tags", title: "Manage tags", icon: "tag", run: () => tagsTrigger.current?.click() },
    { id: "library.archived", title: shelf === "archived" ? "Show your shelf" : "Show archived", icon: "archive", run: () => setShelf(shelf === "archived" ? "active" : "archived") },
  ]);

  // A tile's right-click menu: what the tile shows no button for, in that work's own words.
  const tileMenu = (work: Work) => (
    <>
      <MenuItem onSelect={() => navigate(href.page(work))}><Icon name="open" size={15} />Open</MenuItem>
      {window.leaflogue.windows && <MenuItem onSelect={() => void window.leaflogue.windows!.open(href.page(work)).catch(() => undefined)}><Icon name="pop-out" size={15} />Open in new window</MenuItem>}
      <MenuSeparator />
      <p className="ui-popup-label">Status</p>
      {getWorkAdapter(work.medium).statuses.map(({ value }) => (
        <MenuItem key={value} disabled={bulkPending} onSelect={() => { if (work.status !== value) void setStatus([work], value); }}>
          {statusWord(value, work.medium)}{work.status === value && <span className="ui-popup-check" aria-label="Current status"><Icon name="check" size={14} /></span>}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => void navigator.clipboard?.writeText(work.title).catch(() => undefined)}><Icon name="copy" size={15} />Copy title</MenuItem>
      {work.archived
        ? <MenuItem disabled={bulkPending} onSelect={() => void restore([work])}><ArchiveRestore size={15} aria-hidden="true" />Restore</MenuItem>
        : <MenuItem disabled={bulkPending} onSelect={() => void archive([work])}><Archive size={15} aria-hidden="true" />Archive</MenuItem>}
      <MenuItem className="ll-danger" onSelect={() => remove([work])}><Trash2 size={15} aria-hidden="true" />{work.archived ? "Delete permanently" : "Delete"}</MenuItem>
    </>
  );
  const withMenu = (work: Work, tile: ReactNode) => selecting ? tile : (
    <ContextMenu key={work.id} label={`${work.title} actions`} content={tileMenu(work)}>{tile}</ContextMenu>
  );

  // The shelf: everything about the books themselves, placed among the widgets where the reader put it.
  const shelfSection = (
    <>
      {shelf === "active" && duplicates.length > 0 && (
        <div className={styles.duplicates} role="note">
          <p>These may be the same book imported twice. Review each to merge its copies:</p>
          <ul>
            {duplicates.map(({ bookIds, title }) => (
              <li key={bookIds.join()}>
                <span>{title} ({bookIds.length} copies)</span>
                <a className="ll-text-link" href={href.mergeBooks(bookIds[0]!, bookIds[1]!)}>Review</a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* One row: a mixed shelf's medium tabs with its status beside the layout, or a single medium's status tabs. */}
      <div className={sheet.tabsRow}>
        {books === undefined ? (
          // Until the shelf arrives, tabs the size of a mixed shelf's and its status beside them.
          <><TabsSkeleton /><Bone w="9rem" h="30px" style={{ alignSelf: "center", marginBottom: 6 }} /></>
        ) : showMediumTabs ? (
          <div className="ui-tabs" role="tablist" aria-label="Medium">
            <SlideMarker />
            {([["all", matching?.length ?? 0] as const, ...mediumCounts]).map(([medium, count]) => (
              <button key={medium} type="button" role="tab" className="ui-tab" aria-selected={mediumTab === medium} onClick={() => chooseMedium(medium)}>
                <Icon name={medium === "all" ? "library" : MEDIUM_ICON[medium]} size={14} />
                {medium === "all" ? "All" : getWorkAdapter(medium).plural} {count}
              </button>
            ))}
          </div>
        ) : (
          <div className="ui-tabs" role="tablist" aria-label="Status">
            <SlideMarker />
            {([["all", inMedium?.length ?? 0] as const, ...statusCounts]).map(([status, count]) => (
              <button key={status} type="button" role="tab" className="ui-tab" aria-selected={statusTab === status} onClick={() => setStatusTab(status)}>
                {status === "all" ? "All" : statusWord(status, wordsFor)} {count}
              </button>
            ))}
          </div>
        )}
        {/* The archived shelf, one press away whenever anything is on it. */}
        {(archivedCount > 0 || shelf === "archived") && (
          <button type="button" className={`ui-tab ${sheet.archivedToggle}`} aria-pressed={shelf === "archived"}
            onClick={() => { setBooks(undefined); setShelf(shelf === "archived" ? "active" : "archived"); chooseMedium("all"); }}>
            <Archive size={14} aria-hidden="true" />Archived {archivedCount.toLocaleString()}
          </button>
        )}
        {showMediumTabs && (
          <Select className={`ll-field ${sheet.statusSelect}`} aria-label="Status" value={statusTab} onValueChange={(value) => setStatusTab(value as StatusTab)}>
            {([["all", inMedium?.length ?? 0] as const, ...statusCounts]).map(([status, count]) => (
              <SelectItem key={status} value={status}>{status === "all" ? "All" : statusWord(status, mediumTab)} {count}</SelectItem>
            ))}
          </Select>
        )}
        <button type="button" className={sheet.selectToggle} aria-pressed={selecting} aria-label={selecting ? "Done" : "Select"} title={selecting ? "Done choosing" : "Select several"} disabled={!filtered?.length}
          onClick={() => { setSelecting(!selecting); setSelected(new Set()); }}><Icon name={selecting ? "check" : "check-all"} size={15} /></button>
        <div className={sheet.layout} role="group" aria-label="Layout">
          <SlideMarker />
          {(["covers", "cards"] as const).map((option) => (
            <button key={option} type="button" aria-pressed={layout === option} aria-label={option === "covers" ? "Covers" : "Cards"} title={option === "covers" ? "Covers" : "Cards"} onClick={() => setLayout(option)}>
              <Icon name={option === "covers" ? "category" : "rows"} size={15} />
            </button>
          ))}
        </div>
      </div>
      <div className={styles.toolbar}>
        <label className={styles.iconField}>
          <Search size={18} aria-hidden="true" />
          <span className={styles.srOnly}>Search your library</span>
          <input data-page-search className="ll-field" type="search" placeholder={`Title or ${creatorWord.toLocaleLowerCase()}`} value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className={styles.iconField}>
          <ArrowDownWideNarrow size={18} aria-hidden="true" />
          <span className={styles.srOnly}>Sort by</span>
          <Select className="ll-field" value={shownSort} onValueChange={(value) => setSort(value as ShelfSort)}>
            {groupedLabel && <SelectItem value="grouped">{groupedLabel}</SelectItem>}
            <SelectItem value="recent">Recently updated</SelectItem>
            <SelectItem value="title">Title</SelectItem>
            <SelectItem value="creator">{creatorWord}</SelectItem>
            <SelectItem value="quotes">Most quotes</SelectItem>
          </Select>
        </label>
        <FilterToggle open={filtersOpen} count={activeFilters} controls={panelId} onToggle={() => setFiltersOpen((open) => !open)} />
        <div id={panelId} className="ll-filter-panel" hidden={!filtersOpen}>
          <label className={styles.iconField}>
            <Folder size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Collection</span>
            <Select className="ll-field" value={collection} onValueChange={(value) => setCollection(value as CollectionId | "")}>
              <SelectItem value="">All collections</SelectItem>
              {collections.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
            </Select>
          </label>
          <label className={styles.iconField}>
            <Tags size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Tag</span>
            <Select className="ll-field" value={tag} onValueChange={(value) => setTag(value as TagId | "")}>
              <SelectItem value="">All tags</SelectItem>
              {tags.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
            </Select>
          </label>
          <label className={styles.iconField}>
            <LibraryIcon size={16} aria-hidden="true" />
            <span className={styles.srOnly}>Shelf</span>
            <Select className="ll-field" value={shelf} onValueChange={(value) => { setBooks(undefined); setShelf(value === "archived" ? "archived" : "active"); }}>
              <SelectItem value="active">On your shelf</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
            </Select>
          </label>
        </div>
      </div>
      <InlineError>{error}</InlineError>
      {books === undefined ? (
        <ShelfSkeleton />
      ) : books.length === 0 ? (
        shelf === "archived" ? (
          <Empty title="Nothing archived">
            <p className="ll-muted">Whatever you archive from its page waits here, with its quotes and reflections intact.</p>
          </Empty>
        ) : (
          <div className="ll-empty">
            <div className={styles.emptyBook} aria-hidden="true" />
            <h2 className="font-reader">A place for what stays with you.</h2>
            <p className="ll-muted">
              Add a book, film, show, album or game to start keeping quotes and your own reflections.
              <br />
              Already reading on Kobo or Kindle? Import your books and annotations together.
            </p>
          </div>
        )
      ) : filtered?.length === 0 ? (
        <Empty title="Nothing matches your search">
          <button className="ll-text-button" onClick={() => { setSearch(""); setCollection(""); setTag(""); chooseMedium("all"); }}>Clear search</button>
        </Empty>
      ) : (
        <>
          <p className="ll-muted sr-only" role="status">{countOf(filtered?.length ?? 0, "work")}</p>
          {selecting && <div className={sheet.bulk} role="toolbar" aria-label={shelf === "archived" ? "Archived items" : "Selected works"}>
            <p role="status">{selected.size ? `${countOf(selected.size, "item")} selected` : shelf === "archived" ? "Choose items to restore or delete" : "Choose works to change together"}</p>
            <button type="button" className="ll-text-button" onClick={() => setSelected(selected.size === filtered?.length ? new Set() : new Set(filtered?.map(({ id }) => id)))}>
              {selected.size === filtered?.length ? "Select none" : `Select all ${filtered?.length.toLocaleString()}`}
            </button>
            <span className={sheet.bulkActions}>
              {shelf === "archived" ? <>
                <button type="button" className="ll-button-secondary" disabled={!selected.size || bulkPending} onClick={() => void restore(chosenWorks())}>Restore</button>
                <button type="button" className="ll-button-secondary ll-danger" disabled={!selected.size || bulkPending} onClick={() => remove(chosenWorks())}>Delete permanently</button>
              </> : <>
                {/* Only statuses some chosen work can take; each work takes it in its own words. */}
                <Select className={`ll-field ${sheet.bulkStatus}`} aria-label="Set status" placeholder="Set status…" value="" disabled={!bulkStatuses.length || bulkPending}
                  onValueChange={(value) => void setStatus(chosenWorks(), value as ReadingStatus)}>
                  {bulkStatuses.map((status) => <SelectItem key={status} value={status}>{bulkWord(status)}</SelectItem>)}
                </Select>
                <button type="button" className="ll-button-secondary" disabled={!selected.size || bulkPending} onClick={() => void archive(chosenWorks())}>Archive</button>
              </>}
            </span>
          </div>}
          <div className={layout === "covers" ? sheet.posters : sheet.books} data-selecting={selecting ? "" : undefined}>
            {visibleBooks?.map((book, index) => {
              const counted = perBook.get(book.id);
              // While choosing, a card is a checkbox: clicking it picks it rather than opening it.
              const choice = selecting ? {
                role: "checkbox", "aria-checked": selected.has(book.id), "aria-label": `Select ${book.title}`, "data-selected": selected.has(book.id) ? "" : undefined,
                onClick: (event: ReactMouseEvent) => { event.preventDefault(); toggle(book.id); },
                onKeyDown: (event: ReactKeyboardEvent) => { if (event.key === " ") { event.preventDefault(); toggle(book.id); } },
              } : {};
              if (layout === "covers") return withMenu(book,
                <a className={sheet.poster} href={href.page(book)} key={book.id} ref={index === 0 ? firstBook : undefined} aria-label={`Open ${book.title}`} {...choice}>
                  <Cover book={book} />
                  <div>
                    <h2>{book.title}</h2>
                    {creatorsLabel(book) && <p className="ui-sub">{creatorsLabel(book)}</p>}
                    <TileFacts work={book} />
                  </div>
                </a>
              );
              return withMenu(book, <BookCard key={book.id} book={book} counted={counted} ref={index === 0 ? firstBook : undefined} {...choice} />);
            })}
          </div>
          {lastPage > 0 && (
            <nav className={sheet.pagination} aria-label="Library pages">
              <button type="button" className="ll-button-secondary" disabled={page === 0} onClick={() => changePage(page - 1)}>Previous page</button>
              <p className="ll-muted" role="status">{pageStart + 1}–{Math.min(pageStart + SHELF_PAGE_SIZE, filtered?.length ?? 0)} of {filtered?.length} · Page {page + 1} of {lastPage + 1}</p>
              <button type="button" className="ll-button-secondary" disabled={page === lastPage} onClick={() => changePage(page + 1)}>Next page</button>
            </nav>
          )}
        </>
      )}
    </>
  );

  return (
    <div className={styles.knowledgePage}>
      <div className={sheet.page}>
      <TitleRow
        title={shelf === "archived" ? "Archived" : "Your library"}
        meta={books ? (
          <dl className={sheet.counts} aria-label="Library counts">
            <div><dt>{books.length === 1 ? "Work" : "Works"}</dt><dd>{books.length.toLocaleString()}</dd></div>
            {((quotes) => <div><dt>{quotes === 1 ? "Quote" : "Quotes"}</dt><dd>{quotes.toLocaleString()}</dd></div>)(books.reduce((sum, work) => sum + work.highlightCount, 0))}
            {statistics && <div><dt>{statistics.totals.threads === 1 ? "Thread" : "Threads"}</dt><dd>{statistics.totals.threads.toLocaleString()}</dd></div>}
          </dl>
        ) : <Bone w="210px" h="14px" />}
        actions={(
          <>
            <Dialog label="Add to library" title="Add to your library" icon={Plus} triggerRef={addTrigger}>
              {(close) => <AddToLibrary onClose={close} />}
            </Dialog>
            {suggestions.length > 0 && <Dialog label={`Tidy statuses (${suggestions.length})`} title="Tidy statuses" icon={History} triggerClassName="ll-button-secondary ll-button-square ll-has-dot" iconOnly>
              {(close) => <TidyStatuses suggestions={suggestions} works={worksById} onDone={() => { refresh(); close(); }} />}
            </Dialog>}
            <Dialog label="Collections" title="Manage collections" icon={Folder} triggerClassName="ll-button-secondary ll-button-square" iconOnly triggerRef={collectionsTrigger}>
              {() => <CollectionManager onChanged={refresh} />}
            </Dialog>
            <Dialog label="Tags" title="Manage tags" icon={Tags} triggerClassName="ll-button-secondary ll-button-square" iconOnly triggerRef={tagsTrigger}>
              {() => <TagManager onChanged={refresh} />}
            </Dialog>
            {/* The side rail has Import; phones hide that rail item, so the shelf offers it there instead. */}
            <ImportTrigger className="ll-button-secondary ll-phone-only">Import</ImportTrigger>
          </>
        )}
      />
      {shelf === "active" && (books ? <DailyQuote works={books} version={version} /> : <DailyQuoteSkeleton />)}
      {shelfSection}
      <ExportLibrary />
      </div>
    </div>
  );
}

type ExportFormat = "markdown" | "json";

/** One export button; the dialog chooses the format and what to include. */
export function ExportLibrary() {
  // Exports are written through a save dialog, which only the desktop app has.
  if (!useDesktop()) return null;
  return <ExportLibraryForm />;
}

/** "1 film, show, album, song or game": everything an export holds besides books. */
const otherWorks = (count: number) => `${count.toLocaleString()} ${count === 1 ? "film, show, album, song or game" : "films, shows, albums, songs or games"}`;

function ExportLibraryForm() {
  const [format, setFormat] = useState<ExportFormat>("markdown");
  const [includeArchived, setIncludeArchived] = useState(true);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const run = async (close: () => void) => {
    close();
    setRunning(true);
    setError("");
    setStatus(format === "markdown" ? "Choose a folder for the Markdown files." : "Choose where to save the file.");
    try {
      if (format === "markdown") {
        const result = await window.leaflogue.exports.createMarkdown({ includeArchived });
        setStatus(result
          ? `Saved ${countOf(result.booksExported, "book")}${result.worksExported > 0 ? ` and ${otherWorks(result.worksExported)}` : ""} as Markdown in “${result.folderName}”.`
          : "Export cancelled. No files were written.");
      } else {
        const result = await window.leaflogue.exports.create();
        setStatus(result
          ? `Exported ${countOf(result.booksExported, "book")}, ${result.worksExported > 0 ? `${otherWorks(result.worksExported)}, ` : ""}${countOf(result.highlightsExported, "quote")}, and ${countOf(result.notesExported, "reflection")} to ${result.fileName}.`
          : "Export cancelled. No file was written.");
      }
    } catch {
      setStatus("");
      setError("Leaflogue could not export your library. Nothing was left behind.");
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className={`ll-export ${styles.export}`}>
      <Dialog label={running ? "Exporting…" : "Export your library"} title="Export your library" secondary disabled={running}>
        {(close) => (
          <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void run(close); }}>
            <fieldset className={styles.exportChoices}>
              <legend className="ll-label">Format</legend>
              <label className={styles.exportChoice}>
                <input type="radio" name="export-format" checked={format === "markdown"} onChange={() => setFormat("markdown")} />
                <span><strong>Markdown</strong><small>One file per book, film, show, album, song or game, plus a single library.md, for notes apps like Obsidian or for pasting into an AI tool.</small></span>
              </label>
              <label className={styles.exportChoice}>
                <input type="radio" name="export-format" checked={format === "json"} onChange={() => setFormat("json")} />
                <span><strong>JSON</strong><small>Everything in one file, including organisation and reading history, so another Leaflogue library can import it.</small></span>
              </label>
            </fieldset>
            {format === "markdown" && (
              <label className={styles.checkRow}>
                <input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)} />
                Include archived items
              </label>
            )}
            <p className="ll-muted">Leaflogue never uploads an export. Exports are not backups: they leave out settings, keys, and sync setup.</p>
            <div className={styles.actions}>
              <button type="submit" className="ll-button">Export</button>
              <button type="button" className="ll-button-secondary" onClick={close}>Cancel</button>
            </div>
          </form>
        )}
      </Dialog>
      <span role="status" className={`ll-muted ${styles.exportStatus}`}>{status}</span>
      <InlineError>{error}</InlineError>
    </div>
  );
}
