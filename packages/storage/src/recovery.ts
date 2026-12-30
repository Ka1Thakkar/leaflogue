import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  constants as fsConstants,
  linkSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { applyMigrations, latestSchemaVersion, migrations, readSchemaVersion } from "./migrations";
import { resetSyncStateForRestore } from "./sync-state";

/** Pre-upgrade copies kept beside a library, newest schema first. */
const RETAINED_UPGRADE_SNAPSHOTS = 2;

/** How long an unfinished copy goes unchanged before no app can still be writing it. */
const ABANDONED_COPY_AGE_MS = 60 * 60 * 1000;

/** How long a pre-upgrade copy stays as it was written, for an update that is undone. */
const UPGRADE_COPY_ROLLBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** The largest backup that can be restored. */
export const MAX_BACKUP_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * Removes the unfinished copies `snapshotBeforeMigration` and
 * `recoverLibraryAfterRollback` leave when the app is killed or the power goes.
 * Each can be as large as the library, and no later upgrade reuses its name.
 * They are never the only copy: the library or the finished copy they were
 * made from is still there. One that cannot be removed waits for a later start,
 * since it is no reason to keep the library closed.
 */
export function removeAbandonedCopies(path: string): void {
  const directory = dirname(path);
  const file = basename(path);
  const prefixes = [`${file.replace(/\.sqlite$/u, "")}.before-upgrade.schema-`, `${file}.rollback.`];
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return;
  }
  for (const name of names) {
    const prefix = prefixes.find((candidate) => name.startsWith(candidate));
    if (!prefix || !/^(?:\d+\.sqlite\.)?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.tmp(?:-journal)?$/u.test(name.slice(prefix.length))) continue;
    const copy = join(directory, name);
    try {
      const info = lstatSync(copy);
      // Another copy of the app may be writing this one now. The modification
      // time would not show that, as a copied file can keep its source's.
      if (info.isFile() && Date.now() - info.ctimeMs > ABANDONED_COPY_AGE_MS) rmSync(copy, { force: true });
    } catch {
      // Tried again on the next start.
    }
  }
}

/**
 * Migrations only run forward and an older release refuses a newer library, so
 * without this copy the only way back to the previous release would be a
 * backup the reader remembered to make. It is an ordinary restorable backup of
 * the library exactly as that release left it, and the copy
 * recoverLibraryAfterRollback puts back when a Mac update is undone. Failing to
 * write it keeps the library closed and unmigrated rather than upgrading
 * without a way back.
 */
export function snapshotBeforeMigration(database: DatabaseSync, path: string): void {
  const current = readSchemaVersion(database);
  if (!Number.isSafeInteger(current) || current < 1 || current >= latestSchemaVersion) return;
  const directory = dirname(path);
  const stem = basename(path).replace(/\.sqlite$/u, "");
  const prefix = `${stem}.before-upgrade.schema-`;
  const temporary = join(directory, `${prefix}${current}.sqlite.${randomUUID()}.tmp`);
  try {
    database.prepare("VACUUM INTO ?").run(temporary);
    chmodSync(temporary, 0o600);
    // Another copy of the app may have upgraded the library since the check
    // above. It saved its own copy first, which this one must not replace.
    const saved = savedSchemaVersion(temporary);
    if (saved >= latestSchemaVersion) return;
    renameSync(temporary, join(directory, `${prefix}${saved}.sqlite`));
  } catch (error) {
    throw new Error("Leaflogue could not save a copy of the library before upgrading it", { cause: error });
  } finally {
    rmSync(temporary, { force: true });
  }
  const saved = readdirSync(directory).flatMap((name) => {
    const [, schema, compressed] = name.startsWith(prefix) ? /^(\d+)\.sqlite(\.gz)?$/u.exec(name.slice(prefix.length)) ?? [] : [];
    return Number(schema) > 0 ? [{ name, schema: Number(schema), compressed: compressed !== undefined }] : [];
  });
  const retained = [...new Set(saved.map(({ schema }) => schema))].sort((first, second) => second - first).slice(0, RETAINED_UPGRADE_SNAPSHOTS);
  for (const { name, schema, compressed } of saved) {
    // A compressed copy of a schema that was just saved again is the older of the two.
    const replaced = compressed && saved.some((other) => !other.compressed && other.schema === schema);
    if (replaced || !retained.includes(schema)) rmSync(join(directory, name), { force: true });
  }
}

