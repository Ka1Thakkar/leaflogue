import type { WorkMedium } from "@leaflogue/contracts";

export function isBookMedium(medium: WorkMedium | undefined): boolean {
  return medium === undefined || medium === "book";
}

export function requireBookSnapshot(row: {
  medium?: WorkMedium;
  releaseYear?: number;
  details?: object;
}): void {
  if (!isBookMedium(row.medium) || row.releaseYear !== undefined ||
      (row.details !== undefined && Object.keys(row.details).length > 0)) {
    throw new Error("Multimedia sync requires the coordinated backend and client upgrade");
  }
}
