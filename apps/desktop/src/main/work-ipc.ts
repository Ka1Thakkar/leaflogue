import { WORK_LINK_KINDS, WORK_MEDIA, type AddCatalogEpisodes, type AddCatalogTracks, type FindCatalogLyrics, type SaveCatalogSubtitles, type SetContainedStatus, type HighlightId, type PinQuote, type ChangeWorkMedium, type DeleteWorkLink, type NewContainedWork, type NewWork, type NewWorkLink, type UpdateWorkLink, type UpdateWorkMetadata, type WorkId, type WorkLinkId, type WorkLinkKind, type WorkMedium, type WorkQuery } from "@leaflogue/contracts";
import { normalizeWorkMetadata } from "@leaflogue/domain";
import { validMusicBrainzId } from "@leaflogue/catalog";
import { plainObject, uuid } from "./ipc-guards";

/**
 * Checks for work requests arriving from the renderer. The shared domain rules
 * that storage also applies do the real work, so a bad request is refused here
 * before it reaches the library, with the same messages the editor shows.
 */

/** The library's own page ceiling. */
const MAX_PAGE = 200;

const revision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
const medium = (value: unknown): value is WorkMedium => typeof value === "string" && (WORK_MEDIA as readonly string[]).includes(value);

/** Split an object into the fields named here and the rest, refusing anything not allowed. */
function only(value: unknown, allowed: readonly string[], message: string): Record<string, unknown> {
  if (!plainObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw new Error(message);
  return value;
}

export function validateNewWork(value: unknown): NewWork {
  return normalizeWorkMetadata(value);
}

export function validateUpdateWorkMetadata(value: unknown): UpdateWorkMetadata {
  if (!plainObject(value) || !uuid(value.id) || !revision(value.expectedRevision)) throw new Error("Work update is invalid");
  const { id, expectedRevision, ...metadata } = value;
  return { ...normalizeWorkMetadata(metadata), id: id as WorkId, expectedRevision };
}

/** A request for every work: only which medium, and whether archived ones count. */
export function validateListAllWorks(value: unknown): Pick<WorkQuery, "medium" | "includeArchived"> {
  if (value === undefined) return {};
  const query = only(value, ["medium", "includeArchived"], "Work query is invalid");
  if ((query.medium !== undefined && !medium(query.medium)) || (query.includeArchived !== undefined && typeof query.includeArchived !== "boolean")) throw new Error("Work query is invalid");
  return query as Pick<WorkQuery, "medium" | "includeArchived">;
}

/** Work ids to read at once: whole UUIDs, at most 1,000. */
export function validateWorkIds(value: unknown): WorkId[] {
  if (!Array.isArray(value) || value.length > 1_000 || !value.every(uuid)) throw new Error("Work request is invalid");
  return value as WorkId[];
}

export function validateWorkQuery(value: unknown): WorkQuery | undefined {
  if (value === undefined) return undefined;
  const query = only(value, ["medium", "includeArchived", "limit", "offset"], "Work query is invalid");
  if ((query.medium !== undefined && !medium(query.medium)) ||
      (query.includeArchived !== undefined && typeof query.includeArchived !== "boolean") ||
      (query.limit !== undefined && (!positive(query.limit) || query.limit > MAX_PAGE)) ||
      (query.offset !== undefined && !revision(query.offset))) {
    throw new Error("Work query is invalid");
  }
  return query as WorkQuery;
}

const LINK_FIELDS = ["kind", "fromWorkId", "toWorkId", "season", "number", "disc", "position"];

function linkFields(value: Record<string, unknown>): NewWorkLink {
  if (!(WORK_LINK_KINDS as readonly string[]).includes(value.kind as WorkLinkKind) || !uuid(value.fromWorkId) || !uuid(value.toWorkId) ||
      ["season", "number", "disc", "position"].some((key) => value[key] !== undefined && !positive(value[key]))) {
    throw new Error("Work link is invalid");
  }
  return {
    kind: value.kind as WorkLinkKind,
    fromWorkId: value.fromWorkId as WorkId,
    toWorkId: value.toWorkId as WorkId,
    ...Object.fromEntries(["season", "number", "disc", "position"].filter((key) => value[key] !== undefined).map((key) => [key, value[key]])),
  };
}

export function validateNewWorkLink(value: unknown): NewWorkLink {
  return linkFields(only(value, LINK_FIELDS, "Work link is invalid"));
}

const POSITIONS = ["season", "number", "disc", "position"] as const;

/** A new work inside another: the parent, the work in its medium's shape, and positive positions. */
export function validateNewContainedWork(value: unknown): NewContainedWork {
  const input = only(value, ["parentId", "work", ...POSITIONS], "Contained work is invalid");
  if (!uuid(input.parentId) || POSITIONS.some((key) => input[key] !== undefined && !positive(input[key]))) throw new Error("Contained work is invalid");
  return {
    parentId: input.parentId as WorkId,
    work: normalizeWorkMetadata(input.work),
    ...Object.fromEntries(POSITIONS.filter((key) => input[key] !== undefined).map((key) => [key, input[key]])),
  };
}

export function validateUpdateWorkLink(value: unknown): UpdateWorkLink {
  const input = only(value, ["id", "expectedRevision", ...LINK_FIELDS], "Work link is invalid");
  if (!uuid(input.id) || !revision(input.expectedRevision)) throw new Error("Work link is invalid");
  return { id: input.id as WorkLinkId, expectedRevision: input.expectedRevision, ...linkFields(input) };
}

export function validateDeleteWorkLink(value: unknown): DeleteWorkLink {
  const input = only(value, ["id", "expectedRevision"], "Work link is invalid");
  if (!uuid(input.id) || !revision(input.expectedRevision)) throw new Error("Work link is invalid");
  return { id: input.id as WorkLinkId, expectedRevision: input.expectedRevision };
}

export function validateWorkMediumPreview(id: unknown, target: unknown): { readonly id: WorkId; readonly medium: WorkMedium } {
  if (!uuid(id) || !medium(target)) throw new Error("Medium change is invalid");
  return { id: id as WorkId, medium: target };
}

export function validateChangeWorkMedium(value: unknown): ChangeWorkMedium {
  const input = only(value, ["id", "medium", "expectedRevision", "confirmationToken"], "Medium change is invalid");
  if (!uuid(input.id) || !medium(input.medium) || !revision(input.expectedRevision) ||
      typeof input.confirmationToken !== "string" || !input.confirmationToken || input.confirmationToken.length > 200) {
    throw new Error("Medium change is invalid");
  }
  return { id: input.id as WorkId, medium: input.medium, expectedRevision: input.expectedRevision, confirmationToken: input.confirmationToken };
}

export function validatePinQuote(value: unknown): PinQuote {
  const input = only(value, ["workId", "highlightId", "expectedRevision"], "Pin is invalid");
  if (!uuid(input.workId) || (input.highlightId !== null && !uuid(input.highlightId)) || !revision(input.expectedRevision)) {
    throw new Error("Pin is invalid");
  }
  return { workId: input.workId as WorkId, highlightId: input.highlightId as HighlightId | null, expectedRevision: input.expectedRevision };
}

export function validateDailyMedia(media: unknown, expectedRevision: unknown): { readonly media: readonly WorkMedium[]; readonly expectedRevision: number } {
  if (!Array.isArray(media) || !media.every(medium) || new Set(media).size !== media.length || !revision(expectedRevision)) {
    throw new Error("Daily media is invalid");
  }
  return { media, expectedRevision };
}

/** A request to add a show's TVmaze episodes: the show and a TVmaze ID, nothing else. */
export function validateAddCatalogEpisodes(value: unknown): AddCatalogEpisodes {
  const input = only(value, ["showId", "tvmazeId"], "Episode request is invalid");
  if (!uuid(input.showId) || !positive(input.tvmazeId) || input.tvmazeId >= 10_000_000) throw new Error("Episode request is invalid");
  return { showId: input.showId as WorkId, tvmazeId: input.tvmazeId };
}

/** A TVmaze show search: a title, and a release year when the show has one. */
export function validateShowSearch(query: unknown, year: unknown): { readonly query: string; readonly year?: number } {
  if (typeof query !== "string" || (year !== undefined && (!positive(year) || year > 9999))) throw new Error("Enter a title to look up.");
  return { query, ...(year !== undefined ? { year } : {}) };
}

/** A request to add an album's songs from MusicBrainz: the album and a release ID, nothing else. */
export function validateAddCatalogTracks(value: unknown): AddCatalogTracks {
  const input = only(value, ["albumId", "releaseId"], "Track request is invalid");
  if (!uuid(input.albumId) || !validMusicBrainzId(input.releaseId)) throw new Error("Track request is invalid");
  return { albumId: input.albumId as WorkId, releaseId: input.releaseId };
}

/** A MusicBrainz album search: a title, and an artist when the album names one. */
export function validateAlbumSearch(title: unknown, artist: unknown): { readonly title: string; readonly artist?: string } {
  if (typeof title !== "string" || (artist !== undefined && typeof artist !== "string")) throw new Error("Enter the album's title to look it up.");
  return { title, ...(artist ? { artist } : {}) };
}

/** A request to find a song's lyrics: the song and the lyrics' revision it would replace. */
export function validateFindCatalogLyrics(value: unknown): FindCatalogLyrics {
  const input = only(value, ["workId", "expectedRevision", "keep"], "Lyrics request is invalid");
  if (!uuid(input.workId) || (input.expectedRevision !== null && !positive(input.expectedRevision)) || typeof input.keep !== "boolean") throw new Error("Lyrics request is invalid");
  return { workId: input.workId as WorkId, expectedRevision: input.expectedRevision, keep: input.keep };
}

/** A request to keep chosen subtitles: the work, OpenSubtitles' file ID and the transcript revision it replaces. */
export function validateSaveCatalogSubtitles(value: unknown): SaveCatalogSubtitles {
  const input = only(value, ["workId", "fileId", "expectedRevision", "keep"], "Subtitle request is invalid");
  if (!uuid(input.workId) || !positive(input.fileId) || (input.expectedRevision !== null && !positive(input.expectedRevision)) || typeof input.keep !== "boolean") throw new Error("Subtitle request is invalid");
  return { workId: input.workId as WorkId, fileId: input.fileId, expectedRevision: input.expectedRevision, keep: input.keep };
}

/** Mark every episode of a show: the show and one of the two statuses an episode has. */
export function validateSetContainedStatus(value: unknown): SetContainedStatus {
  const input = only(value, ["parentId", "status"], "Episode request is invalid");
  if (!uuid(input.parentId) || (input.status !== "finished" && input.status !== "unread")) throw new Error("Episode request is invalid");
  return { parentId: input.parentId as WorkId, status: input.status };
}
