import {
  LIBRARY_SETTING_IDS, WORK_ROOT_FIELDS, WORK_LINK_KINDS, isUuid, requireRevision,
  type ReadingStatus, type ReadingStatusEvent, type SyncedChange, type SyncedChangeOutcome, type WorkLinkKind, type WorkMedium,
} from "@leaflogue/contracts";
import {
  containsLinkSurvives, getWorkAdapter, includesSyncedWorkFields, normalizeDailyMedia, normalizeWorkDetails, normalizeWorkLinkBetween,
  normalizeWorkMetadata, quoteLocationClearance, retainedWorkDetails, showStatusAfterEpisode, workLinkSlotHolders,
} from "@leaflogue/domain";
import type { DataModelFromSchemaDefinition, DocumentByName, GenericMutationCtx, GenericQueryCtx, MutationBuilder, QueryBuilder } from "convex/server";
import { mutationGeneric, queryGeneric } from "convex/server";
import { v } from "convex/values";
import { internalMutationRef, requireLibraryAccess } from "./accessControl";
import { workDetailsValidator, workMediumValidator as medium } from "./libraryContracts";
import schema from "./schema";
import { resolveSyncedState } from "./syncRuntime";
import { claimWebWrites, WEB_DEVICE_ID } from "./webWrites";
import { mediumOf } from "./workMetadata";

/*
 * Adding, editing, linking and pinning works of every medium from the web.
 * Each edit is made the way a desktop's is: the web reads the entity's synced
 * state, changes it with the rules every desktop uses (packages/domain), and
 * applies the result as a synced change from the web device, claimed above
 * the claim it replaces. Replay then keeps every projection (counts, daily
 * candidates, link slots, quotes fitting a new medium) exactly as it would
 * for a desktop's change, and desktops pull it like any other.
 */

type DataModel = DataModelFromSchemaDefinition<typeof schema>;
type MutationContext = GenericMutationCtx<DataModel>;
type ReadContext = Pick<GenericQueryCtx<DataModel>, "db">;
type BookRow = DocumentByName<DataModel, "books">;
type LinkRow = DocumentByName<DataModel, "workLinks">;
type BookUpsert = Extract<SyncedChange, { entityType: "book"; operation: "upsert" }>;
type Unclaimed<T> = T extends unknown ? Omit<T, "deviceId" | "deviceRevision"> : never;

const mutation = mutationGeneric as MutationBuilder<DataModel, "public">;
const query = queryGeneric as QueryBuilder<DataModel, "public">;
const applySyncedChange = internalMutationRef<{ libraryId: string; change: Record<string, unknown> }, SyncedChangeOutcome>("library:applySyncedChange");

/**
 * Convex reads at most 4,096 index ranges in one transaction, and each work
 * read or replayed takes several. Links, quotes and episodes one web edit
 * reads are bounded to fit; larger works are changed on the desktop.
 */
const MAX_TOUCHED = 1_000;
/** Episodes one call marks; each replays as its own synced change (about 30 reads). The client calls again for the rest. */
const EPISODE_BATCH = 25;
/** Links a medium change may retire, each with its own replayed tombstone. */
const MAX_RETIRED_LINKS = 100;

