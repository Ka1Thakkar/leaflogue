import { useMemo, useState } from "react";
import { containedPlace } from "@leaflogue/domain";
import type { ContainedEntry } from "./contained-works";
import sheet from "./work.module.css";

/** Lists shorter than this are read at a glance; longer ones get a search. */
const SEARCH_FROM = 8;

const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/[\s·.]+/gu, "");

/** Whether an episode or song matches what the reader typed: its title, or its place ("S2E5", "Track 3"). */
export function matchesContained(entry: ContainedEntry, query: string): boolean {
  const needle = fold(query);
  return !needle || fold(entry.work.title).includes(needle) || fold(containedPlace(entry.link) ?? "").includes(needle);
}

/**
 * A search over a show's episodes or an album's songs, shown once the list is
 * long enough to need one. `field` goes above the list; `matching` replaces it.
 */
export function useContainedSearch<T extends ContainedEntry>(entries: readonly T[] | undefined, noun: "episodes" | "songs") {
  const [query, setQuery] = useState("");
  const searchable = (entries?.length ?? 0) >= SEARCH_FROM;
  const matching = useMemo(() => (searchable && query ? entries?.filter((entry) => matchesContained(entry, query)) : entries), [entries, query, searchable]);
  const field = searchable ? (
    <input type="search" className={`ll-field ${sheet.listSearch}`} aria-label={`Search ${noun}`} placeholder={noun === "episodes" ? "Search episodes, or S2E5…" : "Search songs…"}
      autoComplete="off" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} />
  ) : null;
  const empty = searchable && query && matching?.length === 0 ? <p className="ll-muted" role="status">No {noun} match “{query}”.</p> : null;
  return { matching, field, empty };
}
