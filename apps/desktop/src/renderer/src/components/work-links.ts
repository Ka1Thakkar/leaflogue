import type { WorkId, WorkLink } from "@leaflogue/contracts";

/** Read the bounded relationship pages without silently dropping later tracks or episodes. */
export async function listAllWorkLinks(id: WorkId): Promise<WorkLink[]> {
  const links: WorkLink[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await window.leaflogue.works.listLinks(id, { limit: 200, offset });
    links.push(...page.items);
    if (!page.hasMore || page.items.length === 0) return links;
  }
}