const status = v.union(v.literal("unread"), v.literal("reading"), v.literal("finished"), v.literal("paused"));
// Each medium's own rules check what a work carries; the shape here is only what the editor sends.
const newWork = v.object({
  medium,
  title: v.string(),
  authors: v.optional(v.array(v.string())),
  description: v.optional(v.string()),
  language: v.optional(v.string()),
  coverUrl: v.optional(v.string()),
  publisher: v.optional(v.string()),
  series: v.optional(v.string()),
  seriesNumber: v.optional(v.string()),
  isbn13: v.optional(v.string()),
  releaseYear: v.optional(v.number()),
  details: v.optional(workDetailsValidator),
});
const newLink = v.object({
  kind: v.union(...WORK_LINK_KINDS.map((value) => v.literal(value))),
  fromWorkId: v.string(),
  toWorkId: v.string(),
  season: v.optional(v.number()),
  number: v.optional(v.number()),
  disc: v.optional(v.number()),
  position: v.optional(v.number()),
});
const placement = { season: v.optional(v.number()), number: v.optional(v.number()), disc: v.optional(v.number()), position: v.optional(v.number()) };
const statusEvent = v.object({
  id: v.string(), bookId: v.string(), status, source: v.literal("reader"), changedAt: v.number(),
  completedOn: v.optional(v.string()), bookRevision: v.number(),
});
const statusChange = v.object({
  changed: v.boolean(),
  event: v.optional(statusEvent),
  parent: v.optional(v.object({ workId: v.string(), event: statusEvent })),
  /** A show marked watched whose episodes are not all marked yet: mark the rest with `setContainedStatus`. */
  episodesRemaining: v.optional(v.boolean()),
});

export const createWork = mutation({
  args: { libraryId: v.string(), id: v.string(), work: newWork },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    await addWork(ctx, args.libraryId, args.id, args.work);
    return null;
  },
});

export const updateWorkMetadata = mutation({
  args: { libraryId: v.string(), id: v.string(), expectedRevision: v.number(), work: newWork },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    const metadata = normalizeWorkMetadata(args.work);
    const { row, change } = await editableWork(ctx, args.libraryId, args.id, args.expectedRevision);
    if (mediumOf(row) !== metadata.medium) throw new Error("Change the medium from its own menu");
    await requireUniqueIsbn(ctx, args.libraryId, metadata.isbn13, args.id);
    await push(ctx, args.libraryId, withWork(change, {
      book: {
        ...withoutRootMetadata(change.book),
        title: metadata.title,
        authors: [...metadata.authors],
        ...defined({ description: metadata.description, language: metadata.language, coverUrl: metadata.coverUrl }),
        ...defined(metadata.medium === "book" ? {
          publisher: metadata.publisher, series: metadata.series, seriesNumber: metadata.seriesNumber, isbn13: metadata.isbn13,
        } : {}),
        updatedAt: Date.now(),
      },
      medium: metadata.medium,
      releaseYear: metadata.releaseYear,
      details: metadata.details as Record<string, unknown>,
    }));
    return null;
  },
});

export const setWorkStatus = mutation({
  args: { libraryId: v.string(), id: v.string(), status, expectedRevision: v.number() },
  returns: statusChange,
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    const { row } = await editableWork(ctx, args.libraryId, args.id, args.expectedRevision);
    const workMedium = mediumOf(row);
    if (!getWorkAdapter(workMedium).statuses.some(({ value }) => value === args.status)) throw new Error("Work status is unsupported for this medium");
    if (row.status === args.status) return { changed: false };
    const now = Date.now();
    const event = await recordStatus(ctx, args.libraryId, args.id, args.status, now);
    let parent: { workId: string; event: ReaderStatusEvent } | undefined;
    if (workMedium === "episode") {
      const show = await showOf(ctx, args.libraryId, args.id);
      parent = show && await followEpisodes(ctx, args.libraryId, show, args.status, now);
    }
    // A show marked watched has had every episode watched; marking it anything else leaves them as they are.
    const episodesRemaining = workMedium === "show" && args.status === "finished" &&
      (await markEpisodes(ctx, args.libraryId, args.id, "finished", now)).more;
    return { changed: true, event, ...(parent ? { parent } : {}), ...(episodesRemaining ? { episodesRemaining } : {}) };
  },
});

/**
 * Mark a show's episodes watched or not watched, a batch at a time: call
 * again while `more` is true, saying whether earlier calls marked any. The
 * show moves once, after the last batch, as the last click would have.
 */
