import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { LocalLibrary, applyMigrations, latestSchemaVersion, migrations } from "./index";

const cursor = { generation: 1, afterSequence: 0 };
const BOOK = "10000000-0000-4000-8000-000000000000";
const NOTE = "20000000-0000-4000-8000-000000000000";

function withFile(run: (path: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-unsynced-queue-"));
  try { run(join(directory, "library.sqlite")); } finally { rmSync(directory, { recursive: true, force: true }); }
}

/** A schema 26 library holding one edited book and one deleted note, with a queue row for each write. */
function olderLibrary(path: string, after = ""): void {
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  try {
    applyMigrations(database, migrations.slice(0, 26));
    database.exec(`
      INSERT INTO sync_devices (id, created_at, updated_at) VALUES ('device', 1, 1);
      INSERT INTO sync_state (singleton, device_id, updated_at) VALUES (1, 'device', 1);
      INSERT INTO books (id, title, authors_json, created_at, updated_at) VALUES ('${BOOK}', 'Piranesi', '[]', 1, 1);
      INSERT INTO notes (id, book_id, markdown, created_at, updated_at) VALUES ('${NOTE}', '${BOOK}', 'Gone', 2, 2);
      UPDATE books SET revision = 2, updated_at = 3 WHERE id = '${BOOK}';
      UPDATE notes SET deleted = 1, revision = 2, updated_at = 4 WHERE id = '${NOTE}';
      ${after}
    `);
    expect(queued(database)).toHaveLength(4);
    expect(applyMigrations(database)).toBe(latestSchemaVersion);
  } finally { database.close(); }
}

function queued(database: DatabaseSync): unknown[] {
  return database.prepare("SELECT entity_id, revision FROM sync_outbox ORDER BY sequence").all();
}

it("queues nothing until a provider is connected, then sends every record, deletions included", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createBook({ title: "Piranesi" });
  const highlight = library.createHighlight({ bookId: book.id, text: "The House" });
  const note = library.createNote({ bookId: book.id, markdown: "Gone" });
  library.deleteNote({ id: note.id, bookId: book.id, expectedRevision: 1 });
  const tag = library.createTag({ name: "Tides" });
  library.setHighlightTagMembership({ bookId: book.id, highlightId: highlight.id, tagId: tag.id, included: true });
  const thread = library.createThread({ name: "Halls" });
  const collection = library.createCollection({ name: "Keepers" });
  library.deleteCollection({ id: collection.id, expectedRevision: 1 });
  expect(library.countPendingSyncChanges()).toBe(0);

  library.bootstrapSync(cursor);
  const sent = library.resolvePendingSyncChanges().changes.map(({ change }) => [change.operation, change.entityType]);
  expect(sent.map((entry) => entry.join(" ")).sort()).toEqual([
    "tombstone collection", "tombstone note", "upsert book", "upsert highlight", "upsert tag", "upsert thread",
  ]);
  // One row for each record, however often it changed.
  expect(library.countPendingSyncChanges()).toBe(6);

  library.createThread({ name: "Statues" });
  expect(library.countPendingSyncChanges()).toBe(7);
  expect(library.listPendingSyncChanges().at(-1)).toMatchObject({ entityType: "thread", revision: 1 });
  expect(library.listPendingSyncChanges().filter(({ entityId }) => entityId === thread.id)).toHaveLength(1);
});

it("sends collections, tags and threads once, before the pages that need them", () => {
  using library = new LocalLibrary(":memory:");
  const book = library.createBook({ title: "Piranesi" });
  const tag = library.createTag({ name: "Tides" });
  for (let index = 0; index < 6; index += 1) {
    const highlight = library.createHighlight({ bookId: book.id, text: `Passage ${index}` });
    library.setHighlightTagMembership({ bookId: book.id, highlightId: highlight.id, tagId: tag.id, included: true });
  }
  library.bootstrapSync(cursor);
  const sent: string[] = [];
  for (;;) {
    const batch = library.resolvePendingSyncChanges(2);
    if (batch.changes.length === 0) break;
    sent.push(...batch.changes.map(({ change }) => change.entityType));
    const entries = batch.changes.flatMap((resolved) => resolved.entries);
    library.acknowledgeSyncChanges(entries, { operationIds: entries.map((entry) => `${entry.deviceId}:${entry.sequence}`) });
  }
  expect(sent).toEqual(["tag", "book", ...Array.from({ length: 6 }, () => "highlight")]);
});

it("clears what a library that never synced had queued, and still sends it all on connecting", () => {
  withFile((path) => {
    olderLibrary(path);
    const database = new DatabaseSync(path);
    expect(queued(database)).toEqual([]);
    applyWrites(database);
    expect(queued(database)).toEqual([]);
    // Connect as this same device; opening the file would give it a new identity.
    database.exec("UPDATE sync_state SET snapshot_required = 0, remote_generation = 1");
    applyWrites(database);
    expect(queued(database)).toEqual([{ entity_id: BOOK, revision: 4 }]);
    database.close();
  });

  function applyWrites(database: DatabaseSync): void {
    database.exec(`UPDATE books SET revision = revision + 1 WHERE id = '${BOOK}'`);
  }
});

it.each([
  ["delivered changes", "UPDATE sync_outbox SET acknowledged_at = 5 WHERE sequence = 1;"],
  ["received changes", `INSERT INTO sync_incoming_writers (entity_type, entity_id, device_id, device_revision, operation, entity_revision, applied_at)
      VALUES ('book', '${BOOK}', 'ffffffff-0000-4000-8000-000000000000', 1, 'upsert', 1, 1);`],
  ["a live connection", "UPDATE sync_state SET snapshot_required = 0, remote_generation = 1;"],
])("keeps the queue of a library with %s", (_, after) => {
  withFile((path) => {
    olderLibrary(path, after);
    const database = new DatabaseSync(path, { readOnly: true });
    expect(queued(database)).toHaveLength(4);
    database.close();
  });
});

it("sends an edit made while a synced library waits to rebuild, as this device's own", () => {
  using library = new LocalLibrary(":memory:");
  library.bootstrapSync(cursor);
  const book = library.createBook({ title: "Piranesi" });
  const deliver = () => {
    const entries = library.resolvePendingSyncChanges().changes.flatMap((resolved) => resolved.entries);
    library.acknowledgeSyncChanges(entries, { operationIds: entries.map((entry) => `${entry.deviceId}:${entry.sequence}`) });
  };
  deliver();
  library.requireSyncSnapshot();
  library.updateBookMetadata({ id: book.id, expectedRevision: 1, title: "Edited while waiting", authors: [] });
  const added = library.createBook({ title: "Added while waiting" });

  library.bootstrapSync({ generation: 2, afterSequence: 0 });
  const changes = library.resolvePendingSyncChanges().changes.map(({ change }) => change);
  expect(changes).toHaveLength(2);
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ deviceRevision: 2, book: expect.objectContaining({ id: book.id, title: "Edited while waiting" }) }),
    expect.objectContaining({ deviceRevision: 1, book: expect.objectContaining({ id: added.id }) }),
  ]));
});
