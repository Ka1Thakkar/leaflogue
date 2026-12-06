import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { InlineError } from "./shared";
import styles from "./knowledge.module.css";

/** Queries are short: a title, an author, an ISBN. */
const MAX_QUERY_BYTES = 200;
/** Long enough to skip the keystrokes of a word being typed, short enough to feel live. */
const DEBOUNCE_MS = 400;
const MIN_QUERY = 2;

export interface CatalogFindings<T> {
  readonly items: readonly T[];
  /** Where the results came from, when the catalogue says: "Google Books". */
  readonly source?: string;
}

/**
 * One online lookup for every medium: it searches as you type (after a short
 * pause, never mid-composition), or at once on Enter, drops replies that
 * arrive after the query changed, and lists what it found to choose from.
 * Each medium supplies only its catalogue call and how a result reads.
 */
export function CatalogLookup<T>({
  search, label, placeholder, privacy, formLabel, resultsLabel, searchLabel, failure, empty, choose,
  keyOf, chosen, onChoose, item, disabled = false, autoFocus = true, children,
}: {
  readonly search: (query: string) => Promise<CatalogFindings<T>>;
  readonly label: string;
  readonly placeholder: string;
  /** What the lookup sends where, said plainly. */
  readonly privacy: string;
  readonly formLabel: string;
  readonly resultsLabel: string;
  /** The button's words, e.g. "Search books". */
  readonly searchLabel: string;
  readonly failure: string;
  readonly empty: string;
  readonly choose: string;
  readonly keyOf: (item: T) => string;
  readonly chosen?: T | undefined;
  readonly onChoose: (item: T) => void;
  /** A result's own lines, inside its button, and a name for it when those lines don't make one. */
  readonly item: (item: T) => { readonly label?: string; readonly body: ReactNode };
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
  /** Anything more the lookup offers once something is chosen, such as a show's episodes. */
  readonly children?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<CatalogFindings<T>>();
  const [composing, setComposing] = useState(false);
  const request = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestSearch = useRef(search);
  useEffect(() => { latestSearch.current = search; });

  const stop = useCallback(() => { request.current++; clearTimeout(debounce.current); }, []);
  const run = useCallback(async (value: string, token: number) => {
    if (!value.trim()) return;
    if (new TextEncoder().encode(value).byteLength > MAX_QUERY_BYTES) { setError(`Keep the search to ${MAX_QUERY_BYTES} bytes or fewer.`); return; }
    setSearching(true); setError(""); setResults(undefined);
    try {
      const found = await latestSearch.current(value.trim());
      if (token === request.current) setResults(found);
    } catch {
      if (token === request.current) setError(failure);
    } finally { if (token === request.current) setSearching(false); }
  }, [failure]);

  useEffect(() => {
    const token = ++request.current;
    if (!disabled && !composing && query.trim().length >= MIN_QUERY) {
      debounce.current = setTimeout(() => { void run(query, token); }, DEBOUNCE_MS);
    }
    return stop;
  }, [query, disabled, composing, run, stop]);

  return (
    <form className={styles.form} aria-label={formLabel} onSubmit={(event) => {
      event.preventDefault();
      if (composing || disabled) return;
      clearTimeout(debounce.current);
      // What the field holds now, even if a change hasn't reached state yet.
      void run(String(new FormData(event.currentTarget).get("query") ?? query), ++request.current);
    }}>
      <label className="ll-label">{label}
        <input type="search" className="ll-field" placeholder={placeholder} autoFocus={autoFocus} name="query" autoComplete="off" maxLength={MAX_QUERY_BYTES} value={query} disabled={disabled}
          onChange={(event) => { stop(); setQuery(event.target.value); setResults(undefined); setError(""); setSearching(false); }}
          onCompositionStart={() => { stop(); setComposing(true); }}
          onCompositionEnd={() => setComposing(false)} />
      </label>
      <p className="ll-muted">{privacy}</p>
      <button className="ll-button-secondary" disabled={searching || !query.trim() || disabled}>{searching ? "Searching…" : searchLabel}</button>
      {searching && <p role="status" className="ll-muted">Searching…</p>}
      <InlineError>{error}</InlineError>
      {results && <div aria-live="polite">
        <p className="ll-muted">{[results.source, results.items.length ? choose : empty].filter(Boolean).join(" · ")}</p>
        <ul className={styles.catalogResults} aria-label={resultsLabel}>
          {results.items.map((result) => {
            const { label: name, body } = item(result);
            return <li key={keyOf(result)}>
              <button type="button" aria-label={name} disabled={disabled} aria-pressed={chosen !== undefined && keyOf(chosen) === keyOf(result)} onClick={() => onChoose(result)}>
                {body}
              </button>
            </li>;
          })}
        </ul>
      </div>}
      {children}
    </form>
  );
}
