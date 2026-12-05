import type { WorkId, WorkLink } from "@leaflogue/contracts";
import { collectPages } from "./works-list";

/** Read the bounded relationship pages without silently dropping later tracks or episodes. */
export function listAllWorkLinks(id: WorkId): Promise<WorkLink[]> {
  return collectPages((page) => window.leaflogue.works.listLinks(id, page));
}