export const setContainedStatus = mutation({
  args: { libraryId: v.string(), parentId: v.string(), status: v.union(v.literal("finished"), v.literal("unread")), markedBefore: v.optional(v.boolean()) },
  returns: v.object({ changed: v.number(), more: v.boolean() }),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    const show = await findWork(ctx, args.libraryId, args.parentId);
    if (!show || mediumOf(show) !== "show" || show.archived || show.deletedAt !== undefined) throw new Error("Show changed elsewhere or no longer exists");
    const now = Date.now();
    const { marked, more } = await markEpisodes(ctx, args.libraryId, args.parentId, args.status, now);
    if (!more && (marked > 0 || args.markedBefore === true)) {
      const fresh = await findWork(ctx, args.libraryId, args.parentId);
      if (fresh) await followEpisodes(ctx, args.libraryId, fresh, args.status, now);
    }
    return { changed: marked, more };
  },
});

export const pinQuote = mutation({
  args: { libraryId: v.string(), workId: v.string(), highlightId: v.union(v.string(), v.null()), expectedRevision: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    const { change } = await editableWork(ctx, args.libraryId, args.workId, args.expectedRevision);
    if (args.highlightId !== null) {
      const quote = await ctx.db.query("highlights").withIndex("by_library_and_id", (q) => q.eq("libraryId", args.libraryId).eq("id", args.highlightId!)).unique();
      if (!quote || quote.bookId !== args.workId || quote.deletedAt !== undefined) throw new Error("That quote is not in this work");
    }
    await push(ctx, args.libraryId, withWork(change, { pinnedHighlightId: args.highlightId ?? undefined, book: { ...change.book, updatedAt: Date.now() } }));
    return null;
  },
});

export const previewMediumChange = query({
  args: { libraryId: v.string(), id: v.string(), medium },
  returns: v.object({
    clearedFields: v.array(v.string()),
    clearedQuoteLocations: v.array(v.string()),
    removedLinkIds: v.array(v.string()),
    resetsStatus: v.boolean(),
    confirmationToken: v.string(),
  }),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "read");
    const { preview } = await planMediumChange(ctx, args.libraryId, args.id, args.medium);
    return preview;
  },
});

export const changeMedium = mutation({
  args: { libraryId: v.string(), id: v.string(), medium, expectedRevision: v.number(), confirmationToken: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    requireRevision(args.expectedRevision, "Work");
    const plan = await planMediumChange(ctx, args.libraryId, args.id, args.medium);
    if (plan.row.revision !== args.expectedRevision || plan.preview.confirmationToken !== args.confirmationToken) {
      throw new Error("Work or its relationships changed; review the medium change again");
    }
    if (mediumOf(plan.row) === args.medium) return null;
    const { change } = await editableWork(ctx, args.libraryId, args.id, args.expectedRevision);
    const now = Date.now();
    // As on the desktop: a work gaining a status (a song becoming a book) starts its history too.
    const recordsStatus = getWorkAdapter(args.medium).statuses.length > 0 &&
      (plan.preview.resetsStatus || getWorkAdapter(mediumOf(plan.row)).statuses.length === 0);
    const book: BookUpsert["book"] & { completedOn?: string } = {
      ...(args.medium === "book" ? change.book : withoutRootMetadata(change.book)), status: plan.status, updatedAt: now,
    };
    if (plan.status !== "finished") delete book.completedOn;
    const statusEvents = recordsStatus
      ? [...(change.statusEvents ?? []), newStatusEvent(args.id, plan.status, now, Number(plan.row.revision) + 1)]
      : change.statusEvents;
    // Replay makes the work's quotes and links fit the new medium, as every desktop does on receipt.
    await push(ctx, args.libraryId, withWork({ ...change, ...(statusEvents ? { statusEvents } : {}) }, {
      book, medium: args.medium, details: plan.details,
    }));
    return null;
  },
});

export const createLink = mutation({
  args: { libraryId: v.string(), id: v.string(), link: newLink },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    await addLink(ctx, args.libraryId, args.id, args.link);
    return null;
  },
});

