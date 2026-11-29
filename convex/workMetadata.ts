import { includesSyncedWorkFields } from "@leaflogue/domain";
import type { WorkMedium } from "@leaflogue/contracts";

export function isBookMedium(medium: WorkMedium | undefined): boolean {
  return medium === undefined || medium === "book";
}

export function requireBookSnapshot(row: {
  medium?: WorkMedium;
  releaseYear?: number;
  details?: object;
}): void {
  if (includesSyncedWorkFields(row.medium, row.releaseYear, row.details ?? {})) {
    throw new Error("Multimedia sync requires the coordinated backend and client upgrade");
  }
}
