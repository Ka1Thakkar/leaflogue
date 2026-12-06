/**
 * Input validation and sync policy shared by every library adapter (SQLite,
 * PostgreSQL and Convex), so they accept the same input and settle the same
 * conflicts the same way (ADR 0009: share policies, keep transactions apart).
 */

/** The most a note's Markdown may take, in UTF-8 bytes. */
export const MAX_NOTE_BYTES = 24 * 1024;

/** A version 1–8 UUID in either case. */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

/** A version 1–8 UUID in canonical lower case, as identities are stored and compared. */
export function isCanonicalUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value);
}

/** Trimmed text that must not be empty and must fit within `maximum` characters. */
export function requiredText(value: string, label: string, maximum: number): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${label} text is required`);
  if (normalized.length > maximum) throw new Error(`${label} text is too long`);
  return normalized;
}

/** A note's Markdown: required, and within both the character and the byte limit. */
export function requiredNote(value: string): string {
  const markdown = requiredText(value, "Note", 100_000);
  if (new TextEncoder().encode(markdown).byteLength > MAX_NOTE_BYTES) throw new Error("Note text is too long");
  return markdown;
}

/** An optional location: trimmed, and absent when blank. */
export function optionalText(value: string | undefined, maximum: number): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (normalized.length > maximum) throw new Error("Location is too long");
  return normalized || undefined;
}

export function requireRevision(revision: number, label: string): void {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error(`${label} revision is invalid`);
}

/**
 * True when the losing change is only older history from the same device as the
 * winner (ADR 0005): not a conflict, so its body needs no review.
 */
export function causallySuperseded(
  loserDeviceId: string | undefined,
  loserRevision: number | undefined,
  winnerDeviceId: string | undefined,
  winnerRevision: number | undefined,
): boolean {
  return Boolean(loserDeviceId && loserDeviceId === winnerDeviceId && loserRevision !== undefined &&
    winnerRevision !== undefined && loserRevision <= winnerRevision);
}