/**
 * Compresses the copies `snapshotBeforeMigration` left, to about a third of
 * their size. A copy from the last week is left as it is: undoing a Mac
 * update puts it back, in a release that may not read a compressed one. After
 * that it is only there for the reader to restore, which takes either. A copy
 * that can't be compressed now is tried again on a later start.
 */
export async function compressUpgradeCopies(path: string, now = Date.now()): Promise<void> {
  const directory = dirname(path);
  const prefix = `${basename(path).replace(/\.sqlite$/u, "")}.before-upgrade.schema-`;
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || !/^\d+\.sqlite$/u.test(name.slice(prefix.length))) continue;
    const copy = join(directory, name);
    // Named like any unfinished copy, so removeAbandonedCopies clears one a crash leaves.
    const temporary = `${copy}.${randomUUID()}.tmp`;
    try {
      const info = lstatSync(copy);
      if (!info.isFile() || now - info.mtimeMs < UPGRADE_COPY_ROLLBACK_MS) continue;
      await pipeline(createReadStream(copy), createGzip(), createWriteStream(temporary, { flags: "wx", mode: 0o600, flush: true }));
      // Restoring an older backup meanwhile may have saved a new copy under this name.
      const still = lstatSync(copy);
      if (still.ino !== info.ino || still.mtimeMs !== info.mtimeMs || still.size !== info.size) continue;
      utimesSync(temporary, info.atime, info.mtime);
      renameSync(temporary, `${copy}.gz`);
      rmSync(copy, { force: true });
    } catch {
      // The uncompressed copy is still there.
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/** Copies a backup the reader chose to `staged`, unpacking one `compressUpgradeCopies` made. */
export async function stageLibraryBackup(source: string, staged: string, maxBytes = MAX_BACKUP_BYTES): Promise<void> {
  const descriptor = openSync(source, "r");
  const start = Buffer.alloc(2);
  try {
    readSync(descriptor, start, 0, 2, 0);
  } finally {
    closeSync(descriptor);
  }
  if (start[0] !== 0x1f || start[1] !== 0x8b) {
    copyFileSync(source, staged);
    chmodSync(staged, 0o600);
    return;
  }
  let size = 0;
  try {
    await pipeline(createReadStream(source), createGunzip(), async function* (chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > maxBytes) throw new Error("Backup file size is invalid");
        yield chunk;
      }
    }, createWriteStream(staged, { mode: 0o600, flush: true }));
    chmodSync(staged, 0o600);
  } catch (error) {
    rmSync(staged, { force: true });
    throw error;
  }
}

function savedSchemaVersion(path: string): number {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return readSchemaVersion(database);
  } finally {
    database.close();
  }
}

/** What happened to a library this app found newer than it supports after an update was undone. */
export type LibraryRollbackRecovery =
  | { readonly outcome: "not-needed" }
  /** The newer library is kept beside it under `setAsidePath`; the pre-update copy is live again. */
  | { readonly outcome: "restored"; readonly newerSchemaVersion: number; readonly setAsidePath: string }
  /** No usable pre-update copy: the newer library is left exactly as it was. */
  | { readonly outcome: "kept-newer"; readonly newerSchemaVersion: number };

/**
 * After a Mac update is undone, the previous release may find the library
 * already migrated by the newer one, which it refuses to open
 * (applyMigrations). The newer release wrote a pre-upgrade copy just before
 * migrating; when that copy exists for exactly this release's schema and was
 * written after the update was installed (`snapshotNotBefore`), it becomes the
 * live library again.
 *
 * Nothing is deleted. The newer library stays as a hard link under a
 * `.newer-schema-N.<time>.sqlite` name, with its write-ahead log folded in
 * first so that file is complete on its own. The live path is swapped in one
 * rename, so a crash leaves either the newer library or the restored copy in
 * place, never neither. Like a backup restore, the restored copy starts sync
 * afresh rather than resuming from a cursor the newer release may have moved.
 */
