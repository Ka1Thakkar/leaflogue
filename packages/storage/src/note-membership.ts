import {
  isUuid, MAX_SYNC_ORGANIZATION_MEMBERSHIPS, MAX_THREADS_PER_HIGHLIGHT, requireRevision,
  type NoteId, type NoteMembership, type SetNoteMembership, type TagId, type ThreadId, type WorkId
} from "@leaflogue/contracts";
import type { DatabaseSync } from "node:sqlite";
import { requireThreadEntryCapacity } from "./membership-capacity";
import { groupBy, type Prepare, writeTransaction } from "./sqlite-utils";

const CONTAINERS = {
  tag: { table: "tags", membership: "note_tags", column: "tag_id", timestamp: "created_at", maximum: MAX_SYNC_ORGANIZATION_MEMBERSHIPS },
  thread: { table: "threads", membership: "thread_notes", column: "thread_id", timestamp: "added_at", maximum: MAX_THREADS_PER_HIGHLIGHT },
} as const;

/** Reflection membership follows note revisions, so one note upsert carries its writing and organization. */
export class LocalNoteMembership {
  constructor(private readonly database: DatabaseSync) {}

  getNoteMembership(workId: WorkId, noteId: NoteId): NoteMembership | undefined {
    const note = this.database.prepare(
      `SELECT notes.revision FROM notes JOIN books ON books.id = notes.book_id
       WHERE notes.id = ? AND notes.book_id = ? AND notes.highlight_id IS NULL AND notes.deleted = 0 AND books.deleted_at IS NULL`,
    ).get(noteId, workId) as { revision: number } | undefined;
    if (!note) return undefined;
    return { workId, noteId, revision: note.revision, ...noteMembershipIds(this.database, noteId) };
  }

  setNoteMembership(input: SetNoteMembership): NoteMembership {
    requireRevision(input.expectedRevision, "Note");
    const wanted = { tag: input.tagIds, thread: input.threadIds };
    for (const kind of ["tag", "thread"] as const) {
      const ids = wanted[kind];
      if (!Array.isArray(ids) || ids.length > CONTAINERS[kind].maximum || new Set(ids).size !== ids.length || !ids.every(isUuid)) {
        throw new Error("Reflection membership is invalid");
      }
    }
    return writeTransaction(this.database, () => {
      const note = this.getNoteMembership(input.workId, input.noteId);
      const active = this.database.prepare("SELECT 1 FROM books WHERE id = ? AND archived = 0 AND deleted_at IS NULL").get(input.workId);
      if (!active || !note || note.revision !== input.expectedRevision) throw new Error("Note changed elsewhere or no longer exists");
      let changed = false;
      const now = Date.now();
      for (const kind of ["tag", "thread"] as const) {
        const policy = CONTAINERS[kind];
        const before = containerIds(this.database, kind, input.noteId);
        const additions = wanted[kind].filter((id) => !before.includes(id));
        const removals = before.filter((id) => !wanted[kind].some((wantedId) => wantedId === id));
        for (const id of wanted[kind]) {
          if (!this.database.prepare(`SELECT 1 FROM ${policy.table} WHERE id = ? AND deleted_at IS NULL`).get(id)) throw new Error("Organization container no longer exists");
        }
        for (const id of additions) {
          if (kind === "thread") {
            requireThreadEntryCapacity(this.database, id);
          }
          this.database.prepare(`INSERT INTO ${policy.membership} (${policy.column}, note_id, ${policy.timestamp}) VALUES (?, ?, ?)`)
            .run(id, input.noteId, now);
        }
        for (const id of removals) this.database.prepare(`DELETE FROM ${policy.membership} WHERE note_id = ? AND ${policy.column} = ?`).run(input.noteId, id);
        for (const id of [...additions, ...removals]) this.database.prepare(`UPDATE ${policy.table} SET revision = revision + 1, updated_at = ? WHERE id = ?`).run(now, id);
        changed ||= additions.length > 0 || removals.length > 0;
      }
      if (changed) this.database.prepare("UPDATE notes SET revision = revision + 1, updated_at = ? WHERE id = ?").run(now, input.noteId);
      return this.getNoteMembership(input.workId, input.noteId)!;
    });
  }
}

/** A note's live tag and thread membership, as the editor and sync both read it. */
export function noteMembershipIds(database: DatabaseSync, noteId: string): { tagIds: TagId[]; threadIds: ThreadId[] } {
  return { tagIds: containerIds(database, "tag", noteId) as TagId[], threadIds: containerIds(database, "thread", noteId) as ThreadId[] };
}

function containerIds(database: DatabaseSync, kind: keyof typeof CONTAINERS, noteId: string): string[] {
  const policy = CONTAINERS[kind];
  return (database.prepare(
    `SELECT membership.${policy.column} AS id FROM ${policy.membership} AS membership
     JOIN ${policy.table} AS container ON container.id = membership.${policy.column} AND container.deleted_at IS NULL
     WHERE membership.note_id = ? ORDER BY membership.${policy.column}`,
  ).all(noteId) as unknown as { id: string }[]).map(({ id }) => id);
}

/** Every note's membership in two queries, each as `noteMembershipIds` gives it. */
export function readAllNoteMemberships(prepare: Prepare): (noteId: string) => { tagIds: TagId[]; threadIds: ThreadId[] } {
  const all = (kind: keyof typeof CONTAINERS) => {
    const policy = CONTAINERS[kind];
    return groupBy(prepare(
      `SELECT membership.note_id, membership.${policy.column} AS id FROM ${policy.membership} AS membership
       JOIN ${policy.table} AS container ON container.id = membership.${policy.column} AND container.deleted_at IS NULL
       ORDER BY membership.${policy.column}`,
    ).iterate() as unknown as Iterable<{ note_id: string; id: string }>, (row) => row.note_id);
  };
  const tags = all("tag");
  const threads = all("thread");
  return (noteId) => ({
    tagIds: (tags.get(noteId) ?? []).map(({ id }) => id as TagId),
    threadIds: (threads.get(noteId) ?? []).map(({ id }) => id as ThreadId),
  });
}

/** Called inside a container deletion transaction; removed memberships must travel in note revisions. */
export function detachNotesFromContainer(database: DatabaseSync, kind: keyof typeof CONTAINERS, id: string, now: number): void {
  const policy = CONTAINERS[kind];
  database.prepare(`UPDATE notes SET revision = revision + 1, updated_at = ? WHERE deleted = 0 AND id IN
    (SELECT note_id FROM ${policy.membership} WHERE ${policy.column} = ?)`)
    .run(now, id);
  database.prepare(`DELETE FROM ${policy.membership} WHERE ${policy.column} = ?`).run(id);
}

/** Called in a note deletion transaction; containers lose the reflection in the same commit. */
export function detachNoteMemberships(database: DatabaseSync, noteId: NoteId, now: number): void {
  for (const policy of Object.values(CONTAINERS)) {
    database.prepare(`UPDATE ${policy.table} SET revision = revision + 1, updated_at = ? WHERE deleted_at IS NULL AND id IN
      (SELECT ${policy.column} FROM ${policy.membership} WHERE note_id = ?)`).run(now, noteId);
    database.prepare(`DELETE FROM ${policy.membership} WHERE note_id = ?`).run(noteId);
  }
}
