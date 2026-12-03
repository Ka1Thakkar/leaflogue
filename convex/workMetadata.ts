import type { WorkMedium } from "@leaflogue/contracts";

/** A stored work's medium; rows written before multimedia have none and are books. */
export function mediumOf(work: { readonly medium?: WorkMedium }): WorkMedium {
  return work.medium ?? "book";
}

export function isBookMedium(medium: WorkMedium | undefined): boolean {
  return medium === undefined || medium === "book";
}

/** How a daily candidate records its work's medium: absent for a book, as on `books`. */
export function candidateMedium(medium: WorkMedium): Exclude<WorkMedium, "book"> | undefined {
  return medium === "book" ? undefined : medium;
}
