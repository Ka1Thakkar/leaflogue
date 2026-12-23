import type { RemoteProviderId, RemoteSetupInput } from "./remote-providers";
export const WINDOW_OPEN_CHANNEL = "window:open";
export const WINDOW_REOPEN_CHANNEL = "window:reopen";
export const WORKSPACE_SETTINGS_CHANNEL = "window:workspace-settings";
export const BACKGROUND_SETTINGS_CHANNEL = "window:background-settings";
export const LIBRARY_CHANGED_CHANNEL = "library:changed";
export type EntityId<Kind extends string> = string & { readonly __kind: Kind };

export type BookId = EntityId<"book">;
export type HighlightId = EntityId<"highlight">;
export type NoteId = EntityId<"note">;
export type CollectionId = EntityId<"collection">;
export type TagId = EntityId<"tag">;
export type ThreadId = EntityId<"thread">;
export type DailySelectionId = EntityId<"daily-selection">;
export type ReadingStatusEventId = EntityId<"reading-status-event">;
export type ImportConflictId = EntityId<"import-conflict">;
export type SyncConflictId = EntityId<"sync-conflict">;

export type ReadingStatus = "unread" | "reading" | "finished" | "paused";

/** Stable provider-neutral key for case-insensitive collection and tag names. */
export function normalizeOrganizationName(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

/** A collection, tag or thread name as stored: spaces collapsed, required, and within `maximum` both raw and normalized. */
export function organizationName(value: string, label: string, maximum: number): string {
  const name = value.trim().replace(/\s+/gu, " ");
  if (!name) throw new Error(`${label} name is required`);
  if (name.length > maximum || normalizeOrganizationName(name).length > maximum) {
    throw new Error(`${label} name is too long`);
  }
  return name;
}

/** An optional organization description: trimmed, and absent when blank. */
export function organizationOptionalText(value: string | undefined, label: string, maximum: number): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (text.length > maximum) throw new Error(`${label} is too long`);
  return text || undefined;
}

export interface FeatureFlags {
  readonly ai: boolean;
  readonly metadata: boolean;
  readonly sync: boolean;
}

/** Where the interface runs: the desktop app, or the web app over a hosted backend. */
export type SystemHost =
  | { readonly kind: "desktop" }
  | {
    readonly kind: "web";
    readonly backend: "convex" | "server";
    readonly account?: string;
    /** On Convex, the deployment the reader chose. */
    readonly deployment?: string;
    /**
     * Whether readers may build, import, and share custom widgets. Off unless
     * whoever deploys the web app adds widget support and switches it on.
     */
    readonly customWidgets?: boolean;
  };

export interface SystemCapabilities {
  /** Absent in the desktop app. */
  readonly host?: SystemHost;
  readonly appVersion: string;
  readonly databaseSchemaVersion: number;
  readonly features: FeatureFlags;
  readonly persistenceAvailable: boolean;
  readonly setupRequired: boolean;
  readonly platform: "linux" | "darwin" | "win32";
  readonly storagePaths: {
    readonly configFile: string;
    readonly libraryFile: string;
    readonly cacheDirectory: string;
    readonly stateDirectory: string;
  };
}

export interface Book {
  readonly id: BookId;
  readonly title: string;
  readonly authors: readonly string[];
  readonly description?: string;
  readonly publisher?: string;
  readonly series?: string;
  readonly seriesNumber?: string;
  readonly language?: string;
  readonly isbn13?: string;
  readonly coverUrl?: string;
  readonly status: ReadingStatus;
  readonly completedOn?: string;
  readonly archived: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly highlightCount: number;
}

export interface CatalogBook {
  readonly provider: "google-books" | "open-library";
  /** The provider's own ID for the record. */
  readonly providerId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly isbn13?: string;
  readonly description?: string;
  readonly publisher?: string;
  readonly language?: string;
  readonly coverUrl?: string;
}

export interface CatalogSearch {
  readonly items: readonly CatalogBook[];
  readonly source: "google-books" | "open-library";
}

/** The media other than books that can be looked up online. */
export const CATALOG_WORK_MEDIA = ["film", "show", "album", "recording", "game"] as const;
export type CatalogWorkMedium = typeof CATALOG_WORK_MEDIA[number];

/** A film, show, album, song or game found online, to fill the add form with. */
export interface CatalogWork {
  readonly provider: "wikidata";
  /** Wikidata's item ID, such as Q20022969. */
  readonly providerId: string;
  readonly medium: CatalogWorkMedium;
  readonly title: string;
  /** Director, creator, artist or developer, as the medium names them. */
  readonly authors: readonly string[];
  readonly releaseYear?: number;
  readonly durationSeconds?: number;
  /** The first few cast members, for films and shows. */
  readonly cast?: readonly string[];
  readonly coverUrl?: string;
  /** A show's TVmaze ID (Wikidata P8600), from which its episodes can be listed. */
  readonly tvmazeId?: number;
}

/** A show on TVmaze, offered for the reader to confirm before its episodes are added. */
export interface CatalogShowListing {
  readonly tvmazeId: number;
  readonly title: string;
  readonly premieredYear?: number;
  /** The channel or service it aired on, to tell same-named shows apart. */
  readonly network?: string;
}

/** An album release on MusicBrainz, offered for the reader to confirm before its songs are added. */
export interface CatalogAlbumListing {
  /** MusicBrainz's release ID, a UUID. */
  readonly releaseId: string;
  readonly title: string;
  readonly artist?: string;
  readonly year?: number;
  readonly trackCount?: number;
  /** Where and how it was released ("GB · CD"), to tell editions apart. */
  readonly edition?: string;
}

/** Add an album's songs from a MusicBrainz release the reader confirmed. */
export interface AddCatalogTracks {
  readonly albumId: WorkId;
  readonly releaseId: string;
}

/** Find a song's lyrics on LRCLIB and keep the best match as its lyrics. */
export interface FindCatalogLyrics {
  readonly workId: WorkId;
  /** The lyrics' revision being replaced, or null when the song has none yet. */
  readonly expectedRevision: number | null;
  /** False shows what was found without writing it to the library; see `UNKEPT_SOURCE_REVISION`. */
  readonly keep: boolean;
}

/**
 * The revision of lyrics or subtitles fetched to read but not kept, because
 * the reader chose not to keep online text on this computer. Nothing is
 * stored, so there is nothing to replace or remove.
 */
export const UNKEPT_SOURCE_REVISION = 0;

/** Subtitles on OpenSubtitles for one film or episode, offered for the reader to choose. */
export interface CatalogSubtitleListing {
  readonly fileId: number;
  /** The release the subtitles were timed against, such as a Blu-ray rip's name. */
  readonly release: string;
  readonly language: string;
  readonly downloads: number;
  readonly hearingImpaired: boolean;
}

/** Download one listed subtitle file and keep it as the work's transcript. */
export interface SaveCatalogSubtitles {
  readonly workId: WorkId;
  readonly fileId: number;
  readonly expectedRevision: number | null;
  /** False shows the subtitles without writing them to the library. */
  readonly keep: boolean;
}

/**
 * The reader's own OpenSubtitles key and language. The key never leaves this
 * device except to OpenSubtitles, and is never shown again once saved.
 */
export interface SubtitleSettings {
  /** Whether a key is saved here, read from OPENSUBTITLES_API_KEY, or missing. */
  readonly key: "saved" | "environment" | "missing";
  /** Two-letter language code subtitles are searched in. */
  readonly language: string;
}

export interface SubtitleSettingsInput {
  readonly apiKey?: string;
  readonly clearApiKey?: boolean;
  readonly language: string;
}

/** Add a show's episodes listed on TVmaze; the show must be one the reader chose or confirmed. */
export interface AddCatalogEpisodes {
  readonly showId: WorkId;
  readonly tvmazeId: number;
}

export interface CatalogWorkSearch {
  readonly items: readonly CatalogWork[];
  readonly source: "wikidata";
}

export interface NewBook {
  readonly title: string;
  readonly authors?: readonly string[];
  readonly isbn13?: string;
}

/**
 * Online creation receives the stable client-generated ID so a later sync
 * adapter can replay the same operation without inventing a second book.
 */
export interface CreateBook extends NewBook {
  readonly id: BookId;
}

export const HIGHLIGHT_COLOURS = ["yellow", "green", "blue", "pink", "purple"] as const;
export type HighlightColour = typeof HIGHLIGHT_COLOURS[number];
/** Only semantic names are persisted; each client adapts them to its theme. */
export function normalizeHighlightColour(value: unknown): HighlightColour | undefined {
  if (value === undefined) return undefined;
  if (HIGHLIGHT_COLOURS.some((colour) => colour === value)) return value as HighlightColour;
  throw new Error("Choose a supported highlight colour.");
}

export interface NewHighlight {
  readonly bookId: BookId;
  readonly text: string;
  readonly colour?: HighlightColour;
  readonly sourceLocation?: string;
  readonly location?: import("./works").QuoteLocation;
  /** Optional reader note created atomically with the passage. */
  readonly noteMarkdown?: string;
}

export interface UpdateHighlight {
  readonly id: HighlightId;
  readonly bookId: BookId;
  readonly text: string;
  readonly colour?: HighlightColour;
  readonly sourceLocation?: string;
  /** Omitted keeps the saved location; null explicitly clears it. */
  readonly location?: import("./works").QuoteLocation | null;
  readonly expectedRevision: number;
}

export interface NewNote {
  readonly bookId: BookId;
  readonly highlightId?: HighlightId;
  readonly markdown: string;
  /**
   * Who wrote it. Defaults to the reader. Only an importer writes "import",
   * so it is not offered here: an imported note has an original to reset to,
   * and a note created through this contract has none.
   */
  readonly origin?: "reader" | "ai";
}

export interface UpdateNote {
  readonly id: NoteId;
  readonly bookId: BookId;
  readonly markdown: string;
  readonly expectedRevision: number;
}

/** Bibliographic fields a reader can edit; each is also a resettable field. */
export type BookMetadataField = "title" | "authors" | "description" | "publisher" | "series" | "seriesNumber" | "language" | "isbn13" | "coverUrl";

/**
 * Replace a book's bibliographic metadata as one revision-checked edit. An
 * omitted optional field is cleared. Reading status, archive state, and
 * passages are unaffected.
 */
export interface UpdateBookMetadata {
  readonly id: BookId;
  readonly expectedRevision: number;
  readonly title: string;
  readonly authors: readonly string[];
  readonly description?: string;
  readonly publisher?: string;
  readonly series?: string;
  readonly seriesNumber?: string;
  readonly language?: string;
  readonly isbn13?: string;
  readonly coverUrl?: string;
}

/** The latest values an import source supplied for a book, for field reset. */
export interface BookMetadataSource {
  readonly sourceName: string;
  readonly lastSeenAt: number;
  readonly values: {
    readonly title: string;
    readonly authors: readonly string[];
    readonly description?: string;
    readonly publisher?: string;
    readonly series?: string;
    readonly seriesNumber?: string;
    readonly language?: string;
    readonly isbn13?: string;
    readonly coverUrl?: string;
  };
}

/** The latest version an import source supplied for a passage. */
export interface HighlightSource {
  readonly sourceName: string;
  readonly text: string;
  readonly location?: string;
  readonly note?: string;
  /** Whether the passage or its imported note currently differs from it. */
  readonly differs: boolean;
  /** Opaque binding to the source and attached-note state the reader reviewed. */
  readonly resetToken: string;
}

export interface ResetHighlightToSource {
  readonly id: HighlightId;
  readonly bookId: BookId;
  readonly expectedRevision: number;
  readonly resetToken: string;
}

/**
 * Deleting a passage records a synced tombstone rather than erasing the row.
 * Its notes are tombstoned with it, and its thread and tag memberships are
 * removed; re-importing its source never restores it.
 */
export interface DeleteHighlight {
  readonly id: HighlightId;
  readonly bookId: BookId;
  readonly expectedRevision: number;
}

export interface DeleteNote {
  readonly id: NoteId;
  readonly bookId: BookId;
  readonly expectedRevision: number;
}

export interface AnnotationDeletionReceipt {
  readonly bookId: BookId;
  readonly bookRevision: number;
  /** The tombstoned entity's revision. */
  readonly revision: number;
  readonly notesDeleted: number;
  /**
   * Whether every attached note is now tombstoned. A passage created by this
   * application cannot exceed the active-note bound, so this is always true for
   * SQLite and PostgreSQL, which delete in one transaction. A passage that
   * predates the bound is drained in batches on Convex, where one transaction
   * cannot read unbounded rows; the caller repeats the deletion until this
   * reports true rather than being refused outright.
   */
  readonly complete: boolean;
}

export interface DeleteBook {
  readonly id: BookId;
  readonly expectedRevision: number;
}

export interface SetBookArchived {
  readonly id: BookId;
  readonly archived: boolean;
  readonly expectedRevision: number;
}

export interface BookArchiveChange {
  readonly bookId: BookId;
  readonly archived: boolean;
  readonly revision: number;
  readonly updatedAt: number;
}

/**
 * Where a status change came from. This is synced, so it is a fixed list and
 * deliberately not tied to `ImportProvider`: imports set a book's status
 * directly and never add events, so newer import providers do not appear here.
 */
export type ReadingStatusSource = "reader" | "merge" | "kindle" | "kobo" | "portable";

export interface ReadingStatusEvent {
  readonly id: ReadingStatusEventId;
  readonly bookId: BookId;
  readonly status: ReadingStatus;
  readonly source: ReadingStatusSource;
  readonly changedAt: number;
  readonly completedOn?: string;
  readonly bookRevision: number;
}

export interface SetBookReadingStatus {
  readonly id: BookId;
  readonly status: ReadingStatus;
  readonly expectedRevision: number;
}

export interface SetBookCompletionDate {
  readonly id: BookId;
  readonly completedOn?: string;
  readonly expectedRevision: number;
}

export interface BookReadingStatusChange {
  readonly changed: boolean;
  readonly book: Book;
  readonly event?: ReadingStatusEvent;
}

export interface ReadingStatusHistoryPage {
  readonly events: readonly ReadingStatusEvent[];
  readonly hasMore: boolean;
}