export function recoverLibraryAfterRollback(
  path: string,
  options: { readonly snapshotNotBefore: number; readonly now?: () => number },
): LibraryRollbackRecovery {
  if (!existsSync(path)) return { outcome: "not-needed" };
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || (typeof process.getuid === "function" && info.uid !== process.getuid())) {
    return { outcome: "not-needed" };
  }
  const live = new DatabaseSync(path);
  let newerSchemaVersion: number;
  try {
    newerSchemaVersion = readSchemaVersion(live);
    if (!Number.isSafeInteger(newerSchemaVersion) || newerSchemaVersion <= latestSchemaVersion) return { outcome: "not-needed" };
    const checkpoint = live.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy?: number } | undefined;
    if (checkpoint?.busy) throw new Error("The Leaflogue library is still in use");
  } finally {
    live.close();
  }

  const directory = dirname(path);
  const stem = basename(path).replace(/\.sqlite$/u, "");
  const snapshot = join(directory, `${stem}.before-upgrade.schema-${latestSchemaVersion}.sqlite`);
  if (!usableUpgradeSnapshot(snapshot, options.snapshotNotBefore)) return { outcome: "kept-newer", newerSchemaVersion };
  // A log left beside the live path would be replayed into the restored copy.
  const wal = `${path}-wal`;
  if (existsSync(wal) && statSync(wal).size > 0) throw new Error("The Leaflogue library has unsaved changes in its log");

  const staged = `${path}.rollback.${randomUUID()}.tmp`;
  try {
    copyFileSync(snapshot, staged, fsConstants.COPYFILE_EXCL);
    chmodSync(staged, 0o600);
    const copy = new DatabaseSync(staged, { enableForeignKeyConstraints: true });
    try {
      copy.exec("PRAGMA journal_mode = DELETE");
      resetSyncStateForRestore(copy);
    } finally {
      copy.close();
    }
    const setAsidePath = join(directory, `${stem}.newer-schema-${newerSchemaVersion}.${(options.now ?? Date.now)()}.sqlite`);
    linkSync(path, setAsidePath);
    rmSync(wal, { force: true });
    rmSync(`${path}-shm`, { force: true });
    renameSync(staged, path);
    return { outcome: "restored", newerSchemaVersion, setAsidePath };
  } finally {
    rmSync(staged, { force: true });
  }
}

function usableUpgradeSnapshot(path: string, notBefore: number): boolean {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.mtimeMs < notBefore) return false;
    validateLibraryBackup(path);
    return savedSchemaVersion(path) === latestSchemaVersion;
  } catch {
    return false;
  }
}

/** Validates a portable library backup before the desktop replaces live data. */
export function validateLibraryBackup(path: string): void {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    database.exec("PRAGMA query_only = ON");
    const integrity = database.prepare("PRAGMA quick_check(1)").get() as Record<string, unknown> | undefined;
    if (!integrity || !Object.values(integrity).includes("ok")) throw new Error("Backup is damaged");
    const metadata = database.prepare("SELECT * FROM pragma_user_version(), pragma_application_id()").get() as
      | { user_version: number; application_id: number }
      | undefined;
    if (!metadata || metadata.user_version < 1 || metadata.user_version > latestSchemaVersion) {
      throw new Error("Backup schema is not supported");
    }
    if (metadata.application_id !== 0 && metadata.application_id !== 1279671367) {
      throw new Error("File is not a Leaflogue backup");
    }
    const required = database.prepare(
      `SELECT count(*) AS count FROM sqlite_master
       WHERE type = 'table' AND name IN ('books', 'highlights', 'notes', 'import_sources')`,
    ).get() as { count: number } | undefined;
    if (required?.count !== 4) throw new Error("Backup is missing required records");
    // A restored file becomes the live library, so it may only contain the
    // schema Leaflogue itself creates at that version. Extra or altered
    // triggers, views, indexes, or tables would otherwise run against every
    // later edit and import, and could push damage out through sync.
    if (schemaFingerprint(database) !== referenceSchemaFingerprint(metadata.user_version)) {
      throw new Error("Backup contains database objects Leaflogue did not create");
    }
  } finally {
    database.close();
  }
}

function schemaFingerprint(database: DatabaseSync): string {
  const rows = database.prepare(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
     WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`,
  ).all() as { type: string; name: string; tbl_name: string; sql: string | null }[];
  return JSON.stringify(rows.map(({ type, name, tbl_name, sql }) => [type, name, tbl_name, sql]));
}

const referenceSchemas = new Map<number, string>();

/** The schema a fresh library has after migrating to `version`. */
function referenceSchemaFingerprint(version: number): string {
  const cached = referenceSchemas.get(version);
  if (cached) return cached;
  const reference = new DatabaseSync(":memory:");
  try {
    applyMigrations(reference, migrations.filter((migration) => migration.version <= version));
    const fingerprint = schemaFingerprint(reference);
    referenceSchemas.set(version, fingerprint);
    return fingerprint;
  } finally {
    reference.close();
  }
}