export const createContained = mutation({
  args: { libraryId: v.string(), parentId: v.string(), id: v.string(), linkId: v.string(), work: newWork, ...placement },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    // One transaction: if the link is refused (a film holds no episodes), the new work goes too.
    await addWork(ctx, args.libraryId, args.id, args.work);
    await addLink(ctx, args.libraryId, args.linkId, {
      kind: "contains", fromWorkId: args.parentId, toWorkId: args.id,
      ...defined({ season: args.season, number: args.number, disc: args.disc, position: args.position }),
    });
    return null;
  },
});

export const updateLink = mutation({
  args: { libraryId: v.string(), id: v.string(), expectedRevision: v.number(), link: newLink },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    const current = await editableLink(ctx, args.libraryId, args.id, args.expectedRevision);
    const link = await validLink(ctx, args.libraryId, args.link, args.id);
    await push(ctx, args.libraryId, { entityType: "work-link", operation: "upsert", link: {
      ...link, id: args.id, createdAt: current.createdAt, updatedAt: Date.now(), revision: Number(current.revision),
    } as never });
    return null;
  },
});

export const deleteLink = mutation({
  args: { libraryId: v.string(), id: v.string(), expectedRevision: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    await editableLink(ctx, args.libraryId, args.id, args.expectedRevision);
    await push(ctx, args.libraryId, { entityType: "work-link", operation: "tombstone", entityId: args.id as never });
    return null;
  },
});

export const setDailyMedia = mutation({
  args: { libraryId: v.string(), media: v.array(medium), expectedRevision: v.number() },
  returns: v.object({ media: v.array(medium), revision: v.number() }),
  handler: async (ctx, args) => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    const media = normalizeDailyMedia(args.media);
    const id = LIBRARY_SETTING_IDS["daily.media"];
    const current = await ctx.db.query("librarySettings").withIndex("by_library_and_id", (q) => q.eq("libraryId", args.libraryId).eq("id", id)).unique();
    const revision = current ? Number(current.revision) : 0;
    if (revision !== args.expectedRevision) throw new Error("Daily media selection changed elsewhere");
    const value = current ? normalizeDailyMedia(current.value) : [];
    if (current && value.length === media.length && media.every((each, index) => each === value[index])) return { media, revision };
    const now = Date.now();
    await push(ctx, args.libraryId, { entityType: "setting", operation: "upsert", setting: {
      id, key: "daily.media", value: media, createdAt: current?.createdAt ?? now, updatedAt: now, revision: revision + 1,
    } });
    const saved = await ctx.db.query("librarySettings").withIndex("by_library_and_id", (q) => q.eq("libraryId", args.libraryId).eq("id", id)).unique();
    return { media, revision: Number(saved!.revision) };
  },
});

/**
 * Apply one change as the web device's, claimed above whatever claim it
 * replaces so it wins on every replica, as the reader's latest edit should.
 */
async function push(ctx: MutationContext, libraryId: string, change: Unclaimed<SyncedChange>): Promise<void> {
  const entityId = change.operation === "tombstone" ? change.entityId : entityIdOf(change);
  const writer = await ctx.db.query("syncedWriters").withIndex("by_library_entity", (q) => q
    .eq("libraryId", libraryId).eq("entityType", change.entityType).eq("entityId", entityId)).unique();
  const deviceRevision = Math.max(writer ? Number(writer.deviceRevision) : 0, writer ? Number(writer.entityRevision) : 0) + 1;
  const outcome = await ctx.runMutation(applySyncedChange, {
    libraryId, change: { ...change, deviceId: WEB_DEVICE_ID, deviceRevision } as unknown as Record<string, unknown>,
  });
  if (outcome !== "applied") throw new Error("This changed elsewhere; try again");
}

function entityIdOf(change: Unclaimed<SyncedChange>): string {
  if (change.operation === "tombstone") return change.entityId;
  if (change.entityType === "book") return change.book.id;
  if (change.entityType === "work-link") return change.link.id;
  if (change.entityType === "setting") return change.setting.id;
  throw new Error("Works change only works, links and settings");
}

