import type { Book, BookId, ReadingStatus } from "./index";
import type { SourceFormat, WorkSourceView } from "./sources";

/** Work identities use the existing library root; links never allocate another book identity. */
export type WorkId = BookId;
export const WORK_MEDIA = Object.freeze(["book", "film", "show", "episode", "album", "recording", "game"] as const);
export type WorkMedium = typeof WORK_MEDIA[number];
export type ChildWorkMedium = "episode" | "recording";
/**
 * Media without a status of their own. A song is replayed, so it is never
 * "listened"; an episode is watched, so it keeps a status like any film.
 */
export type StatuslessMedium = "recording";

/**
 * The media Statistics shows as tabs, in tab order. Works inside another
 * count under their parent's: episodes under shows, albums and songs under
 * music.
 */
export const STATISTICS_MEDIA = Object.freeze(["book", "film", "show", "music", "game"] as const);
export type StatisticsMedium = typeof STATISTICS_MEDIA[number];
/** Every medium together, or one of them. */
export type StatisticsScope = "all" | StatisticsMedium;
export const STATISTICS_PERIODS = Object.freeze(["year", "all"] as const);
/** This calendar year in the reader's time zone, or everything. */
export type StatisticsPeriod = typeof STATISTICS_PERIODS[number];

/** How Statistics names a medium and what finishing one of its works means. */
export interface WorkStatisticsPolicy {
  readonly medium: StatisticsMedium;
  /** The tab: "Books", "Music". */
  readonly label: string;
  /** The page title while its tab is chosen: "Your reading". */
  readonly title: string;
  /**
   * What a finished work is called ("book finished", "films watched").
   * Absent where finishing means nothing, such as music, which is replayed.
   */
  readonly finished?: { readonly one: string; readonly other: string };
  /**
   * The medium whose finishes the Finished figure counts, when it is not the
   * tab's own works. Shows count episodes: a show is watched an episode at a
   * time, and a whole show is too coarse to say how much was watched.
   */
  readonly finishedUnit?: WorkMedium;
  /** Why nothing is counted as finished, for media without `finished`. */
  readonly unfinished?: string;
}

/** One person or company and what they did, in a role the work's medium names. */
export interface WorkCredit {
  readonly role: string;
  readonly name: string;
  /** Who they played or voiced, for cast. */
  readonly character?: string;
}

type Credits = { readonly credits?: readonly WorkCredit[] };
export const SHOW_FORMATS = Object.freeze(["anime"] as const);
export type ShowFormat = typeof SHOW_FORMATS[number];

/** Books keep their authors; every other medium can carry credits by role. */
export interface WorkDetailsByMedium {
  readonly book: Readonly<Record<string, never>>;
  readonly film: { readonly version?: string; readonly durationSeconds?: number } & Credits;
  /** `format` tells an anime apart from other shows; both share the show's episodes and statuses. */
  readonly show: { readonly version?: string; readonly format?: ShowFormat } & Credits;
  readonly episode: { readonly version?: string; readonly durationSeconds?: number } & Credits;
  readonly album: { readonly version?: string } & Credits;
  readonly recording: { readonly version?: string; readonly durationSeconds?: number } & Credits;
  readonly game: { readonly version?: string; readonly platforms?: readonly string[] } & Credits;
}

/** Fields carried alongside the existing book-root identity and common metadata. */
export type SyncedWorkFields = {
  [M in WorkMedium]: {
    readonly medium: M;
    readonly releaseYear?: number;
    readonly details: WorkDetailsByMedium[M];
    /** The pinned quote's id. It may arrive before the quote does; readers show it once it is live. */
    readonly pinnedHighlightId?: import("./index").HighlightId;
  }
}[WorkMedium];

type BookFields = Pick<Book, "publisher" | "series" | "seriesNumber" | "isbn13">;
type MediumBookFields<M extends WorkMedium> = M extends "book" ? BookFields : { readonly [K in keyof BookFields]?: never };
type SharedMetadata = Pick<Book, "title" | "authors" | "description" | "language" | "coverUrl">;

/** `authors` holds the creators, with the role named by the medium's adapter. */
export type WorkMetadata<M extends WorkMedium = WorkMedium> = {
  [K in M]: SharedMetadata & MediumBookFields<K> & {
    readonly medium: K;
    readonly releaseYear?: number;
    readonly details: WorkDetailsByMedium[K];
  }
}[M];

