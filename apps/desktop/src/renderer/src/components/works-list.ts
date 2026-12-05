import type { Work, WorkMedium } from "@leaflogue/contracts";

const WORKS_PAGE_SIZE = 200;

/** Every work in the library, paged through the bridge's bounded list. */
export async function listAllWorks(includeArchived = false, medium?: WorkMedium): Promise<Work[]> {
  const works: Work[] = [];
  for (let offset = 0; ; offset += WORKS_PAGE_SIZE) {
    const page = await window.leaflogue.works.list({ ...(includeArchived ? { includeArchived: true } : {}), ...(medium ? { medium } : {}), limit: WORKS_PAGE_SIZE, offset });
    works.push(...page.items);
    if (!page.hasMore || page.items.length === 0) return works;
  }
}
