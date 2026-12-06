import { requireRevision, type ContainedWork, type Work, type DeleteWorkLink, type NewWorkLink, type UpdateWorkLink, type WorkId, type WorkLink, type WorkLinkId, type WorkLinkPage, type WorkLinkQuery, type WorkRepository } from "@leaflogue/contracts";
import { getWorkAdapter, normalizeWorkLink, workLinkSlotHolders, type WorkLinkSlotCandidate } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "./sqlite-utils";

export type LinkRow = { id: string; kind: NewWorkLink["kind"]; from_work_id: string; to_work_id: string;
  season: number | null; number: number | null; disc: number | null; position: number | null;
  created_at: number; updated_at: number; revision: number };

export class LocalWorkLinks {
  constructor(private readonly database: DatabaseSync, private readonly works: Pick<WorkRepository, "getWork"> & { getWorks(ids: readonly WorkId[]): Work[] }) {}

  createWorkLink(input: NewWorkLink): WorkLink {
    return writeTransaction(this.database, () => {
      const link = this.validate(input);
      const id = randomUUID() as WorkLinkId;
      const now = Date.now();
      this.database.prepare(
        `INSERT INTO work_links (id, kind, from_work_id, to_work_id, season, number, disc, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, link.kind, link.fromWorkId, link.toWorkId, link.season ?? null, link.number ?? null, link.disc ?? null, link.position ?? null, now, now);
      return { ...link, id, createdAt: now, updatedAt: now, revision: 1 };
    });
  }

  updateWorkLink(input: UpdateWorkLink): WorkLink {
    requireRevision(input.expectedRevision, "Work link");
    return writeTransaction(this.database, () => {
      const current = this.database.prepare("SELECT created_at FROM work_links WHERE id = ? AND revision = ? AND deleted_at IS NULL")
        .get(input.id, input.expectedRevision) as { created_at: number } | undefined;
      if (!current) throw new Error("Work link changed elsewhere or no longer exists");
      const link = this.validate(input, input.id);
      const now = Date.now();
      this.database.prepare(`UPDATE work_links SET kind = ?, from_work_id = ?, to_work_id = ?, season = ?, number = ?,
        disc = ?, position = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`)
        .run(link.kind, link.fromWorkId, link.toWorkId, link.season ?? null, link.number ?? null, link.disc ?? null, link.position ?? null, now, input.id);
      return { ...link, id: input.id, createdAt: current.created_at, updatedAt: now, revision: input.expectedRevision + 1 };
    });
  }

  private validate(input: NewWorkLink, excludingId = ""): NewWorkLink {
    const from = this.works.getWork(input.fromWorkId);
    const to = this.works.getWork(input.toWorkId);
    if (!from || !to) throw new Error("Work no longer exists");
    const link = normalizeWorkLink(input, from, to);
    const holders = workLinkSlotHolders(link, to.medium, liveLinksInto(this.database, link.toWorkId), excludingId);
    if (holders.some(({ slot }) => slot === "pair")) throw new Error("Works are already linked");
    if (holders.length > 0) throw new Error("An episode belongs to one show");
    return link;
  }

  listWorkLinks(id: WorkId, query: WorkLinkQuery = {}): WorkLinkPage {
    const limit = query.limit ?? 60;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      throw new Error("Work link page is invalid");
    }
    if (!this.works.getWork(id)) return { items: [], hasMore: false };
    const rows = this.database.prepare(
      `SELECT link.* FROM work_links AS link
       JOIN books AS source ON source.id = link.from_work_id AND source.deleted_at IS NULL
       JOIN books AS target ON target.id = link.to_work_id AND target.deleted_at IS NULL
       WHERE link.deleted_at IS NULL AND (link.from_work_id = ? OR link.to_work_id = ?)
       ORDER BY link.kind, link.season, link.number, link.disc, link.position, link.id LIMIT ? OFFSET ?`,
    ).all(id, id, limit + 1, offset) as unknown as LinkRow[];
    return { items: rows.slice(0, limit).map(mapLink), hasMore: rows.length > limit };
  }

  listContainedWorks(id: WorkId): ContainedWork[] {
    const parent = this.works.getWork(id);
    const childMedium = parent && getWorkAdapter(parent.medium).childMedium;
    if (!childMedium) return [];
    const rows = this.database.prepare(
      `SELECT link.* FROM work_links AS link
       JOIN books AS target ON target.id = link.to_work_id AND target.deleted_at IS NULL AND target.medium = ?
       WHERE link.deleted_at IS NULL AND link.kind = 'contains' AND link.from_work_id = ?
       ORDER BY link.season, link.number, link.disc, link.position, link.id LIMIT 10001`,
    ).all(childMedium, id) as unknown as LinkRow[];
    if (rows.length > 10000) throw new Error("This work holds too many works to show at once");
    const works = new Map(this.works.getWorks(rows.map((row) => row.to_work_id as WorkId)).map((work) => [work.id, work]));
    return rows.flatMap((row) => {
      const work = works.get(row.to_work_id as WorkId);
      return work ? [{ link: mapLink(row), work }] : [];
    });
  }

  /** Every live "contains" link between live works, at once: how the library groups songs and episodes. */
  listContainsLinks(): WorkLink[] {
    const rows = this.database.prepare(
      `SELECT link.* FROM work_links AS link
       JOIN books AS parent ON parent.id = link.from_work_id AND parent.deleted_at IS NULL
       JOIN books AS child ON child.id = link.to_work_id AND child.deleted_at IS NULL
       WHERE link.deleted_at IS NULL AND link.kind = 'contains' ORDER BY link.id LIMIT 100001`,
    ).all() as unknown as LinkRow[];
    if (rows.length > 100_000) throw new Error("This library holds too many links to list at once");
    return rows.map(mapLink);
  }

  /** Every live link between live works, of any kind: the whole library's links in one read. */
  listLiveWorkLinks(): WorkLink[] {
    const rows = this.database.prepare(
      `SELECT link.* FROM work_links AS link
       JOIN books AS source ON source.id = link.from_work_id AND source.deleted_at IS NULL
       JOIN books AS target ON target.id = link.to_work_id AND target.deleted_at IS NULL
       WHERE link.deleted_at IS NULL ORDER BY link.id`,
    ).all() as unknown as LinkRow[];
    return rows.map(mapLink);
  }

  deleteWorkLink(input: DeleteWorkLink): void {
    requireRevision(input.expectedRevision, "Work link");
    const now = Date.now();
    const result = this.database.prepare(
      "UPDATE work_links SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND deleted_at IS NULL",
    ).run(now, now, input.id, input.expectedRevision);
    if (Number(result.changes) !== 1) throw new Error("Work link changed elsewhere or no longer exists");
  }
}

/** Every link that could share a slot with a link into `toWorkId` (see `workLinkSlotHolders`). */
export function liveLinksInto(database: DatabaseSync, toWorkId: string): WorkLinkSlotCandidate[] {
  return (database.prepare(
    "SELECT id, kind, from_work_id, to_work_id, created_at FROM work_links WHERE to_work_id = ? AND deleted_at IS NULL",
  ).all(toWorkId) as unknown as Array<Pick<LinkRow, "id" | "kind" | "from_work_id" | "to_work_id" | "created_at">>)
    .map((row) => ({ id: row.id, kind: row.kind, fromWorkId: row.from_work_id, toWorkId: row.to_work_id, createdAt: row.created_at }));
}

export function mapLink(row: LinkRow): WorkLink {
  return { id: row.id as WorkLinkId, kind: row.kind, fromWorkId: row.from_work_id as WorkId, toWorkId: row.to_work_id as WorkId,
    ...(row.season === null ? {} : { season: row.season }), ...(row.number === null ? {} : { number: row.number }),
    ...(row.disc === null ? {} : { disc: row.disc }), ...(row.position === null ? {} : { position: row.position }),
    createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision };
}