/** Input to the shared work editor; omitted creators/details normalize to empty values. */
export type NewWork<M extends WorkMedium = WorkMedium> = {
  [K in M]: Omit<WorkMetadata<K>, "authors" | "details"> & {
    readonly authors?: readonly string[];
    readonly details?: WorkDetailsByMedium[K];
  }
}[M];

type WorkIdentity = Pick<Book, "id" | "archived" | "createdAt" | "updatedAt" | "revision" | "highlightCount"> & {
  /** The quote the reader keeps at the top of the work; present only while it is a live quote of this work. */
  readonly pinnedHighlightId?: import("./index").HighlightId;
};

/** Pin one of the work's quotes, or clear the pin with null. */
export interface PinQuote {
  readonly workId: WorkId;
  readonly highlightId: import("./index").HighlightId | null;
  readonly expectedRevision: number;
}
export type Work<M extends WorkMedium = WorkMedium> = {
  [K in M]: WorkIdentity & WorkMetadata<K> & (K extends StatuslessMedium
    ? { readonly status?: never; readonly completedOn?: never }
    : Pick<Book, "status" | "completedOn">)
}[M];

export interface WorkStatusOption {
  readonly value: ReadingStatus;
  readonly label: string;
}

export type WorkDetailField<M extends WorkMedium = WorkMedium> = M extends "book" ? never : M extends WorkMedium ? {
  [K in keyof WorkDetailsByMedium[M]]-?: {
    readonly key: K;
    readonly label: string;
    readonly kind: string extends NonNullable<WorkDetailsByMedium[M][K]> ? "text"
      : NonNullable<WorkDetailsByMedium[M][K]> extends string ? "choice"
      : NonNullable<WorkDetailsByMedium[M][K]> extends number ? "duration"
        : NonNullable<WorkDetailsByMedium[M][K]> extends readonly string[] ? "platforms"
          : NonNullable<WorkDetailsByMedium[M][K]> extends readonly WorkCredit[] ? "credits" : never;
    /** A choice's values and their labels; the first label also names the work ("Anime"). */
    readonly options?: readonly { readonly value: NonNullable<WorkDetailsByMedium[M][K]>; readonly label: string }[];
  }
}[keyof WorkDetailsByMedium[M]] : never;

/** Medium policy only: transports, persistence and UI components are shared by callers. */
/** The root fields a medium may keep; only books have any today. */
export const WORK_ROOT_FIELDS = Object.freeze(["publisher", "series", "seriesNumber", "isbn13"] as const);
export type WorkRootField = typeof WORK_ROOT_FIELDS[number];

interface WorkAdapterDefinition<M extends WorkMedium> {
  readonly medium: M;
  readonly label: string;
  readonly plural: string;
  readonly creatorLabel: string;
  readonly locationKinds: readonly QuoteLocation["kind"][];
  readonly statuses: readonly WorkStatusOption[];
  readonly detailFields: readonly WorkDetailField<M>[];
  /** The roles credits may use, in the order a work page shows them. Empty for books. */
  readonly creditRoles: readonly string[];
  readonly childMedium?: M extends "show" ? "episode" : M extends "album" ? "recording" : never;
  /**
   * What the side panel's first tab shows for this medium, its name there,
   * and the files or pasted formats its text source accepts (none for views
   * built from the library itself, such as a show's episodes).
   */
  readonly source: {
    readonly view: WorkSourceView;
    readonly label: string;
    readonly formats: readonly SourceFormat[];
  };
  /** Credit roles whose people Statistics lists as voices you quote, beside the creators. */
  readonly voiceRoles: readonly string[];
  /** Fields this medium keeps on the work itself rather than in its details: a book's publisher, series and ISBN. */
  readonly rootFields: readonly WorkRootField[];
  /** How a quote's place is asked for: what a scene-style mark is called, who speaks, and whether there are characters to name. */
  readonly quoteLabels: {
    readonly scene?: { readonly name: "scene" | "episode"; readonly label: string };
    readonly speaker: string;
    readonly characters: boolean;
    /** What one of its quotes is called in forms: a book's "passage", every other medium's "quote". */
    readonly noun: string;
  };
  /** The work page's byline: the word before its creators, then rows naming credits by role ("Written by", "Starring"). */
  readonly byline: {
    readonly lead: string;
    readonly rows: readonly { readonly label: string; readonly roles: readonly string[]; readonly limit?: number }[];
  };
  /** Set on media with their own Statistics tab; works inside another (episodes, songs) count under their parent's. */
  readonly statistics?: WorkStatisticsPolicy;
  readonly capabilities: {
    readonly reader: boolean;
    readonly calibre: boolean;
    readonly dialogue: boolean;
    readonly lyrics: boolean;
  };
}

