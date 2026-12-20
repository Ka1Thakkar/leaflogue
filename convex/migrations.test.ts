// @vitest-environment edge-runtime

import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { MAX_NOTE_BYTES, MAX_NOTES_PER_HIGHLIGHT } from "@leaflogue/contracts";
import schema from "./schema";
import { convexModules } from "./test.setup";

const LIBRARY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOOK = "11111111-1111-4111-8111-111111111111";
const HIGHLIGHT = "33333333-3333-4333-8333-333333333333";
const OTHER_HIGHLIGHT = "44444444-4444-4444-8444-444444444444";
const migrate = makeFunctionReference<"mutation", { libraryId: string; confirmDetach?: boolean }, {
  updated: number; detached: number; isDone: boolean; requiresReview: boolean;
  reviewNoteId?: string; reviewReason?: "oversized" | "too-many";
}>("migrations:boundLegacyAttachedNotes");
const repairDaily = makeFunctionReference<"mutation", { libraryId: string }, {
  updated: number; isDone: boolean; bookId?: string;
}>("migrations:repairDailyProjection");
const repairHighlights = makeFunctionReference<"mutation", { libraryId: string }, {
  updated: number; isDone: boolean; highlightId?: string;
}>("migrations:repairHighlightProjection");

describe("Convex attached-note migration", () => {
  it("resumes while detaching only notes beyond the active attachment bound", async () => {
    const t = convexTest(schema, convexModules);
    await t.run(async (ctx) => {
      for (let index = 0; index <= MAX_NOTES_PER_HIGHLIGHT; index += 1) {
        await ctx.db.insert("notes", {
          libraryId: LIBRARY, id: `legacy-${String(index).padStart(3, "0")}`,
          bookId: BOOK, highlightId: HIGHLIGHT, markdown: `body ${index}`,
          origin: "reader", revision: 1, createdAt: index, updatedAt: index,
        });
      }
    });
    let detached = 0;
    let calls = 0;
    let receipt: { updated: number; detached: number; isDone: boolean; requiresReview: boolean };
    do {
      receipt = await t.mutation(migrate, { libraryId: LIBRARY, confirmDetach: true });
      detached += receipt.detached;
      calls += 1;
    } while (!receipt.isDone);
    expect(calls).toBe(MAX_NOTES_PER_HIGHLIGHT + 1);
    expect(detached).toBe(1);
    const notes = await t.run((ctx) => ctx.db.query("notes").collect());
    expect(notes.filter(({ highlightId }) => highlightId === HIGHLIGHT)).toHaveLength(MAX_NOTES_PER_HIGHLIGHT);
    expect(notes.every(({ attachmentBoundsReady }) => attachmentBoundsReady === true)).toBe(true);
    expect(notes.map(({ markdown }) => markdown)).toHaveLength(MAX_NOTES_PER_HIGHLIGHT + 1);
  });

  it("detaches an oversized legacy note without changing its body", async () => {
    const t = convexTest(schema, convexModules);
    const markdown = "x".repeat(MAX_NOTE_BYTES + 1);
    await t.run((ctx) => ctx.db.insert("notes", {
      libraryId: LIBRARY, id: "oversized", bookId: BOOK, highlightId: HIGHLIGHT,
      markdown, origin: "reader", revision: 1, createdAt: 1, updatedAt: 1,
    }));
    await expect(t.mutation(migrate, { libraryId: LIBRARY })).resolves.toEqual({
      updated: 0, detached: 0, isDone: false, requiresReview: true,
      reviewNoteId: "oversized", reviewReason: "oversized",
    });
    await expect(t.mutation(migrate, { libraryId: LIBRARY, confirmDetach: true }))
      .resolves.toEqual({ updated: 1, detached: 1, isDone: true, requiresReview: false });
    const note = await t.run((ctx) => ctx.db.query("notes").first());
    expect(note).toMatchObject({ markdown, attachmentBoundsReady: true });
    expect(note?.highlightId).toBeUndefined();
  });
});

