import { useEffect } from "react";
import { MAX_APP_STATE_FILTERS, MAX_APP_STATE_TEXT, type AppStateSnapshot } from "@leaflogue/contracts";
import { parseRoute } from "./router";

/**
 * What the reader is looking at, gathered from the pages that are open: each
 * adds its part while it is shown (the work open on a page, the quote in
 * hand, the book in the side reader, a page's tab and search) and takes it
 * back when it closes. The Assistant reads it only when the reader allows.
 */
type Part = Partial<Omit<AppStateSnapshot, "page">>;
const parts = new Map<symbol, Part>();

const ROUTE_PAGES: Readonly<Record<string, string>> = { highlights: "writing", book: "work", work: "work" };
const short = (value: string) => value.length <= MAX_APP_STATE_TEXT ? value : `${value.slice(0, MAX_APP_STATE_TEXT - 1)}…`;

/** Adds this component's part of the reader's view while it is mounted and the part is given. */
export function useAppStateContribution(part: Part | undefined): void {
  const key = JSON.stringify(part ?? null);
  useEffect(() => {
    if (!part) return;
    const id = Symbol("app-state");
    parts.set(id, part);
    return () => { parts.delete(id); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- the part is compared by its content
}

/** The reader's view now: the route's page, then every open part, bounded to names and ids. */
export function currentAppState(hash = window.location.hash): AppStateSnapshot {
  const route = parseRoute(hash);
  const merged: Part = {};
  for (const part of parts.values()) Object.assign(merged, part);
  const filters = merged.filters
    ? Object.fromEntries(Object.entries(merged.filters).filter(([, value]) => value).slice(0, MAX_APP_STATE_FILTERS).map(([name, value]) => [name.slice(0, 40), short(value)]))
    : undefined;
  return {
    page: ROUTE_PAGES[route.name] ?? route.name,
    ...(merged.work ? { work: { ...merged.work, title: short(merged.work.title) } } : {}),
    ...(merged.quoteId ? { quoteId: merged.quoteId } : {}),
    ...(merged.reader ? { reader: { ...merged.reader, title: short(merged.reader.title), ...(merged.reader.chapter ? { chapter: short(merged.reader.chapter) } : {}) } } : {}),
    ...(filters && Object.keys(filters).length > 0 ? { filters } : {}),
  };
}
