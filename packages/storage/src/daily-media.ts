import { WORK_MEDIA, type DailyMediaSetting, type WorkMedium } from "@leaflogue/contracts";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "./sqlite-utils";

// Independent replicas must use the same outbox identity for this library-wide preference.
const SETTING_ID = "785ca8aa-f932-4861-8c2f-5c600575e904";

function orderedMedia(value: unknown): WorkMedium[] {
  if (!Array.isArray(value) || value.length > WORK_MEDIA.length || new Set(value).size !== value.length ||
      !value.every((medium: unknown) => WORK_MEDIA.some((candidate) => candidate === medium))) throw new Error("Daily media selection is invalid");
  return WORK_MEDIA.filter((medium) => value.includes(medium));
}

export function getDailyMedia(database: DatabaseSync): DailyMediaSetting {
  const row = database.prepare("SELECT value_json, revision FROM settings WHERE key = 'daily.media'").get() as
    { value_json: string; revision: number } | undefined;
  return row ? { media: orderedMedia(JSON.parse(row.value_json)), revision: row.revision } : { media: WORK_MEDIA, revision: 0 };
}

export function setDailyMedia(database: DatabaseSync, wanted: readonly WorkMedium[], expectedRevision: number): DailyMediaSetting {
  const media = orderedMedia(wanted);
  return writeTransaction(database, () => {
    const current = getDailyMedia(database);
    if (current.revision !== expectedRevision) throw new Error("Daily media selection changed elsewhere");
    if (current.media.length === media.length && media.every((medium, index) => medium === current.media[index])) return current;
    const now = Date.now();
    database.prepare(`INSERT INTO settings (id, key, value_json, created_at, updated_at) VALUES (?, 'daily.media', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, revision = settings.revision + 1`)
      .run(SETTING_ID, JSON.stringify(media), now, now);
    return { media, revision: current.revision + 1 };
  });
}
