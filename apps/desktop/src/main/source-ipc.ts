import { isUuid, SOURCE_LIMITS, type NewWorkReference, type RemoveWorkReference, type RemoveWorkSource, type SaveWorkSource, type SaveWorkSourceText, type SourceFormat, type WorkId, type WorkReferenceId } from "@leaflogue/contracts";
import { detectSourceFormat, parseSource } from "@leaflogue/domain";

/**
 * Checks for lyrics, transcript and reference requests arriving from the
 * renderer. Storage applies the same domain rules again; these refuse a
 * malformed request before it reaches the library or the file system.
 */

const plainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function only(value: unknown, allowed: readonly string[], message: string): Record<string, unknown> {
  if (!plainObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw new Error(message);
  return value;
}

export function validateSourceWorkId(value: unknown): WorkId {
  if (typeof value !== "string" || !isUuid(value)) throw new Error("Source request is invalid");
  return value as WorkId;
}

/** Null adds a work's first source; a number replaces the one read at that revision. */
export function validateSourceRevision(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error("Source request is invalid");
  return value;
}

/** Pasted text, bounded before any parsing happens. */
export function validateSaveWorkSourceText(value: unknown): SaveWorkSourceText {
  const input = only(value, ["workId", "text", "expectedRevision"], "Source request is invalid");
  if (typeof input.text !== "string" || Buffer.byteLength(input.text, "utf8") > SOURCE_LIMITS.inputBytes) throw new Error("That text is too long to keep");
  return { workId: validateSourceWorkId(input.workId), text: input.text, expectedRevision: validateSourceRevision(input.expectedRevision) };
}

export function validateRemoveWorkSource(value: unknown): RemoveWorkSource {
  const input = only(value, ["workId", "expectedRevision"], "Source request is invalid");
  const expectedRevision = validateSourceRevision(input.expectedRevision);
  if (expectedRevision === null) throw new Error("Source request is invalid");
  return { workId: validateSourceWorkId(input.workId), expectedRevision };
}

export function validateNewWorkReference(value: unknown): NewWorkReference {
  const input = only(value, ["workId", "title", "url"], "Reference request is invalid");
  if (typeof input.url !== "string" || (input.title !== undefined && typeof input.title !== "string")) throw new Error("Reference request is invalid");
  return { workId: validateSourceWorkId(input.workId), title: input.title ?? "", url: input.url };
}

export function validateRemoveWorkReference(value: unknown): RemoveWorkReference {
  const input = only(value, ["id", "workId"], "Reference request is invalid");
  if (typeof input.id !== "string" || !isUuid(input.id)) throw new Error("Reference request is invalid");
  return { id: input.id as WorkReferenceId, workId: validateSourceWorkId(input.workId) };
}

/**
 * Text from a file or a paste, read in the format its name or shape gives,
 * within what the work's medium accepts. One pipeline for both, so a pasted
 * .lrc keeps its timestamps exactly as an imported one does.
 */
export function sourceFromText(input: { readonly workId: WorkId; readonly text: string; readonly expectedRevision: number | null; readonly fileName?: string }, accepted: readonly SourceFormat[]): SaveWorkSource {
  if (accepted.length === 0) throw new Error("This kind of work keeps no lyrics or transcript");
  const format = detectSourceFormat(input.text, accepted, input.fileName);
  return {
    workId: input.workId,
    format,
    cues: parseSource(input.text, format),
    expectedRevision: input.expectedRevision,
    ...(input.fileName ? { name: input.fileName } : {}),
  };
}
