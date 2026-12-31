import { findLibraryDuplicates, libraryStatistics, type LibraryOverview } from "@leaflogue/domain";
import type { LibraryClient } from "./client";
import { librarySnapshot } from "./snapshot";

/** Statistics and duplicates worked out here, for a host that can't. Loaded when a page first asks for them. */
export async function computeOverview(client: LibraryClient): Promise<LibraryOverview> {
  const document = await librarySnapshot(client);
  return { statistics: libraryStatistics(document), duplicates: findLibraryDuplicates(document) };
}
