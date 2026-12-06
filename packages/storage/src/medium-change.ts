import {
  requireRevision, WORK_ROOT_FIELDS, type ChangeWorkMedium, type WorkRootField, type HighlightId, type ReadingStatus, type WorkId,
  type WorkLinkId,
  type WorkMedium,
  type WorkMediumChange, type WorkMediumChangePreview, type WorkRepository
} from "@leaflogue/contracts";
import { containsLinkSurvives, getWorkAdapter, normalizeQuoteLocation, normalizeWorkDetails, quoteLocationClearance, retainedWorkDetails } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { activeWorkImportSourceIds, freezeWorkImportSources } from "./import-provenance";
import { fingerprint, writeTransaction } from "./sqlite-utils";
import { requireStatusHistoryCapacity } from "./status-history";

type LocationRemoval = { id: HighlightId; revision: number; clearTyped: boolean; clearLegacy: boolean };

/**
 * Clear, in place and without a revision bump, every quote location of a work
 * that its new medium does not allow, archived and deleted quotes included,
 * so restoring one never meets a location its medium rejects.
 */
function conformQuoteLocations(database: DatabaseSync, workId: WorkId, from: WorkMedium, to: WorkMedium): void {
  const quotes = database.prepare(`SELECT id, location_json, source_location FROM highlights
    WHERE book_id = ? AND (location_json IS NOT NULL OR source_location IS NOT NULL)`)
    .all(workId) as unknown as { id: string; location_json: string | null; source_location: string | null }[];
  for (const quote of quotes) {
    const location = quote.location_json ? normalizeQuoteLocation(from, JSON.parse(quote.location_json)) : undefined;
    const { clearTyped, clearLegacy } = quoteLocationClearance(from, to, location, quote.source_location !== null);
    if (!clearTyped && !clearLegacy) continue;
    database.prepare(`UPDATE highlights SET location_json = CASE WHEN ? THEN NULL ELSE location_json END,
      source_location = CASE WHEN ? THEN NULL ELSE source_location END WHERE id = ?`).run(clearTyped ? 1 : 0, clearLegacy ? 1 : 0, quote.id);
    database.prepare("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?").run(quote.id);
  }
}

/**
 * Within an incoming-change transaction (outbox suppressed): make a work's
 * quotes, links and import provenance fit the medium another device chose.
 * Rows change in place without a revision bump, so a pending local edit keeps
 * its claim and still goes out; the sender's own quote and link updates
 * arrive afterwards and win as usual. Until then nothing here holds a
 * location or containment its work's medium does not allow.
 */
