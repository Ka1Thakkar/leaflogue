import { requireRevision, SOURCE_LIMITS, type NewWorkReference, type RemoveWorkReference, type RemoveWorkSource, type SaveWorkSource, type SourceCue, type SourceFormat, type TextSourceKind, type Work, type WorkId, type WorkReference, type WorkReferenceId, type WorkRepository, type WorkSource, type WorkSourceRepository } from "@leaflogue/contracts";
import { getWorkAdapter, isTimedSource, normalizeSourceCues, normalizeWorkReference } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "./sqlite-utils";

interface SourceRow {
  work_id: string;
  kind: TextSourceKind;
  format: SourceFormat;
  name: string | null;
  cues_json: string;
  created_at: number;
  updated_at: number;
  revision: number;
}

interface ReferenceRow { id: string; work_id: string; title: string; url: string; created_at: number }

/** A game keeps a shelf of links, not a library of them. */
const MAX_REFERENCES = 200;

/** The text source a work's medium keeps, if its side panel shows one (lyrics or a transcript). */
function textKind(work: Work): TextSourceKind | undefined {
  const { view } = getWorkAdapter(work.medium).source;
  return view === "lyrics" || view === "transcript" ? view : undefined;
}

/** A chosen file's own name, never a path: only what the panel shows. */
function sourceName(name: string | undefined): string | null {
  if (name === undefined) return null;
  const base = name.split(/[\\/]/u).at(-1)?.normalize("NFC").trim() ?? "";
  return base ? base.slice(0, SOURCE_LIMITS.name) : null;
}

/**
 * Lyrics, transcripts and reference links on the owning library connection.
 * Kept per work and per device: no sync outbox, so nothing here leaves the
 * computer. A source stays with its work when the medium changes, unused,
 * and returns if the work changes back.
 */
export class LocalWorkSources implements WorkSourceRepository {
  constructor(private readonly database: DatabaseSync, private readonly works: Pick<WorkRepository, "getWork">) {}

  getWorkSource(workId: WorkId): WorkSource | undefined {
    const work = this.works.getWork(workId);
    const kind = work && textKind(work);
    if (!kind) return undefined;
    const row = this.database.prepare("SELECT * FROM work_sources WHERE work_id = ? AND kind = ?").get(workId, kind) as SourceRow | undefined;
    return row && mapSource(row);
  }

  saveWorkSource(input: SaveWorkSource): WorkSource {
    if (input.expectedRevision !== null) requireRevision(input.expectedRevision, "Source");
    const cues = normalizeSourceCues(input.cues);
    return writeTransaction(this.database, () => {
      const work = this.editableWork(input.workId);
      const kind = textKind(work);
      if (!kind) throw new Error("This kind of work keeps no lyrics or transcript");
      if (!getWorkAdapter(work.medium).source.formats.includes(input.format)) throw new Error("That file type isn't one this work can keep");
      const now = Date.now();
      const values = [kind, input.format, sourceName(input.name), JSON.stringify(cues), now] as const;
      if (input.expectedRevision === null) {
        if (this.database.prepare("SELECT 1 FROM work_sources WHERE work_id = ? AND kind = ?").get(work.id, kind)) {
          throw new Error("This work already has one. Replace it instead");
        }
        // A source left from the work's earlier medium gives way to the new one.
        this.database.prepare(
          `INSERT INTO work_sources (work_id, kind, format, name, cues_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(work_id) DO UPDATE SET kind = excluded.kind, format = excluded.format, name = excluded.name,
             cues_json = excluded.cues_json, created_at = excluded.created_at, updated_at = excluded.updated_at, revision = revision + 1`,
        ).run(work.id, ...values, now);
      } else {
        const changed = this.database.prepare(
          `UPDATE work_sources SET kind = ?, format = ?, name = ?, cues_json = ?, updated_at = ?, revision = revision + 1
           WHERE work_id = ? AND kind = ? AND revision = ?`,
        ).run(...values, work.id, kind, input.expectedRevision);
        if (changed.changes !== 1) throw new Error("This source changed elsewhere. Reopen it and try again");
      }
      return mapSource(this.database.prepare("SELECT * FROM work_sources WHERE work_id = ?").get(work.id) as unknown as SourceRow);
    });
  }

  removeWorkSource(input: RemoveWorkSource): void {
    requireRevision(input.expectedRevision, "Source");
    writeTransaction(this.database, () => {
      const work = this.editableWork(input.workId);
      const removed = this.database.prepare("DELETE FROM work_sources WHERE work_id = ? AND kind = ? AND revision = ?")
        .run(work.id, textKind(work) ?? "", input.expectedRevision);
      if (removed.changes !== 1) throw new Error("This source changed elsewhere. Reopen it and try again");
    });
  }

  listWorkReferences(workId: WorkId): readonly WorkReference[] {
    const work = this.works.getWork(workId);
    if (!work || getWorkAdapter(work.medium).source.view !== "references") return [];
    const rows = this.database.prepare("SELECT * FROM work_references WHERE work_id = ? ORDER BY created_at, rowid LIMIT ?")
      .all(workId, MAX_REFERENCES) as unknown as ReferenceRow[];
    return rows.map(mapReference);
  }

  addWorkReference(input: NewWorkReference): WorkReference {
    const reference = normalizeWorkReference(input);
    return writeTransaction(this.database, () => {
      const work = this.editableWork(input.workId);
      if (getWorkAdapter(work.medium).source.view !== "references") throw new Error("This kind of work keeps no reference links");
      const { count } = this.database.prepare("SELECT count(*) AS count FROM work_references WHERE work_id = ?").get(work.id) as { count: number };
      if (count >= MAX_REFERENCES) throw new Error(`A work keeps up to ${MAX_REFERENCES} links`);
      const id = randomUUID() as WorkReferenceId;
      const now = Date.now();
      this.database.prepare("INSERT INTO work_references (id, work_id, title, url, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, work.id, reference.title, reference.url, now);
      return { id, workId: work.id, ...reference, createdAt: now };
    });
  }

  removeWorkReference(input: RemoveWorkReference): void {
    writeTransaction(this.database, () => {
      const work = this.editableWork(input.workId);
      const removed = this.database.prepare("DELETE FROM work_references WHERE id = ? AND work_id = ?").run(input.id, work.id);
      if (removed.changes !== 1) throw new Error("That link was already removed");
    });
  }

  /** Archived works are kept, not worked on, the same rule as their quotes. */
  private editableWork(id: WorkId): Work {
    const work = this.works.getWork(id);
    if (!work) throw new Error("Work no longer exists");
    if (work.archived) throw new Error("Restore this work to change it");
    return work;
  }
}

function mapSource(row: SourceRow): WorkSource {
  const cues = JSON.parse(row.cues_json) as SourceCue[];
  return {
    workId: row.work_id as WorkId,
    kind: row.kind,
    format: row.format,
    ...(row.name ? { name: row.name } : {}),
    timed: isTimedSource(cues),
    cues,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

function mapReference(row: ReferenceRow): WorkReference {
  return { id: row.id as WorkReferenceId, workId: row.work_id as WorkId, title: row.title, url: row.url, createdAt: row.created_at };
}

/** Called when a work is deleted: its sources go with it, on this device. */
export function deleteWorkSources(database: DatabaseSync, workId: string): void {
  database.prepare("DELETE FROM work_sources WHERE work_id = ?").run(workId);
  database.prepare("DELETE FROM work_references WHERE work_id = ?").run(workId);
}
