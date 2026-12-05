import { LIBRARY_SETTING_IDS, WORK_MEDIA, type LibrarySettingKey, type LibrarySettingValues, type WorkMedium } from "@leaflogue/contracts";

/** The daily-media set in canonical medium order, so equal choices compare equal everywhere. */
export function normalizeDailyMedia(value: unknown): WorkMedium[] {
  if (!Array.isArray(value) || value.length > WORK_MEDIA.length || new Set(value).size !== value.length ||
      !value.every((medium: unknown) => WORK_MEDIA.some((candidate) => candidate === medium))) throw new Error("Daily media selection is invalid");
  return WORK_MEDIA.filter((medium) => value.includes(medium));
}

const NORMALIZERS: { readonly [K in LibrarySettingKey]: (value: unknown) => LibrarySettingValues[K] } = {
  "daily.media": normalizeDailyMedia,
};

export function isLibrarySettingKey(key: unknown): key is LibrarySettingKey {
  return typeof key === "string" && Object.hasOwn(LIBRARY_SETTING_IDS, key);
}

/** One validator for every store: an unknown key, a foreign identity or a malformed value is refused. */
export function normalizeLibrarySetting<K extends LibrarySettingKey>(key: K, id: string, value: unknown): LibrarySettingValues[K] {
  if (!isLibrarySettingKey(key) || LIBRARY_SETTING_IDS[key] !== id) throw new Error("Library setting is invalid");
  return NORMALIZERS[key](value);
}