export function conformWorkToMedium(database: DatabaseSync, workId: WorkId, from: WorkMedium, to: WorkMedium, now: number): void {
  conformQuoteLocations(database, workId, from, to);
  const links = database.prepare(`SELECT links.id, links.from_work_id, source.medium AS from_medium, target.medium AS to_medium
    FROM work_links AS links JOIN books AS source ON source.id = links.from_work_id JOIN books AS target ON target.id = links.to_work_id
    WHERE links.kind = 'contains' AND links.deleted_at IS NULL AND (links.from_work_id = ? OR links.to_work_id = ?)`)
    .all(workId, workId) as unknown as { id: string; from_work_id: string; from_medium: WorkMedium; to_medium: WorkMedium }[];
  for (const link of links) {
    // The rule reads only the other work's medium from the link, so the stored media are right as read.
    if (!containsLinkSurvives({ fromWorkId: link.from_work_id, fromMedium: link.from_medium, toMedium: link.to_medium }, workId, to)) {
      database.prepare("UPDATE work_links SET deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, link.id);
    }
  }
  if (from === "book" && to !== "book") freezeWorkImportSources(database, workId, activeWorkImportSourceIds(database, workId), now);
}

/** A reviewed graph change, kept separate from ordinary metadata editing. The caller owns reader-file detachment. */
export class LocalMediumChanges {
  constructor(private readonly database: DatabaseSync, private readonly works: Pick<WorkRepository, "getWork">) {}

  previewWorkMediumChange(id: WorkId, medium: WorkMedium): WorkMediumChangePreview {
    return this.plan(id, medium).preview;
  }

  changeWorkMedium(input: ChangeWorkMedium): WorkMediumChange {
    requireRevision(input.expectedRevision, "Work");
    return writeTransaction(this.database, () => {
      const { preview, locations, status, details } = this.plan(input.id, input.medium);
      if (preview.work.revision !== input.expectedRevision || preview.confirmationToken !== input.confirmationToken) {
        throw new Error("Work or its relationships changed; review the medium change again");
      }
      if (preview.work.medium === input.medium) return { work: preview.work, requiresReaderDetach: false };
      const now = Date.now();
      freezeWorkImportSources(this.database, input.id, preview.detachedImportSourceIds, now);
      const nextRevision = preview.work.revision + 1;
      const recordStatus = getWorkAdapter(input.medium).statuses.length > 0 &&
        (preview.resetsStatus || preview.work.status === undefined);
      if (recordStatus) requireStatusHistoryCapacity(this.database, [input.id], 1);
      for (const location of locations) {
        this.database.prepare(`UPDATE highlights SET location_json = CASE WHEN ? THEN NULL ELSE location_json END,
          source_location = CASE WHEN ? THEN NULL ELSE source_location END, revision = revision + 1, updated_at = ? WHERE id = ?`)
          .run(location.clearTyped ? 1 : 0, location.clearLegacy ? 1 : 0, now, location.id);
        this.database.prepare("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?").run(location.id);
      }
      // Archived and deleted quotes are not offered for review, but they too must fit the new medium.
      conformQuoteLocations(this.database, input.id, preview.work.medium, input.medium);
      for (const id of preview.removedLinkIds) this.database.prepare(
        "UPDATE work_links SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
      ).run(now, now, id);
      this.database.prepare(`UPDATE books SET medium = ?, details_json = ?,
        publisher = CASE WHEN ? = 'book' THEN publisher ELSE NULL END,
        series = CASE WHEN ? = 'book' THEN series ELSE NULL END,
        series_number = CASE WHEN ? = 'book' THEN series_number ELSE NULL END,
        isbn13 = CASE WHEN ? = 'book' THEN isbn13 ELSE NULL END,
        status = ?, completed_on = CASE WHEN ? = 'finished' THEN completed_on ELSE NULL END,
        updated_at = ?, revision = revision + 1 WHERE id = ?`)
        .run(input.medium, JSON.stringify(details), input.medium, input.medium, input.medium, input.medium, status, status, now, input.id);
      if (recordStatus) this.database.prepare(
        `INSERT INTO reading_status_events (id, book_id, status, source, changed_at, completed_on, book_revision)
         VALUES (?, ?, ?, 'reader', ?, NULL, ?)`,
      ).run(randomUUID(), input.id, status, now, nextRevision);
      return { work: this.works.getWork(input.id)!, requiresReaderDetach: preview.requiresReaderDetach };
    });
  }

  private plan(id: WorkId, medium: WorkMedium) {
    const target = getWorkAdapter(medium);
    const work = this.works.getWork(id);
    if (!work || work.archived) throw new Error("Restore the work before changing its medium");
    const rawStatus = this.database.prepare("SELECT status FROM books WHERE id = ?").get(id) as { status: ReadingStatus };
    const status = target.statuses.some(({ value }) => value === rawStatus.status) ? rawStatus.status : "unread";
    const clearedFields: string[] = WORK_ROOT_FIELDS.filter((field) =>
      !target.rootFields.includes(field) && (work as Partial<Record<WorkRootField, string>>)[field] !== undefined);
    const { details: retainedDetails, cleared } = retainedWorkDetails(work.details, medium);
    clearedFields.push(...cleared);
    const links = this.database.prepare(`SELECT links.id, links.revision, links.from_work_id, source.medium AS from_medium, target.medium AS to_medium
      FROM work_links AS links JOIN books AS source ON source.id = links.from_work_id JOIN books AS target ON target.id = links.to_work_id
      WHERE links.kind = 'contains' AND links.deleted_at IS NULL AND (links.from_work_id = ? OR links.to_work_id = ?)
      ORDER BY links.id LIMIT 10001`).all(id, id) as unknown as {
        id: WorkLinkId; revision: number; from_work_id: string; from_medium: WorkMedium; to_medium: WorkMedium;
      }[];
    const removedLinks = links.filter((link) => !containsLinkSurvives(
      { fromWorkId: link.from_work_id, fromMedium: link.from_medium, toMedium: link.to_medium }, id, medium));
    const quoteRows = this.database.prepare(`SELECT id, revision, location_json, source_location FROM highlights
      WHERE book_id = ? AND deleted = 0 AND archived = 0 AND (location_json IS NOT NULL OR source_location IS NOT NULL)
      ORDER BY id LIMIT 10001`).all(id) as unknown as { id: HighlightId; revision: number; location_json: string | null; source_location: string | null }[];
    if (links.length > 10000 || quoteRows.length > 10000) throw new Error("Too many relationships or locations to review in one medium change");
    const locations: LocationRemoval[] = quoteRows.flatMap((row) => {
      const location = row.location_json ? normalizeQuoteLocation(work.medium, JSON.parse(row.location_json)) : undefined;
      const { clearTyped, clearLegacy } = quoteLocationClearance(work.medium, medium, location, row.source_location !== null);
      return clearTyped || clearLegacy ? [{ id: row.id, revision: row.revision, clearTyped, clearLegacy }] : [];
    });
    // A medium that opens in the reader loses its file link when it becomes one that does not.
    const requiresReaderDetach = getWorkAdapter(work.medium).capabilities.reader && !target.capabilities.reader;
    const detachedImportSourceIds = requiresReaderDetach ? activeWorkImportSourceIds(this.database, id) : [];
    const preview: WorkMediumChangePreview = { work, medium, clearedFields, clearedQuoteLocations: locations.map(({ id }) => id),
      removedLinkIds: removedLinks.map(({ id }) => id), resetsStatus: status !== rawStatus.status, requiresReaderDetach, detachedImportSourceIds,
      confirmationToken: fingerprint([id, work.revision, medium, clearedFields, detachedImportSourceIds, removedLinks.map(({ id, revision }) => [id, revision]), locations]),
    };
    return { preview, locations, status, details: normalizeWorkDetails(medium, retainedDetails) };
  }
}
