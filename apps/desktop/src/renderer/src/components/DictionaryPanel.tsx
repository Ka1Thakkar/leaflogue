import { useCallback, useEffect, useRef, useState } from "react";
import type { DictionaryResult } from "@leaflogue/contracts";
import { InlineError } from "./shared";
import styles from "./dictionary.module.css";

/** One word the offline dictionary can look up: letters, with apostrophes or hyphens inside, up to 60 characters. */
export function isDictionaryWord(text: string): boolean {
  return /^[\p{L}][\p{L}\p{M}'’-]{0,59}$/u.test(text);
}

export interface DictionaryTarget { readonly word: string; readonly requestId: number }

/** A single offline lookup pipeline for manual searches, selected words and synonyms. */
export function DictionaryPanel({ target, active }: { readonly target?: DictionaryTarget; readonly active: boolean }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<DictionaryResult>();
  const [recent, setRecent] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!active || target?.word) return; const frame = requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); }); return () => cancelAnimationFrame(frame); }, [active, target]);
  const lookup = window.leaflogue.system.lookupWord;
  const search = useCallback(async (word: string) => {
    const trimmed = word.trim();
    if (!lookup || !trimmed) return;
    const token = ++request.current;
    setQuery(trimmed); setPending(true); setError(""); setResult(undefined);
    try {
      const next = await lookup(trimmed);
      if (request.current !== token) return;
      setResult(next);
      setRecent(items => [next.word, ...items.filter(item => item !== next.word)].slice(0, 8));
    } catch { if (request.current === token) setError("This lookup couldn't be completed. Check the word and try again."); }
    finally { if (request.current === token) setPending(false); }
  }, [lookup]);
  useEffect(() => {
    if (target?.word) void search(target.word);
  }, [target, search]);
  useEffect(() => () => { ++request.current; }, []);
  const kinds = [...new Set(result?.definitions.map(entry => entry.partOfSpeech) ?? [])];
  return <div className={styles.panel}>
    <div className={styles.searchArea}>
      <form className={styles.search} onSubmit={event => { event.preventDefault(); void search(query); }}>
        <label className="sr-only" htmlFor="dictionary-word">Word or phrase</label>
        <input ref={input} id="dictionary-word" className="ll-field" value={query} maxLength={80} required autoComplete="off" spellCheck={false} placeholder="Look up a word or phrase…" onChange={event => setQuery(event.target.value)} />
        <button className="ll-button" disabled={!lookup || !query.trim()}>Define</button>
      </form>
      <p>English · Offline · WordNet 3.1</p>
    </div>
    <div className={styles.results} aria-live="polite" aria-busy={pending}>
      {!lookup && <p>The offline dictionary is available in the desktop app.</p>}
      {pending && <p role="status">Looking up “{query}”…</p>}
      {error && <div><InlineError>{error}</InlineError><button type="button" className="ll-button-secondary" onClick={() => void search(query)}>Retry lookup</button></div>}
      {result && <><h2>{result.word}</h2>{!result.definitions.length && <p>No entry found. Try the singular or base form, or check the spelling.</p>}
        {kinds.map(kind => <section key={kind} aria-label={`${kind} meanings`}><h3 className={styles.part}>{kind}</h3><ol>{result.definitions.filter(entry => entry.partOfSpeech === kind).map((entry, i) => <li key={i}><p>{entry.definition}</p>{entry.synonyms.length > 0 && <div className={styles.synonyms} aria-label="Related words">{entry.synonyms.filter(word => word !== result.word).map(word => <button type="button" key={word} onClick={() => void search(word)}>{word}</button>)}</div>}</li>)}</ol></section>)}
      </>}
      {!pending && !result && !error && lookup && <div className={styles.welcome}><h2>A word worth looking up</h2><p>Search above, or select a word while reading and choose Define. Your passage stays where it is.</p></div>}
      {recent.length > 0 && <section className={styles.recent} aria-label="Recent lookups"><h3>Recent lookups</h3><div>{recent.map(word => <button type="button" key={word} onClick={() => void search(word)}>{word}</button>)}</div></section>}
    </div>
    <p className={styles.credit}>Princeton WordNet · No AI or network requests · Recent lookups stay in this session.</p>
  </div>;
}