async function addWork(ctx: MutationContext, libraryId: string, id: string, input: unknown): Promise<void> {
  requireNewId(id);
  const metadata = normalizeWorkMetadata(input);
  if (await findWork(ctx, libraryId, id) || await tombstoneOf(ctx, libraryId, "book", id)) throw new Error("Entity ID already exists");
  await requireUniqueIsbn(ctx, libraryId, metadata.isbn13, id);
  const now = Date.now();
  const book = {
    id, title: metadata.title, authors: [...metadata.authors],
    ...defined({
      description: metadata.description, language: metadata.language, coverUrl: metadata.coverUrl,
      ...(metadata.medium === "book" ? { publisher: metadata.publisher, series: metadata.series, seriesNumber: metadata.seriesNumber, isbn13: metadata.isbn13 } : {}),
    }),
    status: "unread" as const, archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0,
  };
  await push(ctx, libraryId, withWork({ entityType: "book", operation: "upsert", book: book as unknown as BookUpsert["book"], collectionIds: [], tagIds: [], statusEvents: [] }, {
    medium: metadata.medium, releaseYear: metadata.releaseYear, details: metadata.details as Record<string, unknown>,
  }));
}

async function addLink(ctx: MutationContext, libraryId: string, id: string, input: LinkInput): Promise<void> {
  requireNewId(id);
  if (await findLink(ctx, libraryId, id) || await tombstoneOf(ctx, libraryId, "work-link", id)) throw new Error("Entity ID already exists");
  const link = await validLink(ctx, libraryId, input);
  const now = Date.now();
  await push(ctx, libraryId, { entityType: "work-link", operation: "upsert", link: { ...link, id, createdAt: now, updatedAt: now, revision: 1 } as never });
}

type LinkInput = { kind: WorkLinkKind; fromWorkId: string; toWorkId: string; season?: number; number?: number; disc?: number; position?: number };

/** A link both works allow, holding no slot another link already has. */
async function validLink(ctx: MutationContext, libraryId: string, input: LinkInput, excludingId = "") {
  const [from, to] = await Promise.all([findWork(ctx, libraryId, input.fromWorkId), findWork(ctx, libraryId, input.toWorkId)]);
  if (!from || from.deletedAt !== undefined || !to || to.deletedAt !== undefined) throw new Error("Work no longer exists");
  // As on the desktop, an archived work takes no new or moved links until it is restored.
  if (from.archived || to.archived) throw new Error("Restore the archived work before linking it");
  const link = normalizeWorkLinkBetween(input as never, mediumOf(from), mediumOf(to));
  const candidates = await ctx.db.query("workLinks").withIndex("by_library_to_and_deleted", (q) =>
    q.eq("libraryId", libraryId).eq("toWorkId", link.toWorkId).eq("deletedAt", undefined)).take(MAX_TOUCHED + 1);
  if (candidates.length > MAX_TOUCHED) throw new Error("This work has too many links to change at once");
  const holders = workLinkSlotHolders(link, mediumOf(to), candidates, excludingId);
  if (holders.some(({ slot }) => slot === "pair")) throw new Error("Works are already linked");
  if (holders.length > 0) throw new Error("An episode belongs to one show");
  return link;
}

/** A live, unarchived work at the revision the reader saw, with its current synced state. */
async function editableWork(ctx: MutationContext, libraryId: string, id: string, expectedRevision: number): Promise<{ row: BookRow; change: Unclaimed<BookUpsert> }> {
  requireRevision(expectedRevision, "Work");
  const row = await findWork(ctx, libraryId, id);
  if (!row || row.archived || row.deletedAt !== undefined || Number(row.revision) !== expectedRevision) {
    throw new Error("Work changed elsewhere or no longer exists");
  }
  return { row, change: await bookState(ctx, libraryId, id) };
}