export type WorkAdapter<M extends WorkMedium = WorkMedium> = { [K in M]: WorkAdapterDefinition<K> }[M];

export interface WorkQuery {
  readonly medium?: WorkMedium;
  readonly includeArchived?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface WorkPage {
  readonly items: readonly Work[];
  readonly hasMore: boolean;
}

/** Local work operations; hosted adapters join this interface in the sync upgrade. */
export interface DailyMediaSetting {
  readonly media: readonly WorkMedium[];
  readonly revision: number;
}

export interface WorkRepository {
  getDailyMedia(): DailyMediaSetting;
  setDailyMedia(media: readonly WorkMedium[], expectedRevision: number): DailyMediaSetting;
  createWork(input: NewWork): Work;
  previewWorkMediumChange(id: WorkId, medium: WorkMedium): WorkMediumChangePreview;
  changeWorkMedium(input: ChangeWorkMedium): WorkMediumChange;
  updateWorkMetadata(input: UpdateWorkMetadata): Work;
  setWorkReadingStatus(input: import("./index").SetBookReadingStatus): WorkReadingStatusChange;
  pinQuote(input: PinQuote): Work;
  getWork(id: WorkId): Work | undefined;
  getWorkContents(id: WorkId): WorkContents | undefined;
  listWorks(query?: WorkQuery): WorkPage;
  /** Every work matching `query` at once, newest change first. */
  listAllWorks(query?: Pick<WorkQuery, "medium" | "includeArchived">): readonly Work[];
  /** Live works by id; missing ids are left out. */
  getWorks(ids: readonly WorkId[]): readonly Work[];
  /** Every live "contains" link between live works. */
  listContainsLinks(): readonly WorkLink[];
  /** Optional: every live link between live works at once, for reading the whole library. */
  listLiveWorkLinks?(): readonly WorkLink[];
  createWorkLink(input: NewWorkLink): WorkLink;
  /** Create a work inside another (an episode in its show) in one transaction: both or neither. */
  createContainedWork(input: NewContainedWork): ContainedWork;
  /** Add a show's listed episodes it does not have yet, all in one write. */
  addEpisodes(input: AddEpisodes): EpisodesAdded;
  /** Mark every episode of a show watched or not watched at once. */
  setContainedStatus(input: SetContainedStatus): ContainedStatusChange;
  /** Add an album's listed songs it does not have yet, all in one write. */
  addTracks(input: AddTracks): TracksAdded;
  listWorkLinks(id: WorkId, query?: WorkLinkQuery): WorkLinkPage;
  /** The works inside `id` (a show's episodes, an album's songs) with the links that place them, read at once. */
  listContainedWorks(id: WorkId): readonly ContainedWork[];
  deleteWorkLink(input: DeleteWorkLink): void;
  updateWorkLink(input: UpdateWorkLink): WorkLink;
  setNoteMembership(input: SetNoteMembership): NoteMembership;
  getNoteMembership(workId: WorkId, noteId: import("./index").NoteId): NoteMembership | undefined;
}

export type WorkLinkId = import("./index").EntityId<"work-link">;
/** Every way two works can be linked, in the order editors offer them. */
export const WORK_LINK_KINDS = Object.freeze(["contains", "adaptation", "same-story", "sequel", "series"] as const);
export type WorkLinkKind = typeof WORK_LINK_KINDS[number];
export interface NewWorkLink {
  readonly kind: WorkLinkKind;
  readonly fromWorkId: WorkId;
  readonly toWorkId: WorkId;
  readonly season?: number;
  readonly number?: number;
  readonly disc?: number;
  readonly position?: number;
}
export interface WorkLink extends NewWorkLink {
  readonly id: WorkLinkId;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface DeleteWorkLink {
  readonly id: WorkLinkId;
  readonly expectedRevision: number;
}

export type WorkContents = Omit<import("./index").BookContents, "book"> & { readonly work: Work };

export interface SetNoteMembership {
  readonly workId: WorkId;
  readonly noteId: import("./index").NoteId;
  readonly expectedRevision: number;
  readonly tagIds: readonly import("./index").TagId[];
  readonly threadIds: readonly import("./index").ThreadId[];
}
export interface NoteMembership extends Omit<SetNoteMembership, "expectedRevision"> {
  readonly revision: number;
}

/**
 * Version describes the location shape. Time positions are seconds from the
 * start. Every part of a time or scene mark is optional, since people often
 * remember who said something but not when, but a mark always has at least one.
 */
export type QuoteLocation =
  | { readonly version: 1; readonly kind: "time"; readonly at?: number; readonly speaker?: string }
  | { readonly version: 1; readonly kind: "page"; readonly page: number }
  | { readonly version: 1; readonly kind: "scene"; readonly scene?: string; readonly episode?: string; readonly chapter?: string; readonly character?: string };

export type UpdateWorkMetadata = NewWork & { readonly id: WorkId; readonly expectedRevision: number };
/** Mark every episode of a show watched, or every one not watched, in one write. */
export interface SetContainedStatus {
  readonly parentId: WorkId;
  readonly status: "finished" | "unread";
}

export interface ContainedStatusChange {
  /** Episodes whose status changed; those already marked are left as they were. */
  readonly changed: number;
  /** The show, after following its episodes as one click on each would have moved it. */
  readonly parent: Work;
}

export interface WorkReadingStatusChange {
  readonly changed: boolean;
  readonly work: Work;
  readonly event?: import("./index").ReadingStatusEvent;
  /**
   * The show that followed its episode in the same write: it became watching
   * when its first episode was watched, or watched with its last one.
   */
  readonly parent?: { readonly work: Work; readonly event: import("./index").ReadingStatusEvent };
}

export interface UpdateWorkLink extends NewWorkLink {
  readonly id: WorkLinkId;
  readonly expectedRevision: number;
}

export interface WorkLinkQuery {
  readonly limit?: number;
  readonly offset?: number;
}
export interface WorkLinkPage {
  readonly items: readonly WorkLink[];
  readonly hasMore: boolean;
}

/** A new work that belongs to another from the start: an episode in its show. */
export interface NewContainedWork {
  readonly parentId: WorkId;
  readonly work: NewWork;
  readonly season?: number;
  readonly number?: number;
  readonly disc?: number;
  readonly position?: number;
}
export interface ContainedWork {
  readonly work: Work;
  readonly link: WorkLink;
}

export interface WorkMediumChangePreview {
  readonly work: Work;
  readonly medium: WorkMedium;
  readonly clearedFields: readonly string[];
  readonly clearedQuoteLocations: readonly import("./index").HighlightId[];
  readonly removedLinkIds: readonly WorkLinkId[];
  readonly resetsStatus: boolean;
  readonly requiresReaderDetach: boolean;
  readonly detachedImportSourceIds: readonly string[];
  readonly confirmationToken: string;
}
export interface ChangeWorkMedium {
  readonly id: WorkId;
  readonly medium: WorkMedium;
  readonly expectedRevision: number;
  readonly confirmationToken: string;
}
export interface WorkMediumChange {
  readonly work: Work;
  /** Desktop must detach local reader/Calibre bindings when it exposes this operation. Source files are retained. */
  readonly requiresReaderDetach: boolean;
}

/**
 * One episode as a listing names it (TVmaze, or any later source): its place
 * in the show, title, first air date and running time. Specials have season
 * 0 and may have no number; the show numbers them in order when added.
 */
export interface EpisodeListing {
  readonly season: number;
  readonly number?: number;
  readonly title: string;
  /** `YYYY-MM-DD`, when it is known. */
  readonly airdate?: string;
  readonly durationSeconds?: number;
}

/** The most episodes one listing may add; longer runs are added again for the rest. */
export const MAX_EPISODES_PER_ADD = 1_000;

export interface AddEpisodes {
  readonly showId: WorkId;
  readonly episodes: readonly EpisodeListing[];
}

/** One song as a release lists it (MusicBrainz, or any later source): its disc, place and running time. */
export interface TrackListing {
  readonly disc: number;
  readonly position: number;
  readonly title: string;
  readonly durationSeconds?: number;
}

/** The most songs one listing may add. */
export const MAX_TRACKS_PER_ADD = 500;

export interface AddTracks {
  readonly albumId: WorkId;
  readonly tracks: readonly TrackListing[];
}

export interface TracksAdded {
  /** Songs new to the album. */
  readonly added: number;
  /** Listed songs the album already had, left as they were. */
  readonly kept: number;
}

export interface EpisodesAdded {
  /** Episodes new to the show. */
  readonly added: number;
  /** Listed episodes the show already had, left as they were. */
  readonly kept: number;
}