describe("Convex projection repair completion", () => {
  it("does not report daily repair complete while another book remains", async () => {
    const t = convexTest(schema, convexModules);
    await t.run(async (ctx) => {
      await ctx.db.insert("dailyProjectionBlocks", { libraryId: LIBRARY, bookId: BOOK, desiredActive: false, createdAt: 1 });
      await ctx.db.insert("dailyProjectionBlocks", { libraryId: LIBRARY, bookId: HIGHLIGHT, desiredActive: false, createdAt: 2 });
    });
    await expect(t.mutation(repairDaily, { libraryId: LIBRARY })).resolves.toMatchObject({ isDone: false });
    await expect(t.mutation(repairDaily, { libraryId: LIBRARY })).resolves.toMatchObject({ isDone: true });
  });

  it("does not report membership repair complete while another passage remains", async () => {
    const t = convexTest(schema, convexModules);
    await t.run(async (ctx) => {
      await ctx.db.insert("highlightProjectionBlocks", { libraryId: LIBRARY, highlightId: HIGHLIGHT,
        operation: "upsert", targetBookId: BOOK, createdAt: 1 });
      await ctx.db.insert("highlightProjectionBlocks", { libraryId: LIBRARY, highlightId: OTHER_HIGHLIGHT,
        operation: "upsert", targetBookId: BOOK, createdAt: 2 });
    });
    await expect(t.mutation(repairHighlights, { libraryId: LIBRARY })).resolves.toMatchObject({ isDone: false });
    await expect(t.mutation(repairHighlights, { libraryId: LIBRARY })).resolves.toMatchObject({ isDone: true });
  });
});

describe("repairing deleted rows behind their tombstone", () => {
  const repairDeleted = makeFunctionReference<"mutation", { libraryId: string; cursor?: string }, {
    repaired: number; isDone: boolean; cursor: string;
  }>("migrations:repairDeletedRevisions");
  const DEVICE = "f3d990d8-0000-4000-8000-000000000000";
  const books = { stuck: BOOK, consistent: "55555555-5555-4555-8555-555555555555", live: "66666666-6666-4666-8666-666666666666" };

  it("puts a deleted row and its claim on the tombstone's revision, so pull serves the deletion again", async () => {
    const t = convexTest(schema, convexModules);
    await t.run(async (ctx) => {
      const now = Date.now();
      const book = (id: string, revision: number, deletedAt?: number) => ctx.db.insert("books", {
        libraryId: LIBRARY, id, title: "Book", authors: [], status: "unread", archived: false,
        highlightCount: 0, noteCount: 0, readingDataBytes: 0, revision, createdAt: now, updatedAt: now, ...(deletedAt ? { deletedAt } : {}),
      });
      const claim = (id: string, operation: "upsert" | "tombstone", entityRevision: number) => ctx.db.insert("syncedWriters", {
        libraryId: LIBRARY, entityType: "book", entityId: id, deviceId: DEVICE, deviceRevision: entityRevision, operation, entityRevision, appliedAt: now,
      });
      const tombstone = (id: string, revision: number) => ctx.db.insert("syncTombstones", {
        libraryId: LIBRARY, entityType: "book", entityId: id, bookId: id, revision, deletedAt: now,
      });
      // The deletion arrived again: only the tombstone moved on.
      await book(books.stuck, 295, now); await claim(books.stuck, "tombstone", 295); await tombstone(books.stuck, 296);
      // Already in step, and a live row restored after its deletion: both left alone.
      await book(books.consistent, 4, now); await claim(books.consistent, "tombstone", 4); await tombstone(books.consistent, 4);
      await book(books.live, 7); await claim(books.live, "upsert", 7); await tombstone(books.live, 6);
    });

    // As on prod: pull serves nothing for it, and every other device stops there.
    await t.run(async (ctx) => {
      const { resolveSyncedState } = await import("./syncRuntime");
      expect(await resolveSyncedState(ctx, LIBRARY, "book", books.stuck)).toBeNull();
    });
    expect(await t.mutation(repairDeleted, { libraryId: LIBRARY })).toMatchObject({ repaired: 1, isDone: true });
    await t.run(async (ctx) => {
      const { resolveSyncedState } = await import("./syncRuntime");
      const revisions = async (id: string) => ({
        row: (await ctx.db.query("books").withIndex("by_library_and_id", (q) => q.eq("libraryId", LIBRARY).eq("id", id)).unique())?.revision,
        writer: (await ctx.db.query("syncedWriters").withIndex("by_library_entity", (q) => q.eq("libraryId", LIBRARY).eq("entityType", "book").eq("entityId", id)).unique())?.entityRevision,
      });
      expect(await revisions(books.stuck)).toEqual({ row: 296, writer: 296 });
      expect(await revisions(books.consistent)).toEqual({ row: 4, writer: 4 });
      expect(await revisions(books.live)).toEqual({ row: 7, writer: 7 });
      expect(await resolveSyncedState(ctx, LIBRARY, "book", books.stuck)).toMatchObject({ operation: "tombstone", entityId: books.stuck });
    });
    // Nothing left to repair.
    expect(await t.mutation(repairDeleted, { libraryId: LIBRARY })).toMatchObject({ repaired: 0, isDone: true });
  });
});