async function bookState(ctx: MutationContext, libraryId: string, id: string): Promise<Unclaimed<BookUpsert>> {
  // A work from before web edits were claimed is claimed now, at its stored revision.
  if (!(await ctx.db.query("syncedWriters").withIndex("by_library_entity", (q) => q
    .eq("libraryId", libraryId).eq("entityType", "book").eq("entityId", id)).unique())) {
    await claimWebWrites(ctx, libraryId, [{ entityType: "book", entityId: id }], Date.now());
  }
  const state = await resolveSyncedState(ctx, libraryId, "book", id);
  if (!state || state.entityType !== "book" || state.operation !== "upsert") throw new Error("Work is still syncing; try again shortly");
  const change: Partial<typeof state> = { ...state };
  delete change.deviceId;
  delete change.deviceRevision;
  return change as unknown as Unclaimed<BookUpsert>;
}

async function editableLink(ctx: MutationContext, libraryId: string, id: string, expectedRevision: number): Promise<LinkRow> {
  requireRevision(expectedRevision, "Work link");
  const current = await findLink(ctx, libraryId, id);
  if (!current || current.deletedAt !== undefined || Number(current.revision) !== expectedRevision) {
    throw new Error("Work link changed elsewhere or no longer exists");
  }
  return current;
}

/**
 * A book change carrying the work fields: the medium, year, details and pin.
 * Fields left out keep what the change had; a book with none sends none.
 */
function withWork(change: Unclaimed<BookUpsert>, fields: {
  book?: BookUpsert["book"]; medium?: WorkMedium; releaseYear?: number; details?: Record<string, unknown>; pinnedHighlightId?: string;
}): Unclaimed<BookUpsert> {
  const current = change.work;
  const workMedium = fields.medium ?? current?.medium ?? "book";
  const releaseYear = "releaseYear" in fields ? fields.releaseYear : current?.releaseYear;
  const details = fields.details ?? (current?.details as Record<string, unknown> | undefined) ?? {};
  const pinnedHighlightId = "pinnedHighlightId" in fields ? fields.pinnedHighlightId : current?.pinnedHighlightId;
  const rest = { ...change };
  delete rest.work;
  return {
    ...rest,
    book: fields.book ?? change.book,
    ...(includesSyncedWorkFields(workMedium, releaseYear, details, pinnedHighlightId) ? {
      work: { medium: workMedium, details, ...defined({ releaseYear, pinnedHighlightId }) } as BookUpsert["work"],
    } : {}),
  };
}

/** Only books keep a publisher, series or ISBN. */
function withoutRootMetadata(book: BookUpsert["book"]): BookUpsert["book"] {
  const kept = { ...book } as Record<string, unknown>;
  for (const field of WORK_ROOT_FIELDS) delete kept[field];
  return kept as unknown as BookUpsert["book"];
}

/**
 * Set one work's status and add the dated history entry for it, as the
 * reader's own change. Returns the entry.
 */
async function recordStatus(ctx: MutationContext, libraryId: string, id: string, next: ReadingStatus, now: number): Promise<ReaderStatusEvent> {
  const row = await findWork(ctx, libraryId, id);
  if (!row || row.archived || row.deletedAt !== undefined) throw new Error("Work changed elsewhere or no longer exists");
  const change = await bookState(ctx, libraryId, id);
  const history = change.statusEvents ?? [];
  const event = newStatusEvent(id, next, now, Number(row.revision) + 1);
  const book = { ...change.book, status: next, updatedAt: now } as BookUpsert["book"] & { completedOn?: string };
  if (event.completedOn) book.completedOn = event.completedOn;
  else delete book.completedOn;
  await push(ctx, libraryId, { ...change, book, statusEvents: [...history, event] });
  return event;
}

/** Every status the reader sets on the web is their own; merges and imports happen elsewhere. */
type ReaderStatusEvent = ReadingStatusEvent & { readonly source: "reader" };

function newStatusEvent(bookId: string, next: ReadingStatus, now: number, bookRevision: number): ReaderStatusEvent {
  const completedOn = next === "finished" ? new Date(now).toISOString().slice(0, 10) : undefined;
  return { id: crypto.randomUUID(), bookId, status: next, source: "reader", changedAt: now, ...defined({ completedOn }), bookRevision } as ReaderStatusEvent;
}

