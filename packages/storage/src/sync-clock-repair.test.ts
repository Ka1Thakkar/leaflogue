import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { LocalLibrary, latestSchemaVersion } from "./index";

const OTHER_DEVICE = "ffffffff-0000-4000-8000-000000000000";

/**
 * Before replicas inherited the writer's clock, applying another device's
 * change could leave the local copy at a lower revision than the change
 * carried. The next local edit then tied or lost against that claim at the
 * provider and was silently overruled, and every later edit started too low
 * as well. Upgrading repairs both.
 */
it("lifts replicas left below the claim they received, and re-sends edits that lost to it", () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-sync-clock-repair-"));
  const path = join(directory, "library.sqlite");
  try {
    const library = new LocalLibrary(path);
    library.bootstrapSync({ generation: 1, afterSequence: 0 });
    const stale = library.createBook({ title: "Received, never edited here" });
    const lost = library.createBook({ title: "Edited here after it was received" });
    const healthy = library.createBook({ title: "Received after the fix" });
    library.close();

    const older = new DatabaseSync(path);
    const writer = older.prepare(`INSERT INTO sync_incoming_writers
      (entity_type, entity_id, device_id, device_revision, operation, entity_revision, applied_at) VALUES ('book', ?, ?, ?, 'upsert', ?, 1)`);
    older.exec("DELETE FROM sync_outbox");
    // Received at the other device's revision 7, but stored at 1.
    writer.run(stale.id, OTHER_DEVICE, 7, 1);
    // Received at revision 2, stored at 1, then edited here to 2: a tie this device can lose.
    writer.run(lost.id, OTHER_DEVICE, 2, 1);
    older.prepare("UPDATE books SET revision = 2, title = 'The edit that lost' WHERE id = ?").run(lost.id);
    older.exec("UPDATE sync_outbox SET acknowledged_at = 2");
    // Received at revision 5 and stored at 5, as replicas are now.
    older.prepare("UPDATE books SET revision = 5 WHERE id = ?").run(healthy.id);
    older.prepare("DELETE FROM sync_outbox WHERE entity_id = ?").run(healthy.id);
    writer.run(healthy.id, OTHER_DEVICE, 5, 5);
    older.exec("PRAGMA user_version = 25");
    older.close();

    using upgraded = new LocalLibrary(path);
    expect(upgraded.schemaVersion).toBe(latestSchemaVersion);
    const check = new DatabaseSync(path, { readOnly: true });
    try {
      const revision = (id: string) => (check.prepare("SELECT revision FROM books WHERE id = ?").get(id) as { revision: number }).revision;
      const claimed = (id: string) => (check.prepare("SELECT entity_revision FROM sync_incoming_writers WHERE entity_id = ?").get(id) as { entity_revision: number }).entity_revision;
      // The received copy now stands at the claim it holds, still the other device's: nothing to send.
      expect(revision(stale.id)).toBe(7);
      expect(claimed(stale.id)).toBe(7);
      expect(revision(healthy.id)).toBe(5);
      // The edit made here outranks the claim it followed, and goes out again.
      expect(revision(lost.id)).toBe(3);
    } finally {
      check.close();
    }
    const pending = upgraded.resolvePendingSyncChanges();
    expect(pending.changes.map(({ change }) => change)).toMatchObject([
      { entityType: "book", operation: "upsert", deviceRevision: 3, book: { id: lost.id, title: "The edit that lost" } },
    ]);
    expect(pending.changes[0]!.change.deviceId).not.toBe(OTHER_DEVICE);
    // A later edit to the received copy outranks the claim too.
    const edited = upgraded.updateBookMetadata({ id: stale.id, expectedRevision: 7, title: "Edited at last", authors: [] });
    expect(edited.revision).toBe(8);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
