import { LIBRARY_SETTING_IDS, WORK_MEDIA, type DailyMediaSetting, type WorkMedium } from "@leaflogue/contracts";
import { normalizeDailyMedia } from "@leaflogue/domain";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "./sqlite-utils";

export function getDailyMedia(database: DatabaseSync): DailyMediaSetting {
  const row = database.prepare("SELECT value_json, revision FROM settings WHERE key = 'daily.media'").get() as
    { value_json: string; revision: number } | undefined;
  return row ? { media: normalizeDailyMedia(JSON.parse(row.value_json)), revision: row.revision } : { media: WORK_MEDIA, revision: 0 };
}

export function setDailyMedia(database: DatabaseSync, wanted: readonly WorkMedium[], expectedRevision: number): DailyMediaSetting {
  const media = normalizeDailyMedia(wanted);
  return writeTransaction(database, () => {
    const current = getDailyMedia(database);
    if (current.revision !== expectedRevision) throw new Error("Daily media selection changed elsewhere");
    if (current.media.length === media.length && media.every((medium, index) => medium === current.media[index])) return current;
    const now = Date.now();
    database.prepare(`INSERT INTO settings (id, key, value_json, created_at, updated_at) VALUES (?, 'daily.media', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, revision = settings.revision + 1`)
      .run(LIBRARY_SETTING_IDS["daily.media"], JSON.stringify(media), now, now);
    return { media, revision: current.revision + 1 };
  });
}