/** The live, unarchived show an episode belongs to, if any. */
async function showOf(ctx: ReadContext, libraryId: string, episodeId: string): Promise<BookRow | undefined> {
  const into = await ctx.db.query("workLinks").withIndex("by_library_to_and_deleted", (q) =>
    q.eq("libraryId", libraryId).eq("toWorkId", episodeId).eq("deletedAt", undefined)).take(10);
  for (const link of into) {
    if (link.kind !== "contains") continue;
    const show = await findWork(ctx, libraryId, link.fromWorkId);
    if (show && mediumOf(show) === "show" && !show.archived && show.deletedAt === undefined) return show;
  }
  return undefined;
}

/** Move a show after its episodes were marked `next`, by `showStatusAfterEpisode`. */
async function followEpisodes(ctx: MutationContext, libraryId: string, show: BookRow, next: ReadingStatus, now: number) {
  const episodes = (await liveEpisodes(ctx, libraryId, show.id)).map(({ status: each }) => each);
  const after = showStatusAfterEpisode(show.status, next, episodes);
  return after ? { workId: show.id, event: await recordStatus(ctx, libraryId, show.id, after, now) } : undefined;
}

/**
 * Give up to `EPISODE_BATCH` live episodes of a show `next`, each with its
 * own history entry, leaving those already there. `more` says others remain.
 */
async function markEpisodes(ctx: MutationContext, libraryId: string, showId: string, next: ReadingStatus, now: number): Promise<{ marked: number; more: boolean }> {
  const due = (await liveEpisodes(ctx, libraryId, showId)).filter((episode) => mediumOf(episode) === "episode" && episode.status !== next);
  const batch = due.slice(0, EPISODE_BATCH);
  for (const episode of batch) await recordStatus(ctx, libraryId, episode.id, next, now);
  return { marked: batch.length, more: due.length > batch.length };
}

/** The show's live, unarchived episodes, in the order their links were made. */
async function liveEpisodes(ctx: ReadContext, libraryId: string, showId: string): Promise<BookRow[]> {
  const links = await ctx.db.query("workLinks").withIndex("by_library_from_and_deleted", (q) =>
    q.eq("libraryId", libraryId).eq("fromWorkId", showId).eq("deletedAt", undefined)).take(MAX_TOUCHED + 1);
  if (links.length > MAX_TOUCHED) throw new Error("This show has too many episodes to change at once");
  const episodes: BookRow[] = [];
  for (const link of links) {
    if (link.kind !== "contains") continue;
    const episode = await findWork(ctx, libraryId, link.toWorkId);
    if (episode && !episode.archived && episode.deletedAt === undefined) episodes.push(episode);
  }
  return episodes;
}

