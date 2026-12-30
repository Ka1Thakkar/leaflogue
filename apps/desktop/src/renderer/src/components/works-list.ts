import type { BookId, Work, WorkMedium } from "@leaflogue/contracts";

const PAGE_SIZE = 200;

/** Every item of a bounded list, read page by page until the host says there are no more. */
export async function collectPages<T>(read: (page: { readonly limit: number; readonly offset: number }) => Promise<{ readonly items: readonly T[]; readonly hasMore: boolean }>): Promise<T[]> {
  const items: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await read({ limit: PAGE_SIZE, offset });
    items.push(...page.items);
    if (!page.hasMore || page.items.length === 0) return items;
  }
}

/** Every work in the library: one call where the host has one, else paged through the bounded list. */
export async function listAllWorks(includeArchived = false, medium?: WorkMedium): Promise<Work[]> {
  const bridge = window.leaflogue.works;
  const query = { ...(includeArchived ? { includeArchived: true } : {}), ...(medium ? { medium } : {}) };
  if (bridge.listAll) return [...await bridge.listAll(query)];
  return collectPages((page) => bridge.list({ ...query, ...page }));
}

/** A book's title, without its quotes where the host can say. Undefined when the book isn't there. */
export async function bookTitle(id: BookId): Promise<string | undefined> {
  const [work] = await window.leaflogue.works?.getMany?.([id]).catch(() => []) ?? [];
  return work?.title ?? (await window.leaflogue.library.getBookContents(id).catch(() => undefined))?.book.title;
}