export interface Thread {
  readonly id: ThreadId;
  readonly name: string;
  readonly description?: string;
  readonly passageCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

/**
 * The thread list's figures, counted in the library: per thread, the works
 * its live passages come from and when one was last added; across threads,
 * the works connected and the passages in any thread.
 */
export interface ThreadOverview {
  readonly threads: readonly { readonly id: ThreadId; readonly works: number; readonly lastAddedAt?: number }[];
  readonly connectedWorks: number;
  readonly threadedPassages: number;
}

export interface NewThread {
  readonly name: string;
  readonly description?: string;
}

export interface CreateThread extends NewThread {
  readonly id: ThreadId;
}

export interface UpdateThread extends NewThread {
  readonly id: ThreadId;
  readonly expectedRevision: number;
}

export interface DeleteThread {
  readonly id: ThreadId;
  readonly expectedRevision: number;
}

export interface ThreadPassage {
  readonly highlightId: HighlightId;
  readonly bookId: BookId;
  readonly bookTitle: string;
  readonly authors: readonly string[];
  readonly text: string;
  readonly colour?: HighlightColour;
  readonly sourceLocation?: string;
  readonly notes: readonly Note[];
  readonly addedAt: number;
}

export interface ThreadDetails {
  readonly thread: Thread;
  readonly passages: readonly ThreadPassage[];
}

export interface ThreadHighlightMembership {
  readonly threadId: ThreadId;
  readonly highlightId: HighlightId;
  readonly addedAt: number;
}

export interface SetHighlightThreadMembership {
  readonly bookId: BookId;
  readonly highlightId: HighlightId;
  readonly threadIds: readonly ThreadId[];
  readonly expectedHighlightRevision: number;
}

export interface ThreadMembershipReceipt {
  readonly changed: boolean;
  readonly bookId: BookId;
  readonly highlightId: HighlightId;
  readonly highlightRevision: number;
  readonly threadIds: readonly ThreadId[];
}

export interface DailySelection {
  readonly id: DailySelectionId;
  readonly localDay: string;
  readonly timezone: string;
  readonly highlightId?: HighlightId;
  readonly candidateDigest: string;
  readonly recentHighlightIds: readonly HighlightId[];
  readonly selectedAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface DailyPassage {
  readonly highlightId: HighlightId;
  readonly bookId: BookId;
  readonly bookTitle: string;
  readonly authors: readonly string[];
  readonly text: string;
  readonly colour?: HighlightColour;
  readonly sourceLocation?: string;
  /** The quote's work when it is not a book. Absent from older hosts. */
  readonly medium?: import("./works").WorkMedium;
  /** Where in its work the quote was marked: a time, page or scene. */
  readonly location?: import("./works").QuoteLocation;
  readonly notes: readonly Note[];
}

export interface DailyHighlight {
  readonly selection: DailySelection;
  readonly passage: DailyPassage;
  readonly hasAlternatives: boolean;
}

export interface EnsureDailyHighlight {
  readonly timezone: string;
  readonly another?: boolean;
}

export interface EnsureDailySelection extends EnsureDailyHighlight {
  readonly id: DailySelectionId;
}

export interface MergeBooks {
  readonly sourceBookId: BookId;
  readonly targetBookId: BookId;
  readonly expectedSourceRevision: number;
  readonly expectedTargetRevision: number;
}

export interface MergeBooksReceipt {
  readonly sourceBookId: BookId;
  readonly targetBookId: BookId;
  readonly highlightsMoved: number;
  readonly notesMoved: number;
  readonly sourceRevision: number;
  readonly targetRevision: number;
}

export interface Note {
  readonly id: NoteId;
  readonly bookId: BookId;
  readonly highlightId?: HighlightId;
  readonly markdown: string;
  readonly origin: "reader" | "import" | "ai";
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface Highlight {
  readonly id: HighlightId;
  readonly bookId: BookId;
  readonly text: string;
  readonly colour?: HighlightColour;
  readonly sourceLocation?: string;
  readonly location?: import("./works").QuoteLocation;
  readonly sourceCreatedAt?: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly notes: readonly Note[];
}

export interface BookContents {
  readonly book: Book;
  readonly highlights: readonly Highlight[];
  readonly standaloneNotes: readonly Note[];
}

export const MAX_HIGHLIGHT_PAGE = 100;
export const MAX_HIGHLIGHT_SEARCH_LENGTH = 200;
/** Shared active-note bound that keeps provider mutations predictably atomic. */
export const MAX_NOTES_PER_HIGHLIGHT = 200;
/** UTF-8 body ceiling that keeps the worst valid Convex note cascade bounded. */
export { MAX_NOTE_BYTES } from "./validation";

/**
 * The device ID recorded for edits made in a web client, on every backend.
 * Sync orders writers by revision and breaks ties by device ID, so when the
 * web and a desktop edit the same thing from the same starting point, the
 * desktop's edit wins and the web's is kept as a reviewable conflict.
 */
export const WEB_DEVICE_ID = "00000000-0000-4000-8000-000000000001";

/**
 * A bounded, read-only passage query shared by the book workspace and the
 * cross-book Highlights destination. Date bounds are half-open epoch
 * milliseconds so the caller decides which local day they represent.
 */
export interface HighlightQuery {
  readonly bookId?: BookId;
  /**
   * With `bookId`, also the works inside it by their containment links: a
   * show's episodes, an album's songs. Each entry stays its own work's.
   */
  readonly includeContained?: boolean;
  /**
   * Whose quotes the shared list holds: one medium, or `any` for every one.
   * Left out, it keeps to books, as the web server does. A `bookId` overrides it.
   */
  readonly medium?: WorkMedium | "any";
  readonly search?: string;
  readonly source?: "imported" | "manual";
  readonly notes?: "with" | "without";
  readonly tagId?: TagId;
  readonly dateKind?: "created" | "imported";
  readonly dateFrom?: number;
  readonly dateBefore?: number;
  /** `relevance` is an internal search mode and requires a non-empty search. */
  readonly sort?: "oldest" | "newest" | "updated" | "relevance";
  readonly offset?: number;
  readonly limit?: number;
}

export interface HighlightListEntry extends Highlight {
  readonly bookTitle: string;
  readonly authors: readonly string[];
  /** The medium of the quote's work when it is not a book; absent for book passages. */
  readonly medium?: WorkMedium;
  readonly imported: boolean;
  readonly tagIds: readonly TagId[];
}

/** Reflections on a whole work, from across the library, newest first. */
export interface ReflectionQuery {
  readonly medium?: WorkMedium | "any";
  readonly bookId?: BookId;
  /**
   * With `bookId`, also the works inside it by their containment links: a
   * show's episodes, an album's songs. Each entry stays its own work's.
   */
  readonly includeContained?: boolean;
  readonly offset?: number;
  readonly limit?: number;
}

export interface ReflectionListEntry extends Note {
  readonly bookTitle: string;
  readonly authors: readonly string[];
  /** The medium of the reflection's work when it is not a book. */
  readonly medium?: WorkMedium;
}

export interface ReflectionPage {
  readonly entries: readonly ReflectionListEntry[];
  readonly hasMore: boolean;
}

export interface HighlightPage {
  readonly entries: readonly HighlightListEntry[];
  readonly hasMore: boolean;
}

export interface Collection {
  readonly id: CollectionId;
  readonly name: string;
  readonly description?: string;
  readonly bookCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface Tag {
  readonly id: TagId;
  readonly name: string;
  readonly color?: string;
  readonly bookCount: number;
  readonly highlightCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface BookOrganization {
  readonly bookId: BookId;
  readonly collectionIds: readonly CollectionId[];
  readonly tagIds: readonly TagId[];
  readonly highlightTags: readonly {
    readonly highlightId: HighlightId;
    readonly tagIds: readonly TagId[];
  }[];
}

export interface NewCollection {
  readonly name: string;
  readonly description?: string;
}

export interface CreateCollection extends NewCollection {
  readonly id: CollectionId;
}

export interface NewTag {
  readonly name: string;
  readonly color?: string;
}

export interface CreateTag extends NewTag {
  readonly id: TagId;
}

export interface UpdateCollection extends NewCollection {
  readonly id: CollectionId;
  readonly expectedRevision: number;
}

export interface UpdateTag extends NewTag {
  readonly id: TagId;
  readonly expectedRevision: number;
}

export interface DeleteCollection {
  readonly id: CollectionId;
  readonly expectedRevision: number;
}

export interface DeleteTag {
  readonly id: TagId;
  readonly expectedRevision: number;
}

export interface SetBookCollectionMembership {
  readonly bookId: BookId;
  readonly collectionId: CollectionId;
  readonly included: boolean;
}

export interface SetBookTagMembership {
  readonly bookId: BookId;
  readonly tagId: TagId;
  readonly included: boolean;
}

/** The longest a thread or tag name may be; the write APIs and the Assistant's suggestions share them. */
export const MAX_THREAD_NAME_LENGTH = 120;
export const MAX_TAG_NAME_LENGTH = 80;

export interface SetHighlightTagMembership {
  readonly bookId: BookId;
  readonly highlightId: HighlightId;
  readonly tagId: TagId;
  readonly included: boolean;
  /** When given, the quote must still be at this revision: a suggestion made before it was edited is refused. */
  readonly expectedHighlightRevision?: number;
}

export interface OrganizationMembershipReceipt {
  readonly changed: boolean;
  readonly included: boolean;
  readonly bookId: BookId;
  readonly bookRevision: number;
  readonly containerId: CollectionId | TagId;
  readonly containerRevision: number;
  readonly highlightId?: HighlightId;
}

export interface LibraryRepository {
  /** Run related reads against one coherent repository snapshot. */
  readSnapshot<T>(read: () => T): T;
  createBook(input: NewBook): Book;
  updateBookMetadata(input: UpdateBookMetadata): Book;
  getBook(id: BookId): Book | undefined;
  getBookContents(id: BookId): BookContents | undefined;
  listHighlights(query: HighlightQuery): HighlightPage;
  listReflections(query: ReflectionQuery): ReflectionPage;
  listBooks(options?: { readonly includeArchived?: boolean }): readonly Book[];
  createHighlight(input: NewHighlight): Highlight;
  updateHighlight(input: UpdateHighlight): Highlight;
  createNote(input: NewNote): Note;
  updateNote(input: UpdateNote): Note;
  deleteHighlight(input: DeleteHighlight): AnnotationDeletionReceipt;
  deleteNote(input: DeleteNote): AnnotationDeletionReceipt;
  deleteBook(input: DeleteBook): void;
  setBookArchived(input: SetBookArchived): BookArchiveChange;
  iterateReadingStatusHistory(id: BookId): Iterable<ReadingStatusEvent>;
  listReadingStatusHistory(id: BookId, options?: { readonly limit?: number }): readonly ReadingStatusEvent[];
  setBookReadingStatus(input: SetBookReadingStatus): BookReadingStatusChange;
  setBookCompletionDate(input: SetBookCompletionDate): Book;
  listThreads(): readonly Thread[];
  listThreadHighlightMemberships(): readonly ThreadHighlightMembership[];
  getThread(id: ThreadId): ThreadDetails | undefined;
  getHighlightThreadIds(bookId: BookId, highlightId: HighlightId): readonly ThreadId[];
  createThread(input: NewThread): Thread;
  updateThread(input: UpdateThread): Thread;
  deleteThread(input: DeleteThread): void;
  setHighlightThreadMembership(input: SetHighlightThreadMembership): ThreadMembershipReceipt;
  listDailySelections(): readonly DailySelection[];
  getDailyHighlight(timezone: string): DailyHighlight | undefined;
  ensureDailyHighlight(input: EnsureDailyHighlight): DailyHighlight | undefined;
  mergeBooks(input: MergeBooks): MergeBooksReceipt;
  listCollections(): readonly Collection[];
  listTags(): readonly Tag[];
  getBookOrganization(id: BookId): BookOrganization | undefined;
  createCollection(input: NewCollection): Collection;
  updateCollection(input: UpdateCollection): Collection;
  deleteCollection(input: DeleteCollection): void;
  createTag(input: NewTag): Tag;
  updateTag(input: UpdateTag): Tag;
  deleteTag(input: DeleteTag): void;
  setBookCollectionMembership(input: SetBookCollectionMembership): BookOrganization;
  setBookTagMembership(input: SetBookTagMembership): BookOrganization;
  setHighlightTagMembership(input: SetHighlightTagMembership): BookOrganization;
}

export type HighlightMutationResult = Omit<Highlight, "notes">;

export interface OnlineLibraryMutations {
  createBook(input: CreateBook): Promise<Book>;
  updateBookMetadata(input: UpdateBookMetadata): Promise<Book>;
  createHighlight(input: NewHighlight): Promise<HighlightMutationResult>;
  updateHighlight(input: UpdateHighlight): Promise<HighlightMutationResult>;
  createNote(input: NewNote): Promise<Note>;
  updateNote(input: UpdateNote): Promise<Note>;
  deleteHighlight(input: DeleteHighlight): Promise<AnnotationDeletionReceipt>;
  deleteNote(input: DeleteNote): Promise<AnnotationDeletionReceipt>;
  deleteBook(input: DeleteBook): Promise<void>;
  setBookArchived(input: SetBookArchived): Promise<BookArchiveChange>;
  setBookReadingStatus(input: SetBookReadingStatus): Promise<BookReadingStatusChange>;
  setBookCompletionDate(input: SetBookCompletionDate): Promise<Book>;
  mergeBooks(input: MergeBooks): Promise<MergeBooksReceipt>;
}

export interface OnlineOrganizationMutations {
  createCollection(input: CreateCollection): Promise<Collection>;
  updateCollection(input: UpdateCollection): Promise<Collection>;
  deleteCollection(input: DeleteCollection): Promise<void>;
  createTag(input: CreateTag): Promise<Tag>;
  updateTag(input: UpdateTag): Promise<Tag>;
  deleteTag(input: DeleteTag): Promise<void>;
  setBookCollectionMembership(input: SetBookCollectionMembership): Promise<OrganizationMembershipReceipt>;
  setBookTagMembership(input: SetBookTagMembership): Promise<OrganizationMembershipReceipt>;
  setHighlightTagMembership(input: SetHighlightTagMembership): Promise<OrganizationMembershipReceipt>;
}

export interface OnlineThreadMutations {
  createThread(input: CreateThread): Promise<Thread>;
  updateThread(input: UpdateThread): Promise<Thread>;
  deleteThread(input: DeleteThread): Promise<void>;
  setHighlightThreadMembership(input: SetHighlightThreadMembership): Promise<ThreadMembershipReceipt>;
}

export interface OnlineDailySelectionMutations {
  ensureDailySelection(input: EnsureDailySelection): Promise<DailySelection>;
}

export { CONVEX_SCHEMA_VERSION, CONVEX_MUTATION_CONTRACT_VERSION } from "./convex-version";

/** Books and passages carry their complete organization membership sets.
 * Membership changes advance both the owning container and member revision, so
 * links never need unstable composite change identifiers and a fresh replica
 * can reconstruct them without a separate change stream.
 */
export const SYNC_ENTITY_TYPES = Object.freeze(["book", "highlight", "note", "collection", "tag", "thread", "daily-selection", "work-link", "setting"] as const);
export type SyncEntityType = typeof SYNC_ENTITY_TYPES[number];
export function isSyncEntityType(value: unknown): value is SyncEntityType {
  return (SYNC_ENTITY_TYPES as readonly unknown[]).includes(value);
}
export type SyncOperation = "upsert" | "tombstone";
export const MAX_SYNC_CHANGE_PAGE = 100;
/** Keeps one owner snapshot bounded while still allowing unusually rich organization. */
export const MAX_SYNC_ORGANIZATION_MEMBERSHIPS = 1_000;
/** Reading-status events kept per book on every provider, so a book snapshot stays bounded. */
export const MAX_STATUS_EVENTS_PER_BOOK = 1_000;
/** Wire and replay bound: headroom for events several devices added concurrently. */
export const MAX_SYNCED_STATUS_EVENTS_PER_BOOK = 2 * MAX_STATUS_EVENTS_PER_BOOK;
/** A passage belongs to at most this many threads on every provider. */
export const MAX_THREADS_PER_HIGHLIGHT = 20;

/** A remote change cursor is valid only within its library generation. */
export interface SyncCursor {
  readonly generation: number;
  readonly afterSequence: number;
  /** Provider-issued identity of sequence zero or the last consumed change. */
  readonly checkpoint?: string;
}

/**
 * A stable outbox operation identity is `${deviceId}:${sequence}`. Providers
 * must acknowledge it idempotently; they must never infer acknowledgement from
 * an entity revision alone.
 */
export interface SyncOutboxEntry {
  readonly sequence: number;
  readonly deviceId: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly revision: number;
  readonly operation: SyncOperation;
  readonly createdAt: number;
}

export interface SyncChange {
  readonly sequence: number;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly revision: number;
  readonly changedAt: number;
  /** Provider-issued identity of this exact history position. */
  readonly checkpoint?: string;
}

export interface SyncChangePage {
  readonly changes: readonly SyncChange[];
  readonly nextCursor: SyncCursor;
  readonly isDone: boolean;
  readonly resetRequired: boolean;
}

/**
 * One change another device made, replayed into a provider. This is deliberately
 * not the interactive mutation shape: those are guarded by `expectedRevision`
 * against the row the provider holds, which is right for a single writer and
 * wrong for a replay, where `deviceRevision` counts only the sending device's
 * edits. See ADR 0005.
 */
export interface SyncedBookUpsert {
  readonly entityType: "book";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly book: Book;
  readonly work?: import("./works").SyncedWorkFields;
  readonly collectionIds: readonly CollectionId[];
  readonly tagIds: readonly TagId[];
  /**
   * The book's complete reading-status history, oldest first. Events are an
   * immutable, grow-only set keyed by ID: receivers merge them even when this
   * change loses to a concurrent one, and only a winning snapshot may move an
   * existing event to this book (as after a merge). Absent only from an older
   * provider that cannot store history.
   */
  readonly statusEvents?: readonly ReadingStatusEvent[];
}

export interface SyncedBookTombstone {
  readonly entityType: "book";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: BookId;
}

export interface SyncedHighlightUpsert {
  readonly entityType: "highlight";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly highlight: HighlightMutationResult;
  readonly tagIds: readonly TagId[];
  /**
   * Complete thread membership; a thread never owns or deletes its passages.
   * Absent only from an older provider that cannot store threads, in which
   * case the receiver keeps the thread links it already has.
   */
  readonly threadIds?: readonly ThreadId[];
}

export interface SyncedHighlightTombstone {
  readonly entityType: "highlight";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: HighlightId;
  readonly bookId: BookId;
}

export interface SyncedNoteUpsert {
  readonly entityType: "note";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly note: Note;
  /**
   * A reflection's complete tag and thread membership (always empty for a
   * passage's own note). Absent only from a provider that cannot store it, in
   * which case the receiver keeps the memberships it already has.
   */
  readonly tagIds?: readonly TagId[];
  readonly threadIds?: readonly ThreadId[];
}

export interface SyncedNoteTombstone {
  readonly entityType: "note";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: NoteId;
  readonly bookId: BookId;
}

export interface SyncedCollectionUpsert {
  readonly entityType: "collection";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly collection: Collection;
}

export interface SyncedCollectionTombstone {
  readonly entityType: "collection";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: CollectionId;
}

export interface SyncedTagUpsert {
  readonly entityType: "tag";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly tag: Tag;
}

export interface SyncedTagTombstone {
  readonly entityType: "tag";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: TagId;
}

export interface SyncedThreadUpsert {
  readonly entityType: "thread";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly thread: Thread;
}

export interface SyncedThreadTombstone {
  readonly entityType: "thread";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: ThreadId;
}

/**
 * A daily pick as it syncs. `createdAt` is set once when the pick is first
 * made and never changes, so every node decides a same-day collision the same
 * way regardless of the order it saw the two picks.
 */
export interface SyncedDailySelection extends DailySelection {
  readonly createdAt: number;
}

export interface SyncedDailySelectionUpsert {
  readonly entityType: "daily-selection";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly dailySelection: SyncedDailySelection;
}

/** A pick retired because another pick for the same day and time zone won. */
export interface SyncedDailySelectionTombstone {
  readonly entityType: "daily-selection";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: DailySelectionId;
}

/**
 * Whether `candidate` keeps a slot only one entity may hold (a day's pick, a
 * pair of linked works) against `other`: the earlier `createdAt` wins, then the
 * lower ID. Both fields are immutable, so every node settles it the same way.
 */
export function earlierCreatedWins(
  candidate: { readonly id: string; readonly createdAt: number },
  other: { readonly id: string; readonly createdAt: number },
): boolean {
  return candidate.createdAt < other.createdAt || (candidate.createdAt === other.createdAt && candidate.id < other.id);
}

/** Whether `candidate` keeps a (day, time zone) slot against `other`. */
export const dailySelectionWins = earlierCreatedWins;

/**
 * A link between two works. Two devices can link the same works (or file one
 * episode under two shows) while offline; the earlier link keeps the slot and
 * the other is retired on every node, whichever arrives first.
 */
export interface SyncedWorkLinkUpsert {
  readonly entityType: "work-link";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly link: import("./works").WorkLink;
}

export interface SyncedWorkLinkTombstone {
  readonly entityType: "work-link";
  readonly operation: "tombstone";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly entityId: import("./works").WorkLinkId;
}

/**
 * Library-wide preferences that sync, with last writer wins. Every other
 * setting lives only in that device's config.json. Each key has one identity
 * on every replica, so independent devices claim the same entity.
 */
export interface LibrarySettingValues {
  readonly "daily.media": readonly import("./works").WorkMedium[];
}
export type LibrarySettingKey = keyof LibrarySettingValues;
export const LIBRARY_SETTING_IDS: Readonly<Record<LibrarySettingKey, string>> = Object.freeze({
  "daily.media": "785ca8aa-f932-4861-8c2f-5c600575e904",
});
export type LibrarySetting = { [K in LibrarySettingKey]: {
  readonly id: string;
  readonly key: K;
  readonly value: LibrarySettingValues[K];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
} }[LibrarySettingKey];

/** Settings are never deleted, so they have no tombstone. */
export interface SyncedSettingUpsert {
  readonly entityType: "setting";
  readonly operation: "upsert";
  readonly deviceId: string;
  readonly deviceRevision: number;
  readonly setting: LibrarySetting;
}

export type SyncedChange = SyncedBookUpsert | SyncedBookTombstone |
  SyncedHighlightUpsert | SyncedHighlightTombstone | SyncedNoteUpsert | SyncedNoteTombstone |
  SyncedCollectionUpsert | SyncedCollectionTombstone | SyncedTagUpsert | SyncedTagTombstone |
  SyncedThreadUpsert | SyncedThreadTombstone | SyncedDailySelectionUpsert | SyncedDailySelectionTombstone |
  SyncedWorkLinkUpsert | SyncedWorkLinkTombstone | SyncedSettingUpsert;

/** Both works a link joins; a link waits for both and dies with either. */
export function syncedLinkedWorkIds(change: SyncedChange): readonly BookId[] {
  return change.entityType === "work-link" && change.operation === "upsert" ? [change.link.fromWorkId, change.link.toWorkId] : [];
}

/** Annotation upserts inherit their parent's deletion; an absent parent still requires ordered replay. */
export function syncedParentBookId(change: SyncedChange): BookId | undefined {
  if (change.operation !== "upsert") return undefined;
  if (change.entityType === "highlight") return change.highlight.bookId;
  if (change.entityType === "note") return change.note.bookId;
  return undefined;
}

/** The identity of the entity a replayed change writes or deletes. */
export function syncedEntityId(change: SyncedChange): string {
  if (change.operation === "tombstone") return change.entityId;
  if (change.entityType === "book") return change.book.id;
  if (change.entityType === "highlight") return change.highlight.id;
  if (change.entityType === "note") return change.note.id;
  if (change.entityType === "collection") return change.collection.id;
  if (change.entityType === "tag") return change.tag.id;
  if (change.entityType === "thread") return change.thread.id;
  if (change.entityType === "work-link") return change.link.id;
  if (change.entityType === "setting") return change.setting.id;
  return change.dailySelection.id;
}

/**
 * The reader's own writing a change carries, validated: a passage's text or a
 * note's Markdown. These are the bodies sync never discards silently (ADR 0005).
 */
export function syncedBody(change: SyncedChange): string | undefined {
  if (change.operation === "tombstone" || (change.entityType !== "highlight" && change.entityType !== "note")) return undefined;
  return change.entityType === "highlight"
    ? requiredText(change.highlight.text, "Highlight", 100_000)
    : requiredNote(change.note.markdown);
}

/**
 * Whether a replayed change took effect. "superseded" is an ordinary outcome,
 * not a failure: a delivery that arrives twice, or after a change that already
 * won the entity, leaves the provider as it found it.
 */
export type SyncedChangeOutcome = "applied" | "superseded";

/**
 * One transmission resolved from the outbox at send time (ADR 0005). `change`
 * carries the entity's current local state; `entries` are the pending outbox
 * operations it discharges once the provider accepts it. A parent sent ahead of
 * a child whose state now references it carries no entries: its own entries are
 * still pending and will be resent, harmlessly, when they reach the front.
 */
export interface ResolvedSyncChange {
  readonly change: SyncedChange;
  readonly entries: readonly SyncOutboxEntry[];
}

/**
 * A bounded page of the outbox, resolved against current local state.
 * `superseded` entries belong to entities whose current state was written by a
 * winning incoming change after them; the provider already holds that winner,
 * any losing passage or note body was preserved locally when it arrived, and
 * there is no local state left that these entries could send.
 */
export interface ResolvedSyncBatch {
  readonly changes: readonly ResolvedSyncChange[];
  readonly superseded: readonly SyncOutboxEntry[];
  readonly hasMore: boolean;
}

export interface SyncAcknowledgement {
  readonly operationIds: readonly string[];
}

export interface SyncBookSnapshot {
  readonly contents: BookContents;
  readonly organization: BookOrganization;
  readonly readingStatusHistory: readonly ReadingStatusEvent[];
}

export interface LibrarySyncSnapshot {
  readonly format: "leaflogue-sync-snapshot";
  readonly formatVersion: 2;
  readonly generatedAt: number;
  readonly books: readonly SyncBookSnapshot[];
  readonly collections: readonly Collection[];
  readonly tags: readonly Tag[];
  readonly threads: readonly Thread[];
  readonly threadHighlightMemberships: readonly ThreadHighlightMembership[];
  readonly dailySelections: readonly DailySelection[];
}

export function syncOperationId(entry: Pick<SyncOutboxEntry, "deviceId" | "sequence">): string {
  if (!isCanonicalUuid(entry.deviceId) || !Number.isSafeInteger(entry.sequence) || entry.sequence < 1) {
    throw new Error("Sync operation identity is invalid");
  }
  return `${entry.deviceId}:${entry.sequence}`;
}

/** Reject acknowledgements that could discard an operation the adapter did not send. */
export function assertSyncAcknowledgement(
  submitted: readonly SyncOutboxEntry[],
  acknowledgement: SyncAcknowledgement,
): void {
  if (!Array.isArray(acknowledgement.operationIds) || acknowledgement.operationIds.length > submitted.length ||
      submitted.length > MAX_SYNC_CHANGE_PAGE) {
    throw new Error("Sync acknowledgement is invalid");
  }
  const submittedIds = new Set(submitted.map(syncOperationId));
  const acknowledged = new Set<string>();
  for (const operationId of acknowledgement.operationIds) {
    if (typeof operationId !== "string" || !submittedIds.has(operationId) || acknowledged.has(operationId)) {
      throw new Error("Sync acknowledgement is invalid");
    }
    acknowledged.add(operationId);
  }
}

/** Reject malformed or non-monotonic server pages before they reach local state. */
export function assertSyncChangePage(cursor: SyncCursor, page: SyncChangePage): void {
  assertSyncCursor(cursor);
  assertSyncCursor(page.nextCursor);
  if (typeof page.isDone !== "boolean" || typeof page.resetRequired !== "boolean") {
    throw new Error("Sync page flags are invalid");
  }
  if (page.resetRequired) {
    if (page.changes.length !== 0 || page.nextCursor.afterSequence !== 0 || page.isDone) {
      throw new Error("Sync reset page is invalid");
    }
    return;
  }
  if (page.changes.length > MAX_SYNC_CHANGE_PAGE) throw new Error("Sync page exceeds its limit");
  if (page.nextCursor.generation !== cursor.generation) throw new Error("Sync generation changed without reset");
  if (!page.isDone && page.changes.length === 0) throw new Error("Sync page made no progress");
  let previous = cursor.afterSequence;
  for (const change of page.changes) {
    if (!Number.isSafeInteger(change.sequence) || change.sequence <= previous ||
        !Number.isSafeInteger(change.revision) || change.revision < 1 ||
        !Number.isSafeInteger(change.changedAt) || change.changedAt < 0 ||
        !isSyncEntityType(change.entityType) || !isUuid(change.entityId) ||
        (change.checkpoint !== undefined && !isCanonicalUuid(change.checkpoint))) {
      throw new Error("Sync change is invalid");
    }
    previous = change.sequence;
  }
  if (page.nextCursor.afterSequence !== previous) throw new Error("Sync page cursor does not match its changes");
  const finalCheckpoint = page.changes.at(-1)?.checkpoint ?? cursor.checkpoint;
  if (page.nextCursor.checkpoint !== finalCheckpoint) throw new Error("Sync page checkpoint does not match its changes");
}

function assertSyncCursor(cursor: SyncCursor): void {
  if (!Number.isSafeInteger(cursor.generation) || cursor.generation < 1 ||
      !Number.isSafeInteger(cursor.afterSequence) || cursor.afterSequence < 0 ||
      (cursor.checkpoint !== undefined && !isCanonicalUuid(cursor.checkpoint))) {
    throw new Error("Sync cursor is invalid");
  }
}

export interface ImportBook {
  readonly providerRecordId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly isbn13?: string;
  readonly description?: string;
  readonly publisher?: string;
  readonly series?: string;
  readonly seriesNumber?: string;
  readonly language?: string;
  /** A status the work's medium has; any other is imported as "unread". */
  readonly status?: ReadingStatus;
  /** Films, shows, music and games: the medium, year and details. Absent for a book. */
  readonly work?: ImportWork;
  readonly coverUrl?: string;
  /** The day the work was finished, watched or played (YYYY-MM-DD), when the source knows it. */
  readonly completedOn?: string;
  readonly archived?: boolean;
  /**
   * Left out unless the reader asks for it in the review, such as a film
   * logged on Letterboxd without a review. Nothing opt-in is written by default.
   */
  readonly optIn?: boolean;
  /** When it was added to the Leaflogue library it came from. */
  readonly addedAt?: number;
}

/** The medium-specific part of an imported work, validated by the work adapters before it is stored. */
export interface ImportWork {
  readonly medium: Exclude<import("./works").WorkMedium, "book">;
  readonly releaseYear?: number;
  readonly details?: object;
}

export interface ImportAnnotation {
  readonly providerRecordId: string;
  readonly bookProviderRecordId: string;
  readonly text?: string;
  readonly note?: string;
  readonly location?: string;
  readonly createdAt?: number;
  /**
   * A reflection on a quote, given as its own record: the quote's
   * providerRecordId. Lets a quote keep more than one reflection.
   */
  readonly quoteRecordId?: string;
  /** Where in a film, song, show or game the quote comes from. */
  readonly quoteLocation?: import("./works").QuoteLocation;
  readonly colour?: HighlightColour;
  /** Who wrote a reflection; imported reflections are otherwise marked as imported. */
  readonly origin?: Note["origin"];
  /** When it was added to the Leaflogue library it came from; `createdAt` is the source's own date. */
  readonly addedAt?: number;
}

/**
 * What a Leaflogue export carries beyond works and their writing. Its
 * records keep their Leaflogue ids as providerRecordIds, so a record already
 * in this library is recognised by id and never imported twice.
 */
export interface ImportLibrary {
  readonly collections: readonly (ImportContainer & { readonly description?: string })[];
  readonly tags: readonly (ImportContainer & { readonly color?: string })[];
  readonly threads: readonly (ImportContainer & { readonly description?: string })[];
  /** Work ids are book providerRecordIds. */
  readonly workLinks: readonly (import("./works").NewWorkLink & { readonly id: string; readonly createdAt?: number })[];
  /** Book ids are book providerRecordIds; each event keeps its id. */
  readonly statusEvents: readonly ReadingStatusEvent[];
  /** Collections, tags and threads of a work, quote or reflection, by providerRecordId. */
  readonly memberships: readonly ImportMembership[];
  /** A work's pinned quote, both by providerRecordId. */
  readonly pins: readonly { readonly bookRecordId: string; readonly quoteRecordId: string }[];
  readonly dailyMedia?: readonly import("./works").WorkMedium[];
}

export interface ImportContainer {
  readonly id: string;
  readonly name: string;
  readonly createdAt?: number;
}

export interface ImportMembership {
  readonly recordId: string;
  readonly collectionIds?: readonly string[];
  readonly tagIds?: readonly string[];
  readonly threadIds?: readonly string[];
  /** When the quote joined each thread, by thread id, where the export kept it. */
  readonly threadAddedAt?: Readonly<Record<string, number>>;
}

export interface ImportDocument {
  readonly formatVersion: 1;
  readonly books: readonly ImportBook[];
  readonly annotations: readonly ImportAnnotation[];
  /** Present only when the file is a Leaflogue library export. */
  readonly library?: ImportLibrary;
}

export interface ImportWarning {
  readonly code: "ambiguous-note" | "missing-book" | "skipped-records";
  readonly message: string;
  readonly providerRecordId?: string;
}

export interface ImportPreview {
  readonly document: ImportDocument;
  readonly warnings: readonly ImportWarning[];
}

export { IMPORT_PROVIDERS, IMPORT_PROVIDER_NAMES, isImportProvider, suggestedImportSourceName } from "./import-providers";
export { causallySuperseded, isCanonicalUuid, isUuid, optionalText, requiredNote, requiredText, requireRevision } from "./validation";
import { isCanonicalUuid, isUuid, requiredNote, requiredText } from "./validation";
export type { ImportProvider } from "./import-providers";
import type { NewWorkReference, RemoveWorkReference, RemoveWorkSource, SaveWorkSourceText, WorkReference, WorkSource } from "./sources";
import type { ImportProvider } from "./import-providers";
import type { ShortcutOverrides } from "./shortcuts";
import type {
  ChangeWorkMedium, ContainedWork, DailyMediaSetting, DeleteWorkLink, EpisodesAdded, TracksAdded, SetContainedStatus, ContainedStatusChange, NewContainedWork, NoteMembership, NewWork, NewWorkLink, PinQuote, UpdateWorkLink, UpdateWorkMetadata, Work, WorkContents, WorkId,
  WorkLink, WorkLinkPage, WorkLinkQuery, WorkMedium, WorkMediumChange, WorkMediumChangePreview, WorkPage, WorkQuery, WorkReadingStatusChange,
} from "./works";

export interface ImportSourceProfile {
  readonly id: string;
  readonly provider: ImportProvider;
  readonly name: string;
  readonly lastImportedAt: number;
}

export interface ImportBookMatch {
  readonly providerRecordId: string;
  readonly candidates: readonly { readonly bookId: BookId; readonly title: string; readonly authors: readonly string[]; readonly archived: boolean; readonly releaseYear?: number }[];
  readonly links: readonly { readonly sourceId: string; readonly bookId: BookId }[];
  /**
   * The match rests on shared passages, an earlier import of this book, its
   * ISBN, its Leaflogue id, or (for a film, show, album or game) one work
   * with the same title and year. A book's title and author alone are not
   * enough: an edition or translation can share both, so such a match is only
   * offered, never chosen for the reader.
   */
  readonly confident: boolean;
}
export interface ImportBookSelection { readonly providerRecordId: string; readonly bookId: BookId | null }

export interface PendingImport {
  readonly token: string;
  readonly fileName: string;
  readonly provider: ImportProvider;
  readonly preview: ImportPreview;
  readonly sourceProfiles: readonly ImportSourceProfile[];
  readonly newSourceId: string;
  readonly bookMatches?: readonly ImportBookMatch[];
  readonly suggestedSourceId?: string;
  readonly suggestedSourceName: string;
}

export interface CommitImport {
  readonly bookSelections?: readonly ImportBookSelection[];
  /** Also import the opt-in works, such as films logged without a review. */
  readonly includeOptIn?: boolean;
  readonly token: string;
  readonly sourceId: string;
  readonly newSourceName?: string;
}

export interface ImportConflict {
  readonly id: ImportConflictId;
  readonly sourceName: string;
  readonly bookTitle: string;
  readonly kind: "highlight" | "note";
  readonly base: ImportAnnotation;
  readonly local: ImportAnnotation;
  readonly incoming: ImportAnnotation;
  readonly createdAt: number;
}

export interface ResolveImportConflict {
  readonly id: ImportConflictId;
  readonly resolution: "keep-local" | "use-incoming";
}

/**
 * A passage or note body that lost a sync race and was kept rather than
 * discarded (ADR 0005). It names what the reader wrote and what the library
 * holds now; device identities and revisions stay in the main process.
 */
export interface SyncConflict {
  readonly id: SyncConflictId;
  readonly kind: "highlight" | "note";
  readonly bookId: BookId;
  /** Absent when the book itself is no longer in the library. */
  readonly bookTitle?: string;
  /** The body that did not win. */
  readonly preservedBody: string;
  /** Whether the preserved body was written on this installation. */
  readonly preservedOnThisDevice: boolean;
  /** What the library holds now; a deletion won when this is absent. */
  readonly currentBody?: string;
  /** The passage a note belongs to, for context, when it still exists. */
  readonly passageText?: string;
  /**
   * Restoring `copy` always creates a new local item and never overwrites the
   * winner. `unavailable` means its book is archived or gone.
   */
  readonly restore: "copy" | "unavailable";
  /** Binds a resolution to the current state shown beside the preserved body. */
  readonly currentRevision: number;
  readonly createdAt: number;
}

export interface SyncConflictPage {
  readonly conflicts: readonly SyncConflict[];
  readonly total: number;
}

export const MAX_SYNC_CONFLICT_PAGE = 100;

export interface ResolveSyncConflict {
  readonly id: SyncConflictId;
  readonly resolution: "restore" | "discard";
  readonly expectedRevision: number;
}

export interface ImportReceipt {
  readonly booksCreated: number;
  readonly booksReused: number;
  readonly highlightsCreated: number;
  readonly annotationsUpdated: number;
  readonly notesCreated: number;
  readonly conflictsCreated: number;
}

export interface BackupReceipt {
  readonly fileName: string;
}

/** Result of a manual update check (ADR 0007). */
export type UpdateStatus =
  | {
      readonly state: "unavailable";
      readonly currentVersion: string;
      /** development: an unpackaged build; not-appimage: the tarball; unconfigured: no trusted key; flatpak: Flathub updates it; policy: a managed policy turned updates off. */
      readonly reason: "development" | "not-appimage" | "unconfigured" | "flatpak" | "unsupported-installation" | "policy";
    }
  | { readonly state: "up-to-date"; readonly currentVersion: string }
  | {
      readonly state: "available";
      readonly currentVersion: string;
      readonly version: string;
      readonly releasedAt: string;
      readonly notesUrl: string;
      /** The chosen channel's release is older than this build: offered only right after a deliberate channel switch. */
      readonly downgrade?: true;
    }
  | { readonly state: "failed"; readonly currentVersion: string; readonly problem: "network" | "verification" };

/** Where updates come from: finished releases, or the betas before them. */
export type UpdateChannelName = "stable" | "beta";

export interface UpdateSettings {
  /** Check once shortly after launch and then daily; off unless turned on. */
  readonly automaticCheck: boolean;
  /** The verified release the last check offered, if any, so reopening Settings shows it as it was (a downgrade included). */
  readonly available?: Extract<UpdateStatus, { state: "available" }>;
  /** The channel checks use: the saved choice, or the build's own. */
  readonly channel: UpdateChannelName;
  /** The channel this build came from, read from its version. */
  readonly buildChannel: UpdateChannelName;
  /** Set when the channel can't be changed here: Flathub updates this copy, or a managed policy decides. */
  readonly channelLocked?: "flatpak" | "policy";
  /** A managed policy decides whether the daily check runs. */
  readonly automaticCheckLocked?: true;
  /** A managed update policy applies; "invalid" when it couldn't be read, so updates are off. */
  readonly policy?: "managed" | "invalid";
}

/** What a deliberate channel switch saved, and what the new channel offers. */
export interface UpdateChannelSwitch {
  readonly settings: UpdateSettings;
  readonly status: UpdateStatus;
}

/** The two pages whose overview the reader can rearrange. */
export const DASHBOARD_IDS = ["library", "statistics"] as const;
export type DashboardId = (typeof DASHBOARD_IDS)[number];

/**
 * Every widget either dashboard can show. Tiles are the small numbered cards;
 * the rest are panels. Any widget can go on either dashboard.
 */
export const DASHBOARD_TILE_IDS = ["quotes", "reflections", "works", "finished", "active-days", "longest-run", "busiest-day", "screen-time"] as const;
export const DASHBOARD_PANEL_IDS = ["activity", "top-works", "voices", "months", "weekdays", "coverage", "lengths", "finished-years", "progress", "threads", "daily", "on-this-day", "reading-now", "hours", "recent", "pick-up", "standing", "decades", "characters", "cast", "crew", "anime", "platforms"] as const;
export const DASHBOARD_WIDGET_IDS = [...DASHBOARD_TILE_IDS, ...DASHBOARD_PANEL_IDS] as const;
export type DashboardWidgetId = (typeof DASHBOARD_WIDGET_IDS)[number];

/**
 * Widgets renamed when Statistics came to count every medium, by their old
 * ID. Layouts saved before then are read with the new IDs.
 */
export const DASHBOARD_WIDGET_RENAMES: Readonly<Record<string, DashboardWidgetId>> = Object.freeze({
  passages: "quotes",
  notes: "reflections",
  books: "works",
  "top-books": "top-works",
  "top-authors": "voices",
  series: "progress",
});

/** How much of the row a panel takes. Tiles always take one sixth. */
export const DASHBOARD_WIDTHS = ["third", "half", "two-thirds", "full"] as const;
export type DashboardWidth = (typeof DASHBOARD_WIDTHS)[number];
/** How a chart widget draws: columns against the average, or an area over the period. */
export const DASHBOARD_CHARTS = ["columns", "area"] as const;
export type DashboardChart = (typeof DASHBOARD_CHARTS)[number];

/**
 * Where the library page's own list of books sits among its widgets: those
 * placed after it show below the books. Only the library layout has it.
 */
/**
 * The library page's books, from when the library had a dashboard. No page
 * shows it now; settings files may still hold it, so it is still read and kept.
 */
export const DASHBOARD_SHELF = "shelf";

/** A reader-built widget placed on a dashboard: `custom:` and its definition's ID. */
export type CustomWidgetSlot = `custom:${string}`;
export const CUSTOM_WIDGET_PREFIX = "custom:";
export const isCustomWidgetSlot = (widget: string): widget is CustomWidgetSlot => widget.startsWith(CUSTOM_WIDGET_PREFIX);
export const customWidgetSlot = (id: string): CustomWidgetSlot => `custom:${id}`;
export const customWidgetId = (slot: CustomWidgetSlot): string => slot.slice(CUSTOM_WIDGET_PREFIX.length);

/** Anything a dashboard can show besides the library's books. */
export type DashboardItemId = DashboardWidgetId | CustomWidgetSlot;
export type DashboardSlotId = DashboardItemId | typeof DASHBOARD_SHELF;

export interface DashboardPlacement {
  readonly widget: DashboardSlotId;
  /** Panels only; a tile ignores it. */
  readonly width?: DashboardWidth;
  /** Panels only: spans two rows so shorter panels can stack beside it. */
  readonly tall?: boolean;
  /** Chart widgets that offer a choice: how this one draws. Columns when left out. */
  readonly chart?: DashboardChart;
}

/** A dashboard left out uses Leaflogue's default layout. */
export interface DashboardLayouts {
  readonly library?: readonly DashboardPlacement[];
  readonly statistics?: readonly DashboardPlacement[];
  /** The reader's own widgets, which either page may place as `custom:<id>`. */
  readonly widgets?: readonly CustomWidget[];
  /** Why a saved layout or widget in the config file was not used. */
  readonly problem?: string;
}

/*
 * Custom widgets. A widget is a recipe, never code: what to count, how to
 * group and filter it, and which chart to draw. The same recipe is stored in
 * the settings file, shared as a `.leaflogue-widget.json` file, and evaluated
 * by `evaluateWidget` in `@leaflogue/domain`. Version 1 is a stable format:
 * later versions may add to it, and a recipe that validates today keeps
 * working.
 */
export const CUSTOM_WIDGET_VERSION = 1;
export const CUSTOM_WIDGET_FILE_FORMAT = "leaflogue-widget";
export const CUSTOM_WIDGET_FILE_EXTENSION = ".leaflogue-widget.json";

/** What a widget counts. */
export const WIDGET_COUNTS = ["passages", "books", "notes"] as const;
export type WidgetCount = (typeof WIDGET_COUNTS)[number];

/** How a widget draws its count. */
export const WIDGET_CHARTS = ["number", "bars", "ranked", "heatmap", "list"] as const;
export type WidgetChart = (typeof WIDGET_CHARTS)[number];

/** Fields of a passage (the time and length fields also apply to notes). */
export const WIDGET_PASSAGE_FIELDS = ["length", "hour", "weekday", "month", "year", "has-note", "tag", "thread"] as const;
/** Fields of a book, also usable for the passages and notes in it. */
export const WIDGET_BOOK_FIELDS = ["book", "author", "series", "publisher", "language", "status", "finished-year"] as const;
export const WIDGET_FIELDS = [...WIDGET_PASSAGE_FIELDS, ...WIDGET_BOOK_FIELDS] as const;
export type WidgetField = (typeof WIDGET_FIELDS)[number];

/** The fields each count can be grouped and filtered by. */
export const WIDGET_FIELDS_BY_COUNT: Readonly<Record<WidgetCount, readonly WidgetField[]>> = {
  passages: WIDGET_FIELDS,
  notes: ["length", "hour", "weekday", "month", "year", ...WIDGET_BOOK_FIELDS],
  books: WIDGET_BOOK_FIELDS,
};

/** Groups by size, largest first (`count`), or in their own order: hours, weekdays, years, names A to Z (`label`). */
export const WIDGET_SORTS = ["count", "label"] as const;
export type WidgetSort = (typeof WIDGET_SORTS)[number];

export const WIDGET_LIMITS = {
  /** Custom widgets kept in the settings file. */
  widgets: 24,
  /** Characters in an ID. */
  id: 48,
  title: 60,
  description: 160,
  filters: 6,
  /** Characters in one filter value. */
  value: 100,
  /** Groups or items one widget shows. */
  shown: 50,
  /** A widget file is small; anything bigger is not a widget. */
  fileBytes: 16 * 1024,
  /** Files read by one import. */
  importFiles: 20,
  /** Recipes evaluated by one request. */
  evaluate: 48,
} as const;

/** Keep only what matches: the field `is` a value, or `isNot`. */
export type WidgetFilter =
  | { readonly field: WidgetField; readonly is: string }
  | { readonly field: WidgetField; readonly isNot: string };

export interface CustomWidget {
  /** Lowercase letters, digits and dashes; unique among the reader's widgets. */
  readonly id: string;
  readonly version: typeof CUSTOM_WIDGET_VERSION;
  readonly title: string;
  /** One line for the list of widgets to add. */
  readonly description?: string;
  readonly count: WidgetCount;
  /** Required by `bars` and `ranked`; the other charts take none. */
  readonly groupBy?: WidgetField;
  readonly where?: readonly WidgetFilter[];
  readonly show: WidgetChart;
  /** Groups or items to show, 1 to 50. Not used by `number` or `heatmap`. */
  readonly limit?: number;
  /** `bars` and `ranked` only. */
  readonly sort?: WidgetSort;
}

/** A `.leaflogue-widget.json` file: one recipe, nothing else. */
export interface CustomWidgetFile {
  readonly format: typeof CUSTOM_WIDGET_FILE_FORMAT;
  readonly widget: CustomWidget;
}

export interface WidgetGroup {
  /** Stable for the field: `mon`, `21`, `2025`, or a normalised name. */
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

export type WidgetItem =
  | { readonly kind: "passage"; readonly bookId: BookId; readonly highlightId: HighlightId; readonly title: string; readonly text: string; readonly day: string }
  | { readonly kind: "note"; readonly bookId: BookId; readonly highlightId?: HighlightId; readonly title: string; readonly text: string; readonly day: string }
  | { readonly kind: "book"; readonly bookId: BookId; readonly title: string; readonly authors: readonly string[]; readonly status: ReadingStatus };

export type WidgetResult =
  | { readonly kind: "number"; readonly value: number }
  /** `total` counts what matched; `missing` of those had no value to group by; `hidden` groups did not fit the limit. */
  | { readonly kind: "groups"; readonly groups: readonly WidgetGroup[]; readonly total: number; readonly missing: number; readonly hidden: number }
  | { readonly kind: "days"; readonly days: readonly { readonly day: string; readonly value: number }[]; readonly total: number }
  | { readonly kind: "items"; readonly items: readonly WidgetItem[]; readonly total: number };

export interface WidgetExportReceipt {
  readonly fileName: string;
  readonly title: string;
}

export interface WidgetImportReceipt {
  readonly layouts: DashboardLayouts;
  /** Titles of the widgets added. */
  readonly added: readonly string[];
  /** Files holding a widget the library already has. */
  readonly unchanged: number;
}

export interface RestoreReceipt {
  readonly fileName: string;
  readonly booksRestored: number;
  /** Films, shows, episodes, albums, songs and games restored, by medium. Absent from older builds. */
  readonly worksRestored?: Partial<Record<import("./works").WorkMedium, number>>;
  readonly databaseSchemaVersion: number;
}

export interface LibraryExportDocument {
  readonly format: "leaflogue-library";
  readonly formatVersion: 5;
  readonly exportedAt: string;
  readonly books: readonly BookContents[];
  /** Films, shows, episodes, albums, songs and games, archived ones included. */
  readonly works: readonly WorkContents[];
  /** How works relate: an episode in its show, a film adapted from a book. Each link once. */
  readonly workLinks: readonly WorkLink[];
  /** Reflections tagged or added to threads; reflections with neither are left out. */
  readonly noteMemberships: readonly NoteMembership[];
  /** Which media the daily quote draws from. */
  readonly dailyMedia: { readonly media: readonly WorkMedium[] };
  readonly collections: readonly Collection[];
  readonly tags: readonly Tag[];
  readonly organizations: readonly BookOrganization[];
  readonly readingStatusEvents: readonly ReadingStatusEvent[];
  readonly threads: readonly Thread[];
  readonly threadHighlightMemberships: readonly ThreadHighlightMembership[];
  readonly dailySelections: readonly DailySelection[];
}

/** An e-reader mounted as a USB drive. The renderer never sees its path. */
export interface ConnectedReader {
  readonly id: string;
  readonly kind: "kobo" | "kindle" | "koreader" | "pocketbook" | "tolino" | "boox";
  /** The drive's name, e.g. "KOBOeReader". */
  readonly label: string;
  /**
   * In the web app, a drive the browser wants the reader to allow again
   * (usually after it restarts). It may or may not be plugged in.
   */
  readonly access?: "needs-permission";
}

/**
 * A reader the reader approved for automatic import: whenever it is plugged
 * in while Leaflogue is open, its highlights go into the same source as the
 * import it was approved from.
 */
export interface ReaderApproval {
  readonly readerId: string;
  readonly kind: ConnectedReader["kind"];
  /** The drive's name when it was approved or last imported. */
  readonly label: string;
  /** Absent when the source is no longer in this library. */
  readonly sourceName?: string;
  readonly approvedAt: number;
  readonly lastImportedAt?: number;
}

/**
 * What an automatic import did. `review` means nothing was saved because a
 * person has to choose, such as which existing book a title belongs to.
 * An approved reader whose highlights have not changed sends nothing.
 */
export type AutomaticImport =
  | { readonly outcome: "imported"; readonly reader: ConnectedReader; readonly sourceName: string; readonly receipt: ImportReceipt; readonly finishedAt: number }
  | { readonly outcome: "review"; readonly reader: ConnectedReader; readonly finishedAt: number }
  | { readonly outcome: "failed"; readonly reader: ConnectedReader; readonly finishedAt: number }
  /** Web: an approved drive is back, but the browser wants your OK before Leaflogue reads it. */
  | { readonly outcome: "needs-permission"; readonly reader: ConnectedReader; readonly finishedAt: number };

/** Likely duplicates; suggestions only, nothing is changed automatically. */
export interface LibraryDuplicates {
  /** Active books that look like the same book, oldest first in each group. */
  readonly books: readonly { readonly bookIds: readonly BookId[]; readonly title: string }[];
  /** Passages repeated within one book, oldest first in each group. */
  readonly passages: readonly { readonly bookId: BookId; readonly highlightIds: readonly HighlightId[] }[];
}

/** Reading statistics drawn from the library itself; nothing extra is tracked. */
export interface LibraryStatistics {
  readonly totals: {
    readonly books: number;
    readonly reading: number;
    readonly finished: number;
    readonly highlights: number;
    readonly notes: number;
    readonly threads: number;
  };
  /**
   * Every year from the first finished book to this year, including empty
   * ones. Only books with a known finish date count: a completion date, or a
   * finished status the reader set in Leaflogue. An import's own timestamp is
   * when the file was read, not when the book was finished.
   */
  readonly finishedByYear: readonly { readonly year: number; readonly books: number }[];
  /** The last twelve months, oldest first, as `YYYY-MM`. */
  readonly highlightsByMonth: readonly { readonly month: string; readonly highlights: number }[];
  readonly topBooks: readonly { readonly bookId: BookId; readonly title: string; readonly highlights: number }[];
  readonly topAuthors: readonly { readonly name: string; readonly highlights: number; readonly books: number }[];
  /**
   * Passages per local calendar day (`YYYY-MM-DD`), oldest first, counting a
   * passage on the day the reader highlighted it when the device said so, or
   * else the day it was added. Days without passages are left out.
   */
  readonly days: readonly { readonly day: string; readonly highlights: number }[];
  /** Every active book with passages or notes, with what can be counted about it. */
  readonly books: readonly LibraryBookStatistics[];
  /** Series on the shelf, largest first. */
  readonly series: readonly {
    readonly name: string;
    readonly books: number;
    readonly finished: number;
    readonly highlights: number;
  }[];
  /** Passages by length in characters: up to 100, 101–300, 301–600, over 600. */
  readonly lengths: readonly [number, number, number, number];
  readonly averageLength: number;
  /** Passages with at least one note. */
  readonly highlightsWithNotes: number;
  readonly longestLength: number;
  /** How much of the library carries each kind of data, so a chart can say what it leaves out. */
  readonly coverage: {
    /** Passages whose device recorded when they were highlighted. */
    readonly highlightsDated: number;
    readonly booksWithSeries: number;
    /** Finished books counted in `finishedByYear`. */
    readonly finishedDated: number;
  };
  /** Every medium's statistics, by tab and period. The fields above count books only. */
  readonly media: MediaStatistics;
}

/** What a host cannot provide for statistics: the web app has no links between works yet. */
export type StatisticsGap = "work-links";

/**
 * Statistics for every medium, worked out for each tab and period at once so
 * switching between them needs no second read. Only what the library holds is
 * counted: no time is inferred, and an import's own timestamp is never a
 * finish date.
 */
export interface MediaStatistics {
  /** Media with at least one work in the library, in tab order. */
  readonly media: readonly import("./works").StatisticsMedium[];
  readonly gaps: readonly StatisticsGap[];
  /** Every tab's statistics; media the library does not have are left out. */
  readonly scopes: { readonly [S in import("./works").StatisticsScope]?: { readonly [P in import("./works").StatisticsPeriod]: ScopeStatistics } };
}

/** A count for one medium. */
export interface MediumCount<M extends string = import("./works").StatisticsMedium> {
  readonly medium: M;
  readonly count: number;
}

/**
 * One tab in one period. Writing is quotes and reflections, each counted on
 * the day it was kept: highlighted, when the device said so, or saved.
 */
export interface ScopeStatistics {
  readonly quotes: number;
  readonly reflections: number;
  /** Quotes with at least one reflection. */
  readonly quotesWithReflection: number;
  /** Works with writing, each counted once whatever it sits inside. */
  readonly works: number;
  readonly worksByMedium: readonly MediumCount<import("./works").WorkMedium>[];
  /**
   * Finished works of each medium that finishes, in its own unit. This year
   * counts only known finish dates; all time counts every finished work.
   */
  readonly finished: readonly MediumCount[];
  /** Days with writing, and the days they could have fallen on. */
  readonly activeDays: number;
  readonly spanDays: number;
  readonly longestRun: number;
  readonly busiest?: { readonly day: string; readonly count: number };
  /**
   * Writing per local day (`YYYY-MM-DD`) over at most the last 53 weeks,
   * oldest first, with the medium most of it came from.
   */
  readonly days: readonly { readonly day: string; readonly count: number; readonly medium: import("./works").StatisticsMedium }[];
  /** Writing per month of this year (`YYYY-MM`), or per year (`YYYY`) for all time, by medium. */
  readonly buckets: readonly { readonly key: string; readonly counts: readonly MediumCount[] }[];
  /** The works with the most writing, most first. */
  readonly topWorks: readonly StatisticsWork[];
  /** Creators and credited people of works with quotes, most quoted first. */
  readonly voices: readonly StatisticsVoice[];
  /** Book series, shows and albums, with how far through each the library goes. */
  readonly progress: readonly StatisticsProgress[];
  /** Threads whose writing spans more than one medium. */
  readonly threads: readonly StatisticsThread[];
  /** Dated finishes per year, each medium in its own unit. */
  readonly finishedByYear: readonly { readonly year: number; readonly counts: readonly MediumCount[] }[];
  /** A quote for today from this tab, the same all day. */
  readonly today?: StatisticsQuote;
  /** How much of this tab carries the data each panel relies on. */
  readonly coverage: readonly StatisticsCoverage[];
  /** Quotes per weekday, Monday first. */
  readonly weekdays: readonly number[];
  /**
   * Quotes by the local hour (0–23) they were kept. A book's quote whose
   * device recorded no time is left out: its own time is when the file was read.
   */
  readonly hours: readonly number[];
  /** Quotes by length in characters: up to 100, 101–300, 301–600, longer. */
  readonly lengths: readonly [number, number, number, number];
  readonly averageLength: number;
  /** Dated quotes kept on today's date in earlier years, newest first. Always over all time. */
  readonly onThisDay: readonly StatisticsQuote[];
  /** The quotes kept most recently, newest first. Always over all time. */
  readonly recent: readonly StatisticsQuote[];
  /** Works under way now, most recently quoted first: how many, and the first few. */
  readonly underWay: { readonly count: number; readonly works: readonly StatisticsInProgress[] };
  /** Works set aside, or under way without a quote for a month, longest waiting first: how many, and the first few. */
  readonly waiting: { readonly count: number; readonly works: readonly StatisticsInProgress[] };
  /** Live works by status for each medium with statuses, as they stand now. Episodes and songs are left to their parents. */
  readonly standing: readonly { readonly medium: import("./works").WorkMedium; readonly counts: readonly { readonly status: ReadingStatus; readonly count: number }[] }[];
  /** Live works per decade of release, without gaps. Books keep no release year. */
  readonly decades: readonly { readonly decade: number; readonly counts: readonly MediumCount[] }[];
  /** Who says the quotes kept, by the character or speaker named on each, most quoted first. */
  readonly characters: readonly StatisticsCharacter[];
  /** People credited in the cast of two or more live works, most works first. */
  readonly cast: readonly StatisticsPerson[];
  /** People and companies credited behind two or more live works, in roles that are neither cast nor voices. */
  readonly crew: readonly StatisticsPerson[];
  /** Games by platform, most first. A game on two platforms counts under both. */
  readonly platforms: readonly { readonly name: string; readonly works: number }[];
  /** Running time of the films and episodes watched, and how many of them have one. */
  readonly watched: { readonly seconds: number; readonly timed: number; readonly of: number };
  /** Shows split into anime and the rest; empty without any anime. */
  readonly formats: readonly { readonly format: "anime" | "other"; readonly shows: number; readonly episodes: number; readonly quotes: number }[];
}

/** One quote as a panel lists it, with the medium its link needs. */
export type StatisticsQuote = LibraryPassageStatistic & { readonly medium: import("./works").WorkMedium };

export interface StatisticsInProgress {
  readonly workId: BookId;
  readonly medium: import("./works").WorkMedium;
  readonly title: string;
  readonly creators: readonly string[];
  readonly status: "reading" | "paused";
  /** Quotes from it, its episodes or its songs. */
  readonly quotes: number;
  readonly lastDay?: string;
  readonly latest?: StatisticsQuote;
}

export interface StatisticsCharacter {
  readonly name: string;
  /** The film, show or game they are in; the same name elsewhere is someone else. */
  readonly workId: BookId;
  readonly medium: import("./works").WorkMedium;
  readonly title: string;
  readonly quotes: number;
}

export interface StatisticsPerson {
  readonly name: string;
  readonly roles: readonly string[];
  /** Their media, most works first. */
  readonly media: readonly import("./works").StatisticsMedium[];
  readonly works: number;
}

export interface StatisticsWork {
  readonly workId: BookId;
  readonly medium: import("./works").WorkMedium;
  readonly title: string;
  readonly creators: readonly string[];
  readonly coverUrl?: string;
  readonly quotes: number;
  readonly reflections: number;
}

export interface StatisticsVoice {
  readonly name: string;
  /** "Author", "Director", "Written by": every role they hold on the works counted. */
  readonly roles: readonly string[];
  /** Their media, most quoted first. */
  readonly media: readonly import("./works").StatisticsMedium[];
  readonly quotes: number;
}

export interface StatisticsProgress {
  /** A book series by name, or a show or album by its work. */
  readonly kind: "series" | "show" | "album";
  readonly title: string;
  readonly workId?: BookId;
  readonly medium: import("./works").StatisticsMedium;
  /** Books finished, episodes watched, or songs with quotes. */
  readonly done: number;
  readonly of: number;
  /** Quotes and reflections on it, its books, episodes or songs. */
  readonly writing: number;
}

export interface StatisticsThread {
  readonly threadId: ThreadId;
  readonly name: string;
  readonly works: readonly { readonly workId: BookId; readonly title: string; readonly medium: import("./works").WorkMedium }[];
  readonly media: readonly import("./works").StatisticsMedium[];
}

/**
 * - `dates`: quotes with the day they were kept (a book's from its device, others saved in Leaflogue)
 * - `finish-dates`: finished works with a known finish date
 * - `series`: books in a series
 * - `credits`: works with a creator or credit
 * - `episodes`: shows with their episodes listed
 * - `tracks`: albums with their songs listed
 */
export type StatisticsCoverageKey = "dates" | "finish-dates" | "series" | "credits" | "episodes" | "tracks";

export interface StatisticsCoverage {
  readonly key: StatisticsCoverageKey;
  readonly have: number;
  readonly of: number;
}

/** One passage as a statistic shows it; the text is shortened for long passages. */
export interface LibraryPassageStatistic {
  readonly highlightId: HighlightId;
  readonly bookId: BookId;
  readonly title: string;
  readonly text: string;
  /** The local day it was highlighted, or added when the device did not say. */
  readonly day: string;
}

export interface LibraryBookStatistics {
  readonly bookId: BookId;
  readonly title: string;
  readonly authors: readonly string[];
  readonly status: ReadingStatus;
  readonly series?: string;
  readonly highlights: number;
  readonly notes: number;
  /** Distinct local days with a passage from this book. */
  readonly activeDays: number;
  /** Mean passage length in characters; 0 without passages. */
  readonly averageLength: number;
  readonly firstDay?: string;
  readonly lastDay?: string;
}

export interface MarkdownExportOptions {
  readonly includeArchived: boolean;
}

export interface MarkdownExportReceipt {
  readonly folderName: string;
  readonly booksExported: number;
  /** Films, shows, episodes, albums, songs and games. */
  readonly worksExported: number;
  readonly highlightsExported: number;
  readonly notesExported: number;
}

export interface LibraryExportReceipt {
  readonly fileName: string;
  readonly booksExported: number;
  /** Films, shows, episodes, albums, songs and games. */
  readonly worksExported: number;
  readonly highlightsExported: number;
  readonly notesExported: number;
}

export interface RemoteConfigurationSummary {
  readonly configured: boolean;
  readonly provider?: RemoteProviderId;
  readonly source?: "environment" | "config";
  readonly host?: string;
  readonly database?: string;
  readonly deployment?: string;
  readonly transport?: "tls" | "unspecified";
  readonly problem?: string;
  readonly previousConfigRetained?: boolean;
  /** Redacted: whether a Convex sync key is available, never its value. */
  readonly syncKeySaved?: boolean;
}

export interface RemoteDatabaseStatus extends RemoteConfigurationSummary {
  readonly reachable: boolean;
  readonly initialized: boolean;
  readonly schemaVersion?: number;
  readonly mutationContractVersion?: number;
  readonly backendUpdate?: SyncBackendUpdate;
}

export type SyncProblemKind = "configuration" | "schema" | "library" | "credentials" | "permission" | "unreachable" | "busy" | "stopped";

export interface SyncBackendUpdate {
  readonly installedContract?: number;
  readonly installedSchema?: number;
  readonly requiredContract: number;
  readonly requiredSchema: number;
  readonly updateDesktop?: boolean;
}

export interface SyncProblem {
  readonly backendUpdate?: SyncBackendUpdate;
  readonly phase: "connect" | "push" | "pull";
  readonly kind: SyncProblemKind;
  /** Fixed product copy only; never a provider or driver message. */
  readonly message: string;
}

export interface SyncRunCounts {
  readonly bootstrapped: number;
  readonly pushed: number;
  readonly superseded: number;
  readonly pulled: number;
}

export interface SyncMigrationProgress {
  readonly updated: number;
  readonly detached: number;
}

export interface SyncRunOptions {
  /** Confirm only the exact legacy note named by the previous review result. */
  readonly confirmDetachNoteId?: NoteId;
}

type SyncExchangeStatus = (
  | { readonly status: "complete" }
  | { readonly status: "incomplete" }
  | { readonly status: "snapshot-required" }
  | { readonly status: "unsupported-change"; readonly entityType: SyncEntityType }
  | { readonly status: "cancelled" }
  | { readonly status: "failed"; readonly problem: SyncProblem }
);

export type SyncExchangeRunResult = SyncRunCounts & SyncExchangeStatus;

export type SyncRunResult = (
  | (SyncExchangeRunResult & { readonly migration?: SyncMigrationProgress })
  | (SyncRunCounts & { readonly status: "migration-incomplete"; readonly migration: SyncMigrationProgress })
  | (SyncRunCounts & { readonly status: "migration-review-required"; readonly migration: SyncMigrationProgress & {
    readonly reviewNoteId: NoteId;
    readonly reviewReason: "oversized" | "too-many";
  } }));

/**
 * Background sync as the header shows it. `off` means no sync provider is set
 * up; a finished run keeps its result, or the message it failed with.
 */
export interface SyncProgress extends SyncRunCounts {
  readonly phase: "connect" | "prepare" | "push" | "pull";
  /** Local queued edits only; the remote does not advertise a reliable total. */
  readonly remaining?: number;
}

export interface SyncStatus {
  readonly progress?: SyncProgress;
  readonly state: "off" | "idle" | "syncing";
  readonly lastFinishedAt?: number;
  readonly lastResult?: SyncRunResult;
  readonly lastError?: string;
}

/**
 * One way to reach a model: a provider plus the reader's sign-in for it. A
 * reader can keep several for the same provider (two Claude folders, a work
 * key and a personal key), each with its own name, model and accepted terms.
 */
export interface AiConnectionSummary {
  readonly id: string;
  readonly provider: string;
  /** The reader's name for it, such as "Personal" or "Work". */
  readonly label: string;
  readonly models: readonly string[];
  readonly defaultModel: string;
  readonly selectedModel: string;
  /** The effort chosen for this connection, kept like its model. */
  readonly selectedEffort?: AiEffort;
  readonly endpoint?: string;
  readonly capabilities: readonly string[];
  /** "local" uses a subscription CLI or a user-defined executable instead of an API key. */
  readonly credential: "saved" | "environment" | "missing" | "local";
  /** Whether the reader has accepted what this connection receives. */
  readonly consented: boolean;
  /** Built-in connections can be changed but not removed. */
  readonly removable: boolean;
  /** Chosen Codex executable, otherwise found automatically. */
  readonly codexCommand?: string;
  /** Custom Codex account folder (CODEX_HOME), otherwise ~/.codex. */
  readonly codexConfigDirectory?: string;
  /** Chosen Claude Code executable, otherwise found automatically. */
  readonly claudeCommand?: string;
  /** The reader's Claude folder when it is not the default (CLAUDE_CONFIG_DIR). */
  readonly claudeConfigDirectory?: string;
  /** Custom local agent: executable and literal arguments; no shell expansion. */
  readonly agentCommand?: string;
  readonly agentArgs?: readonly string[];
}

/** A provider a new connection can be made with, and its models. */
export interface AiProviderOption {
  readonly id: string;
  readonly models: readonly string[];
  readonly defaultModel: string;
}

/** A one-off pick for a single request; the default connection and model stay as they are. */
/** How hard a reasoning model thinks before it answers; unset leaves the model's default. */
export type AiEffort = "low" | "medium" | "high";

export interface AiChoice {
  readonly connectionId: string;
  readonly model: string;
  /** Only for models that take one; see `aiEffortLevels`. */
  readonly effort?: AiEffort;
}

/** What Settings shows about the reader's own Claude Code. Never the account's name or email. */
export type LocalClaudeStatus =
  | { readonly state: "ready"; readonly command: string; readonly plan?: string }
  | { readonly state: "signed-out"; readonly command: string }
  | { readonly state: "missing" };

export interface AiConfigurationSummary {
  readonly enabled: boolean;
  /** The default connection; a request may still pick another. */
  readonly selectedConnection?: string;
  readonly connections: readonly AiConnectionSummary[];
  readonly providers: readonly AiProviderOption[];
  /** What the in-app Assistant may do; the reader decides, these are only defaults. */
  readonly assistant: AssistantAccess;
  /** A connection was accepted before these switches existed; they stay off until the reader chooses. */
  readonly assistantUnasked?: boolean;
}

/** What the reader lets the in-app Assistant do. */
export interface AssistantAccess {
  /** Look things up in the library. */
  readonly library: boolean;
  /** Know what the reader is looking at: the page, the open work, the quote in hand. */
  readonly appState: boolean;
  /** Suggest changes, each confirmed by the reader before anything is written. */
  readonly suggestions: boolean;
}

export const DEFAULT_ASSISTANT_ACCESS: AssistantAccess = Object.freeze({ library: true, appState: true, suggestions: true });

/** The connection a request uses: the one picked for it, else the default, else the first. */
export function chosenAiConnection(summary: AiConfigurationSummary, connectionId?: string): AiConnectionSummary | undefined {
  const id = connectionId ?? summary.selectedConnection;
  return id === undefined ? summary.connections[0] : summary.connections.find((connection) => connection.id === id);
}

/**
 * The connection AI features answer with: the chosen one when it can answer,
 * otherwise the first that can. One rule for the sidebar, Explain and the palette.
 */
export function usableAiConnection(summary: AiConfigurationSummary): AiConnectionSummary | undefined {
  const chosen = chosenAiConnection(summary);
  return chosen && chosen.credential !== "missing" ? chosen : summary.connections.find((connection) => connection.credential !== "missing");
}

/** What one AI task would transmit, shown before the reader's first request. */
export interface AiTaskDisclosure {
  /** Opaque, short-lived binding for the exact connection, model, and material shown. */
  readonly disclosureId: string;
  readonly connectionId: string;
  readonly connectionLabel: string;
  readonly providerId: string;
  readonly providerName: string;
  readonly model: string;
  /** True when this provider's free tier may train on what is sent. */
  readonly trainsOnFreeTier: boolean;
  /** False until the reader has accepted what this provider receives. */
  readonly consented: boolean;
  readonly bookTitle: string;
  readonly authors: readonly string[];
  /** Book details sent along so the explanation is about this book; shown in full before sending. */
  readonly series?: string;
  readonly seriesNumber?: string;
  readonly publisher?: string;
  readonly description?: string;
  readonly passage: string;
  readonly notes: readonly string[];
}

/** One turn of a conversation with an AI connection, as sent back for context. */
export interface AiChatTurn {
  readonly role: "reader" | "companion";
  readonly text: string;
}

export interface AiChatRequest {
  readonly requestId: string;
  readonly choice: AiChoice;
  readonly question: string;
  readonly history: readonly AiChatTurn[];
  /** What the reader is looking at; sent only when they let the Assistant see it. */
  readonly appState?: import("./assistant").AppStateSnapshot;
}

export interface ExplainPassageRequest {
  readonly requestId: string;
  /** Issued by describeExplainTask; the renderer cannot supply task material. */
  readonly disclosureId: string;
  /**
   * A follow-up question about the same passage. The opening explanation omits
   * it; follow-ups pass the conversation so far, which is only ever the
   * reader's own questions and the companion's earlier answers.
   */
  readonly followUp?: {
    readonly question: string;
    readonly history: readonly AiChatTurn[];
  };
}

export interface PassageExplanation {
  readonly providerId: string;
  readonly model: string;
  readonly explanation: string;
  /** False when the companion declined a question that was not about the passage. */
  readonly saveable?: boolean;
  /** Changes the Assistant suggested, each waiting for the reader to confirm. */
  readonly proposals?: readonly import("./assistant").AssistantProposalCard[];
  /** How many times the Assistant looked something up in the library for this answer. */
  readonly lookups?: number;
  /** What the Assistant did on the way, in order. */
  readonly steps?: readonly import("./assistant").AssistantStep[];
}

export interface AiSettingsInput {
  readonly enabled: boolean;
  /** The default connection. */
  readonly selectedConnection: string;
}

/** Add a connection (no id) or change one. */
export interface AiConnectionInput {
  readonly id?: string;
  readonly provider: string;
  readonly label: string;
  readonly model: string;
  /** The effort to keep for this connection, or null to leave it to the model. */
  readonly effort?: AiEffort | null;
  readonly apiKey?: string;
  readonly clearSavedApiKey?: boolean;
  /** Explicit catalog for API connections and custom local agents. */
  readonly models?: readonly string[];
  readonly endpoint?: string;
  readonly agentCommand?: string;
  readonly agentArgs?: readonly string[];
  /** Codex subscription: executable path (accepts ~/), or null to find it automatically. */
  readonly codexCommand?: string | null;
  /** Codex subscription: account folder path (accepts ~/), or null for ~/.codex. */
  readonly codexConfigDirectory?: string | null;
  /** Claude subscription: executable path (accepts ~/), or null to find it automatically. */
  readonly claudeCommand?: string | null;
  /** Claude subscription: a path to the Claude folder (accepts ~/), or null for Claude Code's default. */
  readonly claudeConfigDirectory?: string | null;
}

export interface AiConnectionSaved {
  readonly connectionId: string;
  readonly summary: AiConfigurationSummary;
}

export type AppearanceMode = "light" | "dark" | "system";

export interface ThemeTokens {
  readonly paper: string;
  readonly dot: string;
  readonly ink: string;
  readonly pencil: string;
  readonly pen: string;
  readonly highlighter: string;
  readonly highlighterWash: string;
  readonly ruled: string;
  readonly ruledLine: string;
  readonly kraft: string;
  readonly kraftInk: string;
  readonly stamp: string;
  readonly hairline: string;
  readonly edge: string;
  readonly drop: string;
  readonly muted: string;
  readonly border: string;
  readonly controlBorder: string;
  /**
   * Optional: the colour of bars, activity calendars, meters, and the current
   * tab. Themes without it use `pen`. Like `pen` it marks things and never
   * carries text.
   */
  readonly chart?: string;
}

/** One accent a built-in theme offers in place of its own pen, tuned for each mode. */
export interface ThemeAccent {
  /** Shared across themes (red, blue…), so a chosen accent carries over when the theme changes. */
  readonly id: string;
  readonly name: string;
  readonly light: string;
  readonly dark: string;
}

export interface ThemeDefinition {
  readonly id: string;
  readonly name: string;
  readonly light: ThemeTokens;
  readonly dark: ThemeTokens;
  /** Built-in themes only: the accents the reader may pick; the theme's own pen is the default. */
  readonly accents?: readonly ThemeAccent[];
  /**
   * Built-in themes only: the theme's own highlight colours, one per slot.
   * Each slot shares its hue with one of the theme's accents. Themes without
   * them derive highlight colours from their page.
   */
  readonly highlights?: Readonly<Record<HighlightColour, ThemeHighlight>>;
}

/** One highlight colour a theme defines for itself, per mode: the mark's ink and the fill behind highlighted text. */
export interface ThemeHighlight {
  readonly name: string;
  readonly light: { readonly ink: string; readonly fill: string };
  readonly dark: { readonly ink: string; readonly fill: string };
}

/** How much a work's cover or poster colours the page around it. */
export type ArtworkStrength = "subtle" | "immersive";

export interface AppearanceConfiguration {
  readonly themeId: string;
  readonly mode: AppearanceMode;
  readonly artwork: ArtworkStrength;
  /** The chosen accent's id; left out, each theme uses its own default. */
  readonly accent?: string;
  /** Whether the header and sidebar blur what is behind them (the default) or sit on solid colour. */
  readonly frosted: boolean;
  /**
   * Whether Leaflogue keeps its animations to a minimum even when the system
   * allows them. Off (the default), it follows the system's Reduce motion.
   */
  readonly reduceMotion: boolean;
  readonly themes: readonly ThemeDefinition[];
  readonly problem?: string;
}

export interface ThemeExportReceipt {
  readonly fileName: string;
  readonly themeName: string;
}

export interface AppearanceSettingsInput {
  readonly themeId: string;
  readonly mode: AppearanceMode;
  /** Left out, the saved choice stays as it is (Subtle when there is none). */
  readonly artwork?: ArtworkStrength;
  /** An accent id, or "default" for the theme's own. Left out, the saved choice stays as it is. */
  readonly accent?: string;
  /** Left out, the saved choice stays as it is (frosted when there is none). */
  readonly frosted?: boolean;
  /** Left out, the saved choice stays as it is (follow the system when there is none). */
  readonly reduceMotion?: boolean;
}

export const SYSTEM_CAPABILITIES_CHANNEL = "system:get-capabilities";
export const SYSTEM_COMPLETE_SETUP_CHANNEL = "system:complete-setup";
export const SYSTEM_OPEN_EXTERNAL_CHANNEL = "system:open-external";
export const LIBRARY_LIST_CHANNEL = "library:list-books";
export const LIBRARY_CREATE_CHANNEL = "library:create-book";
export const LIBRARY_UPDATE_METADATA_CHANNEL = "library:update-book-metadata";
export const LIBRARY_METADATA_SOURCE_CHANNEL = "library:get-metadata-source";
export const LIBRARY_GET_CONTENTS_CHANNEL = "library:get-contents";
export const LIBRARY_LIST_HIGHLIGHTS_CHANNEL = "library:list-highlights";
export const LIBRARY_LIST_REFLECTIONS_CHANNEL = "library:list-reflections";
export const LIBRARY_CREATE_HIGHLIGHT_CHANNEL = "library:create-highlight";
export const LIBRARY_UPDATE_HIGHLIGHT_CHANNEL = "library:update-highlight";
export const LIBRARY_CREATE_NOTE_CHANNEL = "library:create-note";
export const LIBRARY_UPDATE_NOTE_CHANNEL = "library:update-note";
export const LIBRARY_DELETE_HIGHLIGHT_CHANNEL = "library:delete-highlight";
export const LIBRARY_DELETE_NOTE_CHANNEL = "library:delete-note";
export const LIBRARY_HIGHLIGHT_SOURCE_CHANNEL = "library:get-highlight-source";
export const LIBRARY_RESET_HIGHLIGHT_CHANNEL = "library:reset-highlight-to-source";
export const LIBRARY_DELETE_BOOK_CHANNEL = "library:delete-book";
export const LIBRARY_SET_BOOK_ARCHIVED_CHANNEL = "library:set-book-archived";
export const LIBRARY_LIST_READING_STATUS_CHANNEL = "library:list-reading-status";
export const LIBRARY_SET_READING_STATUS_CHANNEL = "library:set-reading-status";
export const LIBRARY_SET_COMPLETION_DATE_CHANNEL = "library:set-completion-date";
export const LIBRARY_MERGE_BOOKS_CHANNEL = "library:merge-books";
export const ORGANIZATION_LIST_COLLECTIONS_CHANNEL = "organization:list-collections";
export const ORGANIZATION_LIST_TAGS_CHANNEL = "organization:list-tags";
export const ORGANIZATION_GET_BOOK_CHANNEL = "organization:get-book";
export const ORGANIZATION_LIST_BOOKS_CHANNEL = "organization:list-books";
export const ORGANIZATION_CREATE_COLLECTION_CHANNEL = "organization:create-collection";
export const ORGANIZATION_UPDATE_COLLECTION_CHANNEL = "organization:update-collection";
export const ORGANIZATION_DELETE_COLLECTION_CHANNEL = "organization:delete-collection";
export const ORGANIZATION_CREATE_TAG_CHANNEL = "organization:create-tag";
export const ORGANIZATION_UPDATE_TAG_CHANNEL = "organization:update-tag";
export const ORGANIZATION_DELETE_TAG_CHANNEL = "organization:delete-tag";
export const ORGANIZATION_SET_BOOK_COLLECTION_CHANNEL = "organization:set-book-collection";
export const ORGANIZATION_SET_BOOK_TAG_CHANNEL = "organization:set-book-tag";
export const ORGANIZATION_SET_HIGHLIGHT_TAG_CHANNEL = "organization:set-highlight-tag";
export const THREAD_LIST_CHANNEL = "thread:list";
export const THREAD_GET_CHANNEL = "thread:get";
export const THREAD_OVERVIEW_CHANNEL = "thread:overview";
export const THREAD_GET_HIGHLIGHT_MEMBERSHIP_CHANNEL = "thread:get-highlight-membership";
export const THREAD_CREATE_CHANNEL = "thread:create";
export const THREAD_UPDATE_CHANNEL = "thread:update";
export const THREAD_DELETE_CHANNEL = "thread:delete";
export const THREAD_SET_HIGHLIGHT_MEMBERSHIP_CHANNEL = "thread:set-highlight-membership";
export const DAILY_GET_CHANNEL = "daily:get";
export const DAILY_ENSURE_CHANNEL = "daily:ensure";
export const IMPORT_CHOOSE_CHANNEL = "import:choose-file";
export const IMPORT_CHOOSE_FOLDER_CHANNEL = "import:choose-folder";
export const IMPORT_COMMIT_CHANNEL = "import:commit";
export const IMPORT_READERS_LIST_CHANNEL = "import:list-readers";
export const IMPORT_READER_CHOOSE_CHANNEL = "import:choose-reader";
export const IMPORT_READERS_CHANGED_CHANNEL = "import:readers-changed";
export const IMPORT_APPROVALS_LIST_CHANNEL = "import:list-approvals";
export const IMPORT_READER_APPROVE_CHANNEL = "import:approve-reader";
export const IMPORT_APPROVAL_REMOVE_CHANNEL = "import:remove-approval";
export const IMPORT_AUTOMATIC_CHANNEL = "import:automatic";
export const IMPORT_AUTOMATIC_RECENT_CHANNEL = "import:recent-automatic";
export const IMPORT_FOLDER_WATCH_CHANNEL = "import:watch-folder";
export const IMPORT_FOLDERS_LIST_CHANNEL = "import:list-watched-folders";
export const IMPORT_FOLDER_FORGET_CHANNEL = "import:forget-watched-folder";
export const IMPORT_CONFLICTS_LIST_CHANNEL = "import:list-conflicts";
export const IMPORT_CONFLICT_RESOLVE_CHANNEL = "import:resolve-conflict";
export const SYNC_CONFLICTS_LIST_CHANNEL = "sync:list-conflicts";
export const SYNC_CONFLICT_RESOLVE_CHANNEL = "sync:resolve-conflict";
export const SYNC_RUN_CHANNEL = "sync:run";
export const SYNC_STATUS_CHANNEL = "sync:status";
export const SYNC_STATUS_CHANGED_CHANNEL = "sync:status-changed";
/** Main to renderer: what the Assistant has done so far for one answer. */
export const AI_CHAT_PROGRESS_CHANNEL = "ai:chat-progress";
export const BACKUP_CREATE_CHANNEL = "backup:create";
export const BACKUP_RESTORE_CHANNEL = "backup:restore";
export const LIBRARY_EXPORT_CHANNEL = "library:export";
export const LIBRARY_EXPORT_MARKDOWN_CHANNEL = "library:export-markdown";
export const LIBRARY_STATISTICS_CHANNEL = "library:statistics";
export const LIBRARY_DUPLICATES_CHANNEL = "library:duplicates";
export const UPDATES_CHECK_CHANNEL = "updates:check";
export const UPDATES_INSTALL_CHANNEL = "updates:install";
export const UPDATES_DESCRIBE_CHANNEL = "updates:describe";
export const UPDATES_SET_AUTOMATIC_CHANNEL = "updates:set-automatic";
export const UPDATES_SET_CHANNEL_CHANNEL = "updates:set-channel";
export const UPDATES_AVAILABLE_CHANNEL = "updates:available";
/** Main tells the window whether it is in full screen, where macOS hides its traffic lights. */
export const WINDOW_FULL_SCREEN_CHANNEL = "window:full-screen";
export const DASHBOARDS_DESCRIBE_CHANNEL = "dashboards:describe";
export const DASHBOARDS_SAVE_CHANNEL = "dashboards:save";
export const WIDGETS_SAVE_CHANNEL = "widgets:save";
export const WIDGETS_DELETE_CHANNEL = "widgets:delete";
export const WIDGETS_EVALUATE_CHANNEL = "widgets:evaluate";
export const WIDGETS_EXPORT_CHANNEL = "widgets:export";
export const WIDGETS_IMPORT_CHANNEL = "widgets:import";
export const REMOTE_DESCRIBE_CHANNEL = "remote:describe";
export const REMOTE_CHECK_CHANNEL = "remote:check";
export const REMOTE_INITIALIZE_CHANNEL = "remote:initialize";
export const REMOTE_GOOGLE_CHANNEL = "remote:google";
export const REMOTE_SAVE_CHANNEL = "remote:save";
export const AI_DESCRIBE_CHANNEL = "ai:describe";
export const WORKS_LIST_CHANNEL = "works:list";
export const WORKS_GET_CHANNEL = "works:get";
export const WORKS_CONTENTS_CHANNEL = "works:contents";
export const WORKS_CREATE_CHANNEL = "works:create";
export const WORKS_UPDATE_METADATA_CHANNEL = "works:update-metadata";
export const WORKS_SET_STATUS_CHANNEL = "works:set-status";
export const WORKS_SET_CONTAINED_STATUS_CHANNEL = "works:set-contained-status";
export const WORKS_LIST_ALL_CHANNEL = "works:list-all";
export const WORKS_GET_MANY_CHANNEL = "works:get-many";
export const WORKS_LIST_CONTAINS_LINKS_CHANNEL = "works:list-contains-links";
export const WORKS_PIN_QUOTE_CHANNEL = "works:pin-quote";
export const WORKS_PREVIEW_MEDIUM_CHANNEL = "works:preview-medium";
export const WORKS_CHANGE_MEDIUM_CHANNEL = "works:change-medium";
export const WORKS_LIST_LINKS_CHANNEL = "works:list-links";
export const WORKS_LIST_CONTAINED_CHANNEL = "works:list-contained";
export const WORKS_CREATE_LINK_CHANNEL = "works:create-link";
export const WORKS_CREATE_CONTAINED_CHANNEL = "works:create-contained";
export const WORKS_UPDATE_LINK_CHANNEL = "works:update-link";
export const WORKS_DELETE_LINK_CHANNEL = "works:delete-link";
export const WORKS_DAILY_MEDIA_CHANNEL = "works:daily-media";
export const WORKS_SET_DAILY_MEDIA_CHANNEL = "works:set-daily-media";
export const SOURCES_GET_CHANNEL = "sources:get";
export const SOURCES_IMPORT_FILE_CHANNEL = "sources:import-file";
export const SOURCES_SAVE_TEXT_CHANNEL = "sources:save-text";
export const SOURCES_REMOVE_CHANNEL = "sources:remove";
export const SOURCES_LIST_REFERENCES_CHANNEL = "sources:list-references";
export const SOURCES_ADD_REFERENCE_CHANNEL = "sources:add-reference";
export const SOURCES_REMOVE_REFERENCE_CHANNEL = "sources:remove-reference";
export const AI_SAVE_CHANNEL = "ai:save";
export const AI_SAVE_ASSISTANT_ACCESS_CHANNEL = "ai:save-assistant-access";
export const AI_SAVE_CONNECTION_CHANNEL = "ai:save-connection";
export const AI_REMOVE_CONNECTION_CHANNEL = "ai:remove-connection";
export const AI_ACCEPT_TERMS_CHANNEL = "ai:accept-terms";
export const AI_DESCRIBE_TASK_CHANNEL = "ai:describe-explain-task";
export const AI_CHAT_CHANNEL = "ai:chat";
export const AI_EXPLAIN_CHANNEL = "ai:explain-passage";
export const AI_CANCEL_CHANNEL = "ai:cancel";
export const AI_LOCAL_CLAUDE_CHANNEL = "ai:local-claude";
export const AI_LIST_MODELS_CHANNEL = "ai:list-models";
export const APPEARANCE_DESCRIBE_CHANNEL = "appearance:describe";
export const APPEARANCE_SAVE_CHANNEL = "appearance:save";
export const APPEARANCE_CHANGED_CHANNEL = "appearance:changed";
export const APPEARANCE_EXPORT_THEME_CHANNEL = "appearance:export-theme";
export const APPEARANCE_IMPORT_THEME_CHANNEL = "appearance:import-theme";
export const APPEARANCE_OPEN_THEMES_FOLDER_CHANNEL = "appearance:open-themes-folder";
export const COVER_RESOLVE_CHANNEL = "cover:resolve";
export const COVER_CANCEL_CHANNEL = "cover:cancel";

export interface ResolvedCoverImage {
  readonly url: string;
  /** Absent when the cover has no colour worth deriving an accent from, so
   *  the active theme's placeholder-cover colour stays in charge. */
  readonly accent?: string;
}

export interface DictionaryDefinition {
  readonly partOfSpeech: string;
  readonly definition: string;
  readonly synonyms: readonly string[];
}
export interface DictionaryResult {
  readonly word: string;
  readonly definitions: readonly DictionaryDefinition[];
}

export const DICTIONARY_LOOKUP_CHANNEL = "dictionary:lookup";
export const MCP_DESCRIBE_CHANNEL = "mcp:describe";
export const MCP_CONFIGURE_CHANNEL = "mcp:configure";
export const SHORTCUTS_DESCRIBE_CHANNEL = "shortcuts:describe";
export const SHORTCUTS_SAVE_CHANNEL = "shortcuts:save";
export const WINDOW_CLOSE_CHANNEL = "window:close";

export interface McpConfiguration {
  readonly enabled: boolean;
  /** Whether outside agents may suggest changes, which wait in the app for the reader to confirm. */
  readonly suggestions: boolean;
  readonly clientConfiguration: string;
}

export const AGENT_SUGGESTIONS_LIST_CHANNEL = "agents:list-suggestions";
export const AGENT_SUGGESTIONS_RESOLVE_CHANNEL = "agents:resolve-suggestion";

export const CATALOG_SEARCH_CHANNEL = "catalog:search";
export const CATALOG_SEARCH_WORKS_CHANNEL = "catalog:search-works";
export const CATALOG_FIND_SHOWS_CHANNEL = "catalog:find-shows";
export const CATALOG_ADD_EPISODES_CHANNEL = "catalog:add-episodes";
export const CATALOG_FIND_ALBUMS_CHANNEL = "catalog:find-albums";
export const CATALOG_ADD_TRACKS_CHANNEL = "catalog:add-tracks";
export const CATALOG_FIND_LYRICS_CHANNEL = "catalog:find-lyrics";
export const CATALOG_FIND_SUBTITLES_CHANNEL = "catalog:find-subtitles";
export const CATALOG_SAVE_SUBTITLES_CHANNEL = "catalog:save-subtitles";
export const SUBTITLES_DESCRIBE_CHANNEL = "subtitles:describe";
export const SUBTITLES_SAVE_SETTINGS_CHANNEL = "subtitles:save-settings";

export const CALIBRE_DESCRIBE_CHANNEL = "calibre:describe";
export const CALIBRE_CHOOSE_CHANNEL = "calibre:choose";
export const CALIBRE_SEARCH_CHANNEL = "calibre:search";
export const CALIBRE_LINK_CHANNEL = "calibre:link";
export const READER_UNLINK_CHANNEL = "reader:unlink";
export type CalibreFormat = "EPUB" | "KEPUB" | "PDF";
export interface CalibreReference { readonly format: CalibreFormat; readonly libraryRoot: string; readonly libraryId: string; readonly bookUuid: string }
export interface CalibreConnection { readonly libraryId: string; readonly name: string; readonly bookCount: number }
export interface CalibreBook { readonly formats: readonly CalibreFormat[]; readonly uuid: string; readonly title: string; readonly authors: readonly string[]; readonly isbn13?: string; readonly match: "isbn" | "title-author" | "none" }
export interface CalibreSearch { readonly books: readonly CalibreBook[]; readonly hasMore: boolean }

export const READER_ATTACH_CHANNEL = "reader:attach";
export const READER_OPEN_CHANNEL = "reader:open";
export const READER_POSITION_CHANNEL = "reader:position";

export const PDF_BYTES_CHANNEL = "reader:pdf-bytes";
export const READER_ANCHOR_CHANNEL = "reader:anchor";
export const READER_BOOKMARKS_CHANNEL = "reader:bookmarks";
export const READER_RELOCATE_CHANNEL = "reader:relocate";
export const READER_PLACES_CHANNEL = "reader:places";
/** Books whose linked files are searched for their passages' places in one request, at most. */
export const MAX_READER_PLACES_BOOKS = 200;
export interface ReaderBookmark { readonly chapter: number; readonly paragraph: number; readonly offset?: number }
/** Why a linked book file could not be opened; carried as `[book-file:<kind>(+calibre)]` in the error message. */
export type ReaderFailureKind = "missing" | "changed" | "unreadable" | "invalid-link";
export type ReaderRelocation =
  | { readonly status: "cancelled" }
  /** The chosen file is another edition; call relocate again with confirmation to link it. */
  | { readonly status: "different-edition" }
  | { readonly status: "relinked"; readonly document: ReaderDocument };

/** One table-of-contents entry: a title, the chapter (a PDF page) it starts in, and how deeply it is nested. */
export interface ReaderTocEntry { readonly title: string; readonly chapter: number; readonly depth: number }

export interface ReaderDocument {
  readonly format: "epub" | "pdf" | "article";
  readonly source?: { readonly url: string; readonly capturedAt: number };
  readonly localAnchors?: Readonly<Record<string, string>>;
  readonly bookmarks?: readonly ReaderBookmark[];
  /** The file is reached through a Calibre library link. */
  readonly calibre?: boolean;
  readonly sha256: string;
  readonly chapters: readonly { readonly id: string; readonly title: string; readonly text: string; readonly html?: string; readonly styles?: string; readonly paragraphs?: readonly string[] }[];
  /** The book's own table of contents (PDF outline, EPUB nav or NCX, or detected headings), in reading order. */
  readonly toc?: readonly ReaderTocEntry[];
  readonly position: { readonly chapter: number; readonly paragraph: number; readonly offset?: number };
}

export const ARTICLE_PREVIEW_CHANNEL = "article:preview";
export const ARTICLE_SAVE_CHANNEL = "article:save";
export const ARTICLE_CANCEL_CHANNEL = "article:cancel";
export interface ArticlePreview {
  readonly token: string; readonly url: string; readonly title: string; readonly author: string;
  readonly excerpt: string; readonly paragraphs: number; readonly existing: boolean;
}

/** A passage's public link, if it has one. */
export interface PassagePublication {
  readonly publicId: string;
  readonly active: boolean;
  readonly noteIds: readonly string[];
  /** The passage changed or went away since it was published, so its link is hidden. */
  readonly needsReview: boolean;
}

/**
 * Whether the desktop app stays running with no windows open, so approved
 * readers keep importing, and whether it starts that way when you log in.
 */
export interface BackgroundSettings {
  /** Closing the last window leaves Leaflogue in the menu bar (macOS) or tray. */
  readonly keepRunning: boolean;
  /** Start in the background when you log in. Absent where this build can't, such as a development build or Flatpak. */
  readonly openAtLogin?: boolean;
}

export interface LeaflogueBridge {
  readonly dataScope?: { readonly key: string };
  readonly windows?: {
    open(route: string): Promise<void>;
    reopen(): Promise<void>;
    restoration(enabled?: boolean): Promise<boolean>;
    /** Read the background settings, or change some and get them all back. */
    background?(this: void, change?: Partial<Record<keyof BackgroundSettings, boolean>>): Promise<BackgroundSettings>;
  };
  readonly changes?: { onChanged(listener: () => void): () => void };
  /**
   * Public links to single passages. Only hosts that serve the public pages
   * offer this (a web app built with a public-links address); elsewhere the
   * Publish action is not shown.
   */
  readonly publishing?: {
    /** The host's public page for a published passage. */
    passageUrl(publicId: string): string;
    /**
     * The host's embeddable page for a published passage. It draws the shared
     * card from @leaflogue/ui/passage-embed and reads that module's options
     * from its query string (theme, background, notes, size, card, text,
     * accent), and reports its height to the page around the frame.
     */
    embedUrl(publicId: string): string;
    settings(highlightId: HighlightId): Promise<PassagePublication | null>;
    publish(input: { readonly highlightId: HighlightId; readonly noteIds: readonly string[]; readonly rightsConfirmed: boolean }): Promise<{ readonly publicId: string }>;
    withdraw(publicId: string): Promise<void>;
  };
  /** Desktop-only public web capture; full source text stays on this device. */
  readonly articles?: {
    preview(url: string, operationId: string): Promise<ArticlePreview>;
    save(token: string): Promise<Book>;
    cancel(operationId: string): Promise<void>;
  };
  readonly calibre?: {
    describe(): Promise<CalibreConnection | undefined>;
    choose(): Promise<CalibreConnection | undefined>;
    search(bookId: BookId, query: string): Promise<CalibreSearch>;
    link(bookId: BookId, bookUuid: string, format?: CalibreFormat): Promise<ReaderDocument>;
  };
  readonly catalog?: {
    search(query: string): Promise<CatalogSearch>;
    /** Look up a film, show, album, song or game on Wikidata. Desktop only for now. */
    searchWorks?(medium: CatalogWorkMedium, query: string): Promise<CatalogWorkSearch>;
    /** Find a show on TVmaze by title (and year), for the reader to confirm. Desktop only. */
    findShows?(query: string, year?: number): Promise<readonly CatalogShowListing[]>;
    /** Add the episodes TVmaze lists for a show that the show does not have yet. Desktop only. */
    addEpisodes?(input: AddCatalogEpisodes): Promise<EpisodesAdded>;
    /** Find an album's releases on MusicBrainz by title (and artist), for the reader to confirm. Desktop only. */
    findAlbums?(title: string, artist?: string): Promise<readonly CatalogAlbumListing[]>;
    /** Add the songs a MusicBrainz release lists that the album does not have yet. Desktop only. */
    addTracks?(input: AddCatalogTracks): Promise<TracksAdded>;
    /** Find a song's lyrics on LRCLIB, kept when asked; undefined when LRCLIB has none. Desktop only. */
    findLyrics?(input: FindCatalogLyrics): Promise<WorkSource | undefined>;
    /** Subtitles on OpenSubtitles for a film or episode, with the reader's own key. Desktop only. */
    findSubtitles?(workId: WorkId): Promise<readonly CatalogSubtitleListing[]>;
    /** Download chosen subtitles to read, and keep them as the work's transcript when asked. Desktop only. */
    saveSubtitles?(input: SaveCatalogSubtitles): Promise<WorkSource>;
  };
  /** The reader's own OpenSubtitles key. Desktop only. */
  readonly subtitles?: {
    describe(): Promise<SubtitleSettings>;
    save(input: SubtitleSettingsInput): Promise<SubtitleSettings>;
  };
  /** Desktop-only, local book files. Never automatically uploaded with library sync. */
  readonly reader?: {
    unlink?(bookId: BookId): Promise<void>;
    attach(bookId: BookId): Promise<ReaderDocument | undefined>;
    open(bookId: BookId): Promise<ReaderDocument | undefined>;
    readPdf(bookId: BookId, sha256: string): Promise<Uint8Array>;
    saveAnchor(bookId: BookId, sha256: string, highlightId: HighlightId, location: string | null): Promise<Readonly<Record<string, string>>>;
    saveBookmarks(bookId: BookId, sha256: string, bookmarks: readonly ReaderBookmark[]): Promise<readonly ReaderBookmark[]>;
    savePosition(bookId: BookId, sha256: string, chapter: number, paragraph: number, offset?: number, observedAt?: number): Promise<void>;
    /** Choose where a moved book file is now. Pass true to link the file chosen last when it was another edition. */
    relocate?(bookId: BookId, acceptDifferentEdition?: boolean): Promise<ReaderRelocation>;
    /**
     * Readable places ("Chapter 3 · 42%", "Page 12") found in each book's linked
     * file, by highlight, for passages whose reader stored only a machine anchor.
     * Books without a linked file, or whose file can't be read, add nothing.
     */
    places?(bookIds: readonly BookId[]): Promise<Readonly<Record<HighlightId, string>>>;
  };
  readonly system: {
    getCapabilities(): Promise<SystemCapabilities>;
    completeSetup(): Promise<SystemCapabilities>;
    /** Ask the reader to confirm, then open an https link in their browser. */
    openExternal(url: string): Promise<boolean>;
    /** Bundled English dictionary, present on desktop; no network access. */
    lookupWord?(this: void, word: string): Promise<DictionaryResult>;
    describeMcp?(this: void): Promise<McpConfiguration>;
    configureMcp?(this: void, enabled: boolean, suggestions?: boolean): Promise<McpConfiguration>;
    /** Changes outside agents suggested, waiting for the reader. */
    listAgentSuggestions?(this: void): Promise<readonly import("./assistant").AssistantProposalCard[]>;
    /** The reader confirmed or dismissed one; it leaves the list. */
    resolveAgentSuggestion?(this: void, id: string): Promise<void>;
    /** Keyboard shortcuts changed from their defaults, kept in the desktop config file. */
    describeShortcuts?(this: void): Promise<ShortcutOverrides>;
    /** Replace every change from the defaults; returns what was saved. */
    saveShortcuts?(this: void, overrides: ShortcutOverrides): Promise<ShortcutOverrides>;
    /** Close this window, as the system's own Close Window would. */
    closeWindow?(this: void): Promise<void>;
  };
  readonly library: {
    listBooks(options?: { readonly includeArchived?: boolean }): Promise<readonly Book[]>;
    /** Likely duplicate books and repeated passages; suggestions only. */
    findDuplicates(): Promise<LibraryDuplicates>;
    createBook(input: NewBook): Promise<Book>;
    updateBookMetadata(input: UpdateBookMetadata): Promise<Book>;
    getMetadataSource(id: BookId): Promise<BookMetadataSource | undefined>;
    getBookContents(id: BookId): Promise<BookContents | undefined>;
    listHighlights(query: HighlightQuery): Promise<HighlightPage>;
    /** Absent where reflections on every work aren't available yet (the web). */
    listReflections?(query: ReflectionQuery): Promise<ReflectionPage>;
    createHighlight(input: NewHighlight): Promise<Highlight>;
    updateHighlight(input: UpdateHighlight): Promise<Highlight>;
    createNote(input: NewNote): Promise<Note>;
    updateNote(input: UpdateNote): Promise<Note>;
    deleteHighlight(input: DeleteHighlight): Promise<AnnotationDeletionReceipt>;
    deleteNote(input: DeleteNote): Promise<AnnotationDeletionReceipt>;
    getHighlightSource(bookId: BookId, highlightId: HighlightId): Promise<HighlightSource | undefined>;
    resetHighlightToSource(input: ResetHighlightToSource): Promise<Highlight>;
    deleteBook(input: DeleteBook): Promise<void>;
    setBookArchived(input: SetBookArchived): Promise<BookArchiveChange>;
    listReadingStatusHistory(id: BookId): Promise<ReadingStatusHistoryPage>;
    setBookReadingStatus(input: SetBookReadingStatus): Promise<BookReadingStatusChange>;
    setBookCompletionDate(input: SetBookCompletionDate): Promise<Book>;
    mergeBooks(input: MergeBooks): Promise<MergeBooksReceipt>;
  };
  readonly covers: {
    /** Resolve a remote cover through the bounded main-process cache. */
    resolve(sourceUrl: string, requestId: string): Promise<ResolvedCoverImage | undefined>;
    cancel(requestId: string): Promise<void>;
  };
  readonly organization: {
    listCollections(): Promise<readonly Collection[]>;
    listTags(): Promise<readonly Tag[]>;
    getBook(id: BookId): Promise<BookOrganization | undefined>;
    /** Optional: every work's collections and tags in one call, archived works included, for the shelf. */
    listBooks?(): Promise<readonly BookOrganization[]>;
    createCollection(input: NewCollection): Promise<Collection>;
    updateCollection(input: UpdateCollection): Promise<Collection>;
    deleteCollection(input: DeleteCollection): Promise<void>;
    createTag(input: NewTag): Promise<Tag>;
    updateTag(input: UpdateTag): Promise<Tag>;
    deleteTag(input: DeleteTag): Promise<void>;
    setBookCollection(input: SetBookCollectionMembership): Promise<BookOrganization>;
    setBookTag(input: SetBookTagMembership): Promise<BookOrganization>;
    setHighlightTag(input: SetHighlightTagMembership): Promise<BookOrganization>;
  };
  readonly threads: {
    list(): Promise<readonly Thread[]>;
    get(id: ThreadId): Promise<ThreadDetails | undefined>;
    /** Optional: the list's figures in one call, so the list needn't read every thread. */
    overview?(): Promise<ThreadOverview>;
    getHighlightMembership(bookId: BookId, highlightId: HighlightId): Promise<readonly ThreadId[]>;
    create(input: NewThread): Promise<Thread>;
    update(input: UpdateThread): Promise<Thread>;
    delete(input: DeleteThread): Promise<void>;
    setHighlightMembership(input: SetHighlightThreadMembership): Promise<ThreadMembershipReceipt>;
  };
  readonly daily: {
    get(timezone: string): Promise<DailyHighlight | undefined>;
    ensure(input: EnsureDailyHighlight): Promise<DailyHighlight | undefined>;
  };
  readonly imports: {
    chooseFile(): Promise<PendingImport | undefined>;
    /** Choose a folder and read every KOReader sidecar inside it. */
    chooseFolder(): Promise<PendingImport | undefined>;
    /** E-readers currently plugged in. */
    listReaders(): Promise<readonly ConnectedReader[]>;
    /** Read a connected reader's annotations file for review, without a file dialog. */
    chooseReader(id: string): Promise<PendingImport | undefined>;
    onReadersChanged(listener: (readers: readonly ConnectedReader[]) => void): () => void;
    /** Readers approved for automatic import on this computer. Desktop only. */
    listApprovals?(this: void): Promise<readonly ReaderApproval[]>;
    /**
     * Approve a connected reader for automatic import into the source its
     * last import in this session went to. Desktop only.
     */
    approveReader?(this: void, readerId: string): Promise<ReaderApproval>;
    removeApproval?(this: void, readerId: string): Promise<void>;
    /**
     * Choose a folder to remember and import from. Web: a reader's drive, or
     * a folder of Boox exports, through the browser's folder picker. Desktop:
     * a folder of Boox exports to watch (plugged-in drives are found by
     * themselves).
     */
    connectReader?(this: void): Promise<ConnectedReader | undefined>;
    /** Web only: let Leaflogue read a remembered drive again. Call from a click. */
    allowReader?(this: void, readerId: string): Promise<void>;
    /** Every remembered drive or watched folder, connected or not. */
    listRememberedReaders?(this: void): Promise<readonly ConnectedReader[]>;
    /** Forget a remembered drive or watched folder, and stop importing from it automatically. */
    forgetReader?(this: void, readerId: string): Promise<void>;
    onAutomaticImport?(this: void, listener: (event: AutomaticImport) => void): () => void;
    /** Desktop: this session's automatic imports, oldest first, including any from while no window was open. */
    recentAutomaticImports?(this: void): Promise<readonly AutomaticImport[]>;
    commit(input: CommitImport): Promise<ImportReceipt>;
    listConflicts(): Promise<readonly ImportConflict[]>;
    resolveConflict(input: ResolveImportConflict): Promise<void>;
  };
  /**
   * Where this bridge runs, known before `system.getCapabilities` answers, so
   * the interface never shows desktop-only controls in the web app while it
   * loads. Absent in the desktop app.
   */
  readonly host?: SystemHost;
  /** The web app's signed-in session; the desktop app has none. */
  readonly session?: {
    signOut(): Promise<void>;
    /** On Convex: sign out and choose another deployment. */
    changeDeployment?(): Promise<void>;
  };
  readonly sync: {
    listConflicts(): Promise<SyncConflictPage>;
    resolveConflict(input: ResolveSyncConflict): Promise<void>;
    run(options?: SyncRunOptions): Promise<SyncRunResult>;
    status(): Promise<SyncStatus>;
    onStatus(listener: (status: SyncStatus) => void): () => void;
  };
  readonly backups: {
    create(): Promise<BackupReceipt | undefined>;
    restore(): Promise<RestoreReceipt | undefined>;
  };
  readonly exports: {
    create(): Promise<LibraryExportReceipt | undefined>;
    /** Write Markdown files (one per book, plus library.md) into a new folder the reader picks a location for. */
    createMarkdown(options: MarkdownExportOptions): Promise<MarkdownExportReceipt | undefined>;
  };
  readonly statistics: {
    get(): Promise<LibraryStatistics>;
  };
  readonly dashboards: {
    describe(): Promise<DashboardLayouts>;
    /** Save one dashboard's layout; `null` returns it to the default. */
    save(dashboard: DashboardId, layout: readonly DashboardPlacement[] | null): Promise<DashboardLayouts>;
  };
  readonly widgets: {
    /** Add a custom widget, or replace the one with the same ID. */
    save(widget: CustomWidget): Promise<DashboardLayouts>;
    /** Remove a custom widget and every placement of it. */
    delete(id: string): Promise<DashboardLayouts>;
    /** Count each recipe over the library, in order. */
    evaluate(widgets: readonly CustomWidget[]): Promise<readonly WidgetResult[]>;
    /** Save a widget to a `.leaflogue-widget.json` file the reader picks. */
    export(id: string): Promise<WidgetExportReceipt | undefined>;
    /** Read widget files the reader picks and add them. */
    import(): Promise<WidgetImportReceipt | undefined>;
  };
  readonly updates: {
    check(): Promise<UpdateStatus>;
    /** Download, verify, and install the update the last check found, then restart. */
    install(): Promise<void>;
    describe(): Promise<UpdateSettings>;
    setAutomaticCheck(enabled: boolean): Promise<UpdateSettings>;
    /** Save another channel and check it at once; refused while a check or install runs. */
    setChannel(channel: UpdateChannelName): Promise<UpdateChannelSwitch>;
    /** Called when an automatic check finds a verified newer version. */
    onAvailable(listener: (version: string) => void): () => void;
  };
  readonly remote: {
    describe(): Promise<RemoteConfigurationSummary>;
    save(input: RemoteSetupInput): Promise<RemoteConfigurationSummary | undefined>;
    check(): Promise<RemoteDatabaseStatus>;
    initialize(): Promise<RemoteDatabaseStatus>;
    google(action: "connect" | "disconnect"): Promise<boolean>;
  };
  /**
   * Every medium's works: books, films, shows and episodes, albums and songs,
   * games. The web reads them on Convex (books only on apps/server) and leaves
   * adding, editing, linking and pinning to the desktop until the hosted upgrade.
   */
  readonly works: {
    list(query?: WorkQuery): Promise<WorkPage>;
    get(id: WorkId): Promise<Work | undefined>;
    getContents(id: WorkId): Promise<WorkContents | undefined>;
    create(input: NewWork): Promise<Work>;
    updateMetadata(input: UpdateWorkMetadata): Promise<Work>;
    setStatus(input: SetBookReadingStatus): Promise<WorkReadingStatusChange>;
    /** Mark every episode of a show watched or not watched at once. Desktop only. */
    setContainedStatus?(input: SetContainedStatus): Promise<ContainedStatusChange>;
    /** Every work matching `query` in one call, newest change first. Hosts without it are paged through `list`. */
    listAll?(query?: Pick<WorkQuery, "medium" | "includeArchived">): Promise<readonly Work[]>;
    /** Live works by id in one call (at most 1,000); missing ids are left out. */
    getMany?(ids: readonly WorkId[]): Promise<readonly Work[]>;
    /** Every live "contains" link in one call, for grouping songs and episodes. Desktop only. */
    listContainsLinks?(): Promise<readonly WorkLink[]>;
    /** Keep one of the work's quotes at the top of its page, or clear it with null. */
    pinQuote(input: PinQuote): Promise<Work>;
    /** What changing the medium would drop, with the token that confirms it. */
    previewMediumChange(id: WorkId, medium: WorkMedium): Promise<WorkMediumChangePreview>;
    changeMedium(input: ChangeWorkMedium): Promise<WorkMediumChange>;
    listLinks(id: WorkId, query?: WorkLinkQuery): Promise<WorkLinkPage>;
    /** The works inside this one (a show's episodes, an album's songs) with the links that place them. */
    listContained(id: WorkId): Promise<readonly ContainedWork[]>;
    createLink(input: NewWorkLink): Promise<WorkLink>;
    /** Add a work inside another, such as an episode in its show: both or neither. */
    createContained(input: NewContainedWork): Promise<ContainedWork>;
    updateLink(input: UpdateWorkLink): Promise<WorkLink>;
    deleteLink(input: DeleteWorkLink): Promise<void>;
    getDailyMedia(): Promise<DailyMediaSetting>;
    setDailyMedia(media: readonly WorkMedium[], expectedRevision: number): Promise<DailyMediaSetting>;
  };
  /**
   * Desktop only: the lyrics, transcript or reference links kept beside a
   * work on this device. Not synced; the web has none yet.
   */
  readonly sources?: {
    get(workId: WorkId): Promise<WorkSource | undefined>;
    /** Choose a file in the system dialog; undefined when the reader cancels. Null revision adds the first one. */
    importFile(workId: WorkId, expectedRevision: number | null): Promise<WorkSource | undefined>;
    /** Keep pasted lyrics or a pasted transcript. */
    saveText(input: SaveWorkSourceText): Promise<WorkSource>;
    remove(input: RemoveWorkSource): Promise<void>;
    listReferences(workId: WorkId): Promise<readonly WorkReference[]>;
    addReference(input: NewWorkReference): Promise<WorkReference>;
    removeReference(input: RemoveWorkReference): Promise<void>;
  };
  readonly ai: {
    describe(): Promise<AiConfigurationSummary>;
    save(input: AiSettingsInput): Promise<AiConfigurationSummary>;
    /** What the Assistant may do; absent where it has no library to reach (the web). */
    saveAssistantAccess?(input: AssistantAccess): Promise<AiConfigurationSummary>;
    saveConnection(input: AiConnectionInput): Promise<AiConnectionSaved>;
    removeConnection(connectionId: string): Promise<AiConfigurationSummary>;
    /** Record that the reader accepted what this connection receives. */
    acceptTerms(connectionId: string): Promise<AiConfigurationSummary>;
    /** Desktop conversation containing only user-provided messages, without library context. */
    chat(input: AiChatRequest): Promise<PassageExplanation>;
    /** Optional: each answer's steps as it works, until it ends. */
    onChatProgress?(listener: (progress: import("./assistant").AssistantProgress) => void): () => void;
    /** What an explanation would transmit, without sending anything. A choice overrides the default connection and model. */
    describeExplainTask(bookId: BookId, highlightId: HighlightId, includeNotes: boolean, choice?: AiChoice): Promise<AiTaskDisclosure>;
    explainPassage(input: ExplainPassageRequest): Promise<PassageExplanation>;
    cancel(requestId: string): Promise<void>;
    /** Whether the reader's own Claude Code for this connection is installed and signed in (desktop only). */
    localClaude(connectionId: string): Promise<LocalClaudeStatus>;
    /**
     * The models a subscription's own CLI offers this account, or null when it does not say (not installed, or too old).
     * Answers are remembered for a day; `refresh` asks again. Absent where no CLI can run (the web).
     */
    listModels?(connectionId: string, refresh?: boolean): Promise<readonly string[] | null>;
  };
  readonly appearance: {
    describe(): Promise<AppearanceConfiguration>;
    save(input: AppearanceSettingsInput): Promise<AppearanceConfiguration>;
    exportTheme(themeId: string): Promise<ThemeExportReceipt | undefined>;
    importTheme(): Promise<AppearanceConfiguration | undefined>;
    /** Opens the folder whose theme files are picked up automatically, creating it if needed; returns its path. */
    openThemesFolder(): Promise<string>;
    onChanged(listener: (configuration: AppearanceConfiguration) => void): () => void;
  };
}

type BridgeChannelTable = {
  readonly [N in keyof LeaflogueBridge]?: { readonly [M in keyof NonNullable<LeaflogueBridge[N]>]?: string };
};

/**
 * Which desktop IPC channel answers each request-and-reply bridge method. The
 * preload builds the bridge from this table and the main process types each
 * handler's reply from it, so a channel, its method and its result type are
 * declared once. Event subscriptions (`on…`) are not requests and are not here.
 */
export const BRIDGE_CHANNELS = {
  windows: { open: WINDOW_OPEN_CHANNEL, reopen: WINDOW_REOPEN_CHANNEL, restoration: WORKSPACE_SETTINGS_CHANNEL, background: BACKGROUND_SETTINGS_CHANNEL },
  catalog: { search: CATALOG_SEARCH_CHANNEL, searchWorks: CATALOG_SEARCH_WORKS_CHANNEL, findShows: CATALOG_FIND_SHOWS_CHANNEL, addEpisodes: CATALOG_ADD_EPISODES_CHANNEL,
    findAlbums: CATALOG_FIND_ALBUMS_CHANNEL, addTracks: CATALOG_ADD_TRACKS_CHANNEL, findLyrics: CATALOG_FIND_LYRICS_CHANNEL,
    findSubtitles: CATALOG_FIND_SUBTITLES_CHANNEL, saveSubtitles: CATALOG_SAVE_SUBTITLES_CHANNEL },
  subtitles: { describe: SUBTITLES_DESCRIBE_CHANNEL, save: SUBTITLES_SAVE_SETTINGS_CHANNEL },
  calibre: { describe: CALIBRE_DESCRIBE_CHANNEL, choose: CALIBRE_CHOOSE_CHANNEL, search: CALIBRE_SEARCH_CHANNEL, link: CALIBRE_LINK_CHANNEL },
  articles: { preview: ARTICLE_PREVIEW_CHANNEL, save: ARTICLE_SAVE_CHANNEL, cancel: ARTICLE_CANCEL_CHANNEL },
  reader: {
    unlink: READER_UNLINK_CHANNEL, attach: READER_ATTACH_CHANNEL, open: READER_OPEN_CHANNEL, readPdf: PDF_BYTES_CHANNEL,
    saveAnchor: READER_ANCHOR_CHANNEL, saveBookmarks: READER_BOOKMARKS_CHANNEL, savePosition: READER_POSITION_CHANNEL,
    relocate: READER_RELOCATE_CHANNEL, places: READER_PLACES_CHANNEL,
  },
  system: {
    describeMcp: MCP_DESCRIBE_CHANNEL, configureMcp: MCP_CONFIGURE_CHANNEL, lookupWord: DICTIONARY_LOOKUP_CHANNEL,
    listAgentSuggestions: AGENT_SUGGESTIONS_LIST_CHANNEL, resolveAgentSuggestion: AGENT_SUGGESTIONS_RESOLVE_CHANNEL,
    describeShortcuts: SHORTCUTS_DESCRIBE_CHANNEL, saveShortcuts: SHORTCUTS_SAVE_CHANNEL, closeWindow: WINDOW_CLOSE_CHANNEL,
    getCapabilities: SYSTEM_CAPABILITIES_CHANNEL, completeSetup: SYSTEM_COMPLETE_SETUP_CHANNEL, openExternal: SYSTEM_OPEN_EXTERNAL_CHANNEL,
  },
  library: {
    findDuplicates: LIBRARY_DUPLICATES_CHANNEL, listBooks: LIBRARY_LIST_CHANNEL, createBook: LIBRARY_CREATE_CHANNEL,
    updateBookMetadata: LIBRARY_UPDATE_METADATA_CHANNEL, getMetadataSource: LIBRARY_METADATA_SOURCE_CHANNEL,
    getBookContents: LIBRARY_GET_CONTENTS_CHANNEL, listHighlights: LIBRARY_LIST_HIGHLIGHTS_CHANNEL, listReflections: LIBRARY_LIST_REFLECTIONS_CHANNEL,
    createHighlight: LIBRARY_CREATE_HIGHLIGHT_CHANNEL, updateHighlight: LIBRARY_UPDATE_HIGHLIGHT_CHANNEL,
    createNote: LIBRARY_CREATE_NOTE_CHANNEL, updateNote: LIBRARY_UPDATE_NOTE_CHANNEL, deleteHighlight: LIBRARY_DELETE_HIGHLIGHT_CHANNEL,
    deleteNote: LIBRARY_DELETE_NOTE_CHANNEL, getHighlightSource: LIBRARY_HIGHLIGHT_SOURCE_CHANNEL,
    resetHighlightToSource: LIBRARY_RESET_HIGHLIGHT_CHANNEL, deleteBook: LIBRARY_DELETE_BOOK_CHANNEL,
    setBookArchived: LIBRARY_SET_BOOK_ARCHIVED_CHANNEL, listReadingStatusHistory: LIBRARY_LIST_READING_STATUS_CHANNEL,
    setBookReadingStatus: LIBRARY_SET_READING_STATUS_CHANNEL, setBookCompletionDate: LIBRARY_SET_COMPLETION_DATE_CHANNEL,
    mergeBooks: LIBRARY_MERGE_BOOKS_CHANNEL,
  },
  covers: { resolve: COVER_RESOLVE_CHANNEL, cancel: COVER_CANCEL_CHANNEL },
  organization: {
    listCollections: ORGANIZATION_LIST_COLLECTIONS_CHANNEL, listTags: ORGANIZATION_LIST_TAGS_CHANNEL,
    getBook: ORGANIZATION_GET_BOOK_CHANNEL, listBooks: ORGANIZATION_LIST_BOOKS_CHANNEL, createCollection: ORGANIZATION_CREATE_COLLECTION_CHANNEL,
    updateCollection: ORGANIZATION_UPDATE_COLLECTION_CHANNEL, deleteCollection: ORGANIZATION_DELETE_COLLECTION_CHANNEL,
    createTag: ORGANIZATION_CREATE_TAG_CHANNEL, updateTag: ORGANIZATION_UPDATE_TAG_CHANNEL, deleteTag: ORGANIZATION_DELETE_TAG_CHANNEL,
    setBookCollection: ORGANIZATION_SET_BOOK_COLLECTION_CHANNEL, setBookTag: ORGANIZATION_SET_BOOK_TAG_CHANNEL,
    setHighlightTag: ORGANIZATION_SET_HIGHLIGHT_TAG_CHANNEL,
  },
  threads: {
    list: THREAD_LIST_CHANNEL, get: THREAD_GET_CHANNEL, overview: THREAD_OVERVIEW_CHANNEL, getHighlightMembership: THREAD_GET_HIGHLIGHT_MEMBERSHIP_CHANNEL,
    create: THREAD_CREATE_CHANNEL, update: THREAD_UPDATE_CHANNEL, delete: THREAD_DELETE_CHANNEL,
    setHighlightMembership: THREAD_SET_HIGHLIGHT_MEMBERSHIP_CHANNEL,
  },
  daily: { get: DAILY_GET_CHANNEL, ensure: DAILY_ENSURE_CHANNEL },
  imports: {
    chooseFile: IMPORT_CHOOSE_CHANNEL, chooseFolder: IMPORT_CHOOSE_FOLDER_CHANNEL, listReaders: IMPORT_READERS_LIST_CHANNEL,
    chooseReader: IMPORT_READER_CHOOSE_CHANNEL, commit: IMPORT_COMMIT_CHANNEL, listConflicts: IMPORT_CONFLICTS_LIST_CHANNEL,
    resolveConflict: IMPORT_CONFLICT_RESOLVE_CHANNEL, listApprovals: IMPORT_APPROVALS_LIST_CHANNEL,
    approveReader: IMPORT_READER_APPROVE_CHANNEL, removeApproval: IMPORT_APPROVAL_REMOVE_CHANNEL,
    recentAutomaticImports: IMPORT_AUTOMATIC_RECENT_CHANNEL,
    connectReader: IMPORT_FOLDER_WATCH_CHANNEL, listRememberedReaders: IMPORT_FOLDERS_LIST_CHANNEL,
    forgetReader: IMPORT_FOLDER_FORGET_CHANNEL,
  },
  sync: { listConflicts: SYNC_CONFLICTS_LIST_CHANNEL, resolveConflict: SYNC_CONFLICT_RESOLVE_CHANNEL, run: SYNC_RUN_CHANNEL, status: SYNC_STATUS_CHANNEL },
  backups: { create: BACKUP_CREATE_CHANNEL, restore: BACKUP_RESTORE_CHANNEL },
  exports: { create: LIBRARY_EXPORT_CHANNEL, createMarkdown: LIBRARY_EXPORT_MARKDOWN_CHANNEL },
  statistics: { get: LIBRARY_STATISTICS_CHANNEL },
  dashboards: { describe: DASHBOARDS_DESCRIBE_CHANNEL, save: DASHBOARDS_SAVE_CHANNEL },
  widgets: { save: WIDGETS_SAVE_CHANNEL, delete: WIDGETS_DELETE_CHANNEL, evaluate: WIDGETS_EVALUATE_CHANNEL, export: WIDGETS_EXPORT_CHANNEL, import: WIDGETS_IMPORT_CHANNEL },
  updates: { check: UPDATES_CHECK_CHANNEL, install: UPDATES_INSTALL_CHANNEL, describe: UPDATES_DESCRIBE_CHANNEL, setAutomaticCheck: UPDATES_SET_AUTOMATIC_CHANNEL, setChannel: UPDATES_SET_CHANNEL_CHANNEL },
  remote: { describe: REMOTE_DESCRIBE_CHANNEL, save: REMOTE_SAVE_CHANNEL, check: REMOTE_CHECK_CHANNEL, initialize: REMOTE_INITIALIZE_CHANNEL, google: REMOTE_GOOGLE_CHANNEL },
  works: {
    list: WORKS_LIST_CHANNEL, get: WORKS_GET_CHANNEL, getContents: WORKS_CONTENTS_CHANNEL, create: WORKS_CREATE_CHANNEL,
    updateMetadata: WORKS_UPDATE_METADATA_CHANNEL, setStatus: WORKS_SET_STATUS_CHANNEL, setContainedStatus: WORKS_SET_CONTAINED_STATUS_CHANNEL,
    listAll: WORKS_LIST_ALL_CHANNEL, getMany: WORKS_GET_MANY_CHANNEL, listContainsLinks: WORKS_LIST_CONTAINS_LINKS_CHANNEL, pinQuote: WORKS_PIN_QUOTE_CHANNEL,
    previewMediumChange: WORKS_PREVIEW_MEDIUM_CHANNEL, changeMedium: WORKS_CHANGE_MEDIUM_CHANNEL,
    listLinks: WORKS_LIST_LINKS_CHANNEL, listContained: WORKS_LIST_CONTAINED_CHANNEL, createLink: WORKS_CREATE_LINK_CHANNEL, createContained: WORKS_CREATE_CONTAINED_CHANNEL, updateLink: WORKS_UPDATE_LINK_CHANNEL, deleteLink: WORKS_DELETE_LINK_CHANNEL,
    getDailyMedia: WORKS_DAILY_MEDIA_CHANNEL, setDailyMedia: WORKS_SET_DAILY_MEDIA_CHANNEL,
  },
  sources: {
    get: SOURCES_GET_CHANNEL, importFile: SOURCES_IMPORT_FILE_CHANNEL, saveText: SOURCES_SAVE_TEXT_CHANNEL, remove: SOURCES_REMOVE_CHANNEL,
    listReferences: SOURCES_LIST_REFERENCES_CHANNEL, addReference: SOURCES_ADD_REFERENCE_CHANNEL, removeReference: SOURCES_REMOVE_REFERENCE_CHANNEL,
  },
  ai: {
    describe: AI_DESCRIBE_CHANNEL, save: AI_SAVE_CHANNEL, saveAssistantAccess: AI_SAVE_ASSISTANT_ACCESS_CHANNEL, acceptTerms: AI_ACCEPT_TERMS_CHANNEL, describeExplainTask: AI_DESCRIBE_TASK_CHANNEL,
    chat: AI_CHAT_CHANNEL, explainPassage: AI_EXPLAIN_CHANNEL, cancel: AI_CANCEL_CHANNEL, localClaude: AI_LOCAL_CLAUDE_CHANNEL, listModels: AI_LIST_MODELS_CHANNEL,
    saveConnection: AI_SAVE_CONNECTION_CHANNEL, removeConnection: AI_REMOVE_CONNECTION_CHANNEL,
  },
  appearance: {
    describe: APPEARANCE_DESCRIBE_CHANNEL, save: APPEARANCE_SAVE_CHANNEL, exportTheme: APPEARANCE_EXPORT_THEME_CHANNEL,
    importTheme: APPEARANCE_IMPORT_THEME_CHANNEL, openThemesFolder: APPEARANCE_OPEN_THEMES_FOLDER_CHANNEL,
  },
} as const satisfies BridgeChannelTable;

type BridgeTable = typeof BRIDGE_CHANNELS;
type BridgeMethod<N extends keyof BridgeTable, M extends keyof BridgeTable[N]> =
  Extract<NonNullable<LeaflogueBridge[N]>[M & keyof NonNullable<LeaflogueBridge[N]>], (...args: never[]) => unknown>;

/** Every request-and-reply desktop IPC channel. */
export type BridgeChannel = { [N in keyof BridgeTable]: BridgeTable[N][keyof BridgeTable[N]] }[keyof BridgeTable];

/** What the main process must reply on `C`: the resolved result of its bridge method. */
export type BridgeChannelResult<C extends BridgeChannel> = {
  [N in keyof BridgeTable]: {
    [M in keyof BridgeTable[N]]: BridgeTable[N][M] extends C ? Awaited<ReturnType<BridgeMethod<N, M>>> : never
  }[keyof BridgeTable[N]]
}[keyof BridgeTable];

/** The bridge methods `namespace` exposes through the table, with their exact types. */
export type BridgeInvokers<N extends keyof BridgeTable> = Pick<NonNullable<LeaflogueBridge[N]>, keyof BridgeTable[N] & keyof NonNullable<LeaflogueBridge[N]>>;

export * from "./works";
export * from "./assistant";
export * from "./sources";
export * from "./shortcuts";
export * from "./remote-providers";