/** What a medium change would drop, with the token that confirms exactly that. */
async function planMediumChange(ctx: ReadContext, libraryId: string, id: string, to: WorkMedium) {
  const target = getWorkAdapter(to);
  const row = await findWork(ctx, libraryId, id);
  if (!row || row.archived || row.deletedAt !== undefined) throw new Error("Restore the work before changing its medium");
  const from = mediumOf(row);
  const nextStatus: ReadingStatus = target.statuses.some(({ value }) => value === row.status) ? row.status : "unread";
  const clearedFields: string[] = WORK_ROOT_FIELDS.filter((field) => !target.rootFields.includes(field) && row[field] !== undefined);
  const { details, cleared } = retainedWorkDetails((row.details ?? {}) as Record<string, unknown>, to);
  clearedFields.push(...cleared);

  const [outgoing, incoming] = await Promise.all([
    ctx.db.query("workLinks").withIndex("by_library_from_and_deleted", (q) => q.eq("libraryId", libraryId).eq("fromWorkId", id).eq("deletedAt", undefined)).take(MAX_TOUCHED + 1),
    ctx.db.query("workLinks").withIndex("by_library_to_and_deleted", (q) => q.eq("libraryId", libraryId).eq("toWorkId", id).eq("deletedAt", undefined)).take(MAX_TOUCHED + 1),
  ]);
  if (outgoing.length + incoming.length > MAX_TOUCHED) throw new Error("Too many relationships to review in one medium change");
  const removedLinks: LinkRow[] = [];
  for (const link of [...outgoing, ...incoming].sort((left, right) => compare(left.id, right.id))) {
    if (link.kind !== "contains") continue;
    const other = await findWork(ctx, libraryId, link.fromWorkId === id ? link.toWorkId : link.fromWorkId);
    const otherMedium = other ? mediumOf(other) : from;
    const survives = containsLinkSurvives({
      fromWorkId: link.fromWorkId, fromMedium: link.fromWorkId === id ? from : otherMedium, toMedium: link.toWorkId === id ? from : otherMedium,
    }, id, to);
    if (!survives) removedLinks.push(link);
    if (removedLinks.length > MAX_RETIRED_LINKS) throw new Error("This change would unlink too many works at once; change the medium in the desktop app");
  }

  const quotes = await ctx.db.query("highlights").withIndex("by_library_and_book", (q) => q.eq("libraryId", libraryId).eq("bookId", id)).take(MAX_TOUCHED + 1);
  if (quotes.length > MAX_TOUCHED) throw new Error("Too many quotes to review in one medium change");
  const locations = quotes
    .filter((quote) => quote.deletedAt === undefined && !quote.archived && (quote.location !== undefined || quote.sourceLocation !== undefined))
    .map((quote) => ({ id: quote.id, revision: Number(quote.revision), ...quoteLocationClearance(from, to, quote.location, quote.sourceLocation !== undefined) }))
    .filter(({ clearTyped, clearLegacy }) => clearTyped || clearLegacy)
    .sort((left, right) => compare(left.id, right.id));

  const preview = {
    clearedFields,
    clearedQuoteLocations: locations.map((location) => location.id),
    removedLinkIds: removedLinks.map((link) => link.id),
    resetsStatus: nextStatus !== row.status,
    confirmationToken: fingerprint([id, Number(row.revision), to, clearedFields,
      removedLinks.map((link) => [link.id, Number(link.revision)]), locations]),
  };
  return { row, preview, status: nextStatus, details: normalizeWorkDetails(to, details) as Record<string, unknown> };
}

async function findWork(ctx: ReadContext, libraryId: string, id: string): Promise<BookRow | null> {
  return ctx.db.query("books").withIndex("by_library_and_id", (q) => q.eq("libraryId", libraryId).eq("id", id)).unique();
}

async function findLink(ctx: ReadContext, libraryId: string, id: string): Promise<LinkRow | null> {
  return ctx.db.query("workLinks").withIndex("by_library_and_id", (q) => q.eq("libraryId", libraryId).eq("id", id)).unique();
}

async function tombstoneOf(ctx: ReadContext, libraryId: string, entityType: "book" | "work-link", id: string) {
  return ctx.db.query("syncTombstones").withIndex("by_library_entity", (q) => q.eq("libraryId", libraryId).eq("entityType", entityType).eq("entityId", id)).unique();
}

async function requireUniqueIsbn(ctx: ReadContext, libraryId: string, isbn13: string | undefined, excludingId: string): Promise<void> {
  if (!isbn13) return;
  const holders = await ctx.db.query("books").withIndex("by_library_and_isbn13", (q) => q.eq("libraryId", libraryId).eq("isbn13", isbn13)).take(3);
  if (holders.some((holder) => holder.id !== excludingId && holder.deletedAt === undefined)) throw new Error("Another book already has that ISBN-13");
}

function requireNewId(id: string): void {
  if (!isUuid(id) || id !== id.toLowerCase()) throw new Error("Entity ID is invalid");
}

/** Convex inserts take no undefined fields, nor do synced changes. */
function defined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as Partial<T>;
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** A short, stable digest of what a review showed: any change to it changes the token. Not a secret. */
function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index++) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}
