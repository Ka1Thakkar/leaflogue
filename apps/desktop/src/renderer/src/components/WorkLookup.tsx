import { useRef, useState } from "react";
import { CATALOG_WORK_MEDIA, type CatalogWork, type CatalogWorkMedium, type CatalogWorkSearch, type Work, type WorkCredit } from "@leaflogue/contracts";
import { getWorkAdapter, workLabel } from "@leaflogue/domain";
import { InlineError } from "./shared";
import { addEpisodesFromTvmaze } from "./Episodes";
import { WorkForm, type EditableMedium, type WorkSeed } from "./WorkForm";
import styles from "./knowledge.module.css";

const lookupMedium = (medium: EditableMedium): medium is CatalogWorkMedium => (CATALOG_WORK_MEDIA as readonly string[]).includes(medium);

/** A lookup's findings, kept to the fields this medium's form has. */
export function seedFromCatalog(item: CatalogWork, medium: EditableMedium): WorkSeed {
  const adapter = getWorkAdapter(medium);
  const fields = new Set(adapter.detailFields.map(({ key }) => key));
  const castRole = adapter.creditRoles.find((role) => role === "Cast");
  const credits: WorkCredit[] = fields.has("credits") && castRole ? (item.cast ?? []).map((name) => ({ role: castRole, name })) : [];
  const details: Work["details"] = {
    ...(fields.has("durationSeconds") && item.durationSeconds !== undefined ? { durationSeconds: item.durationSeconds } : {}),
    ...(credits.length > 0 ? { credits } : {}),
  };
  return {
    title: item.title,
    authors: item.authors,
    ...(item.releaseYear !== undefined ? { releaseYear: item.releaseYear } : {}),
    ...(item.coverUrl ? { coverUrl: item.coverUrl } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

function withPreset(seed: WorkSeed, preset: Work["details"] | undefined): WorkSeed {
  return preset ? { ...seed, details: { ...seed.details, ...preset } as Work["details"] } : seed;
}

/**
 * A new film, show, album, song or game: look it up online to fill the form,
 * or type it in. The reader checks and saves what the lookup found.
 */
export function AddWorkForm({ medium, preset, onClose, onSaved, onBusyChange }: {
  readonly medium: EditableMedium;
  /** Details the entry point already decided, such as an anime's format. */
  readonly preset?: Work["details"];
  readonly onClose: () => void;
  readonly onSaved: (work: Work) => void;
  readonly onBusyChange: (busy: boolean) => void;
}) {
  const catalog = window.leaflogue.catalog;
  const canLookUp = catalog?.searchWorks !== undefined &&lookupMedium(medium);
  const noun = workLabel({ medium, details: preset ?? {} }).toLocaleLowerCase();
  const article = /^[aeiou]/u.test(noun) ? "an" : "a";
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<CatalogWorkSearch>();
  const [chosen, setChosen] = useState<CatalogWork>();
  // Off until the reader ticks it: a long show can have hundreds of episodes.
  const [withEpisodes, setWithEpisodes] = useState(false);
  const request = useRef(0);
  const tvmazeId = medium === "show" && window.leaflogue.catalog?.addEpisodes ? chosen?.tvmazeId : undefined;

  async function search(value: string) {
    if (!catalog?.searchWorks || !lookupMedium(medium) || !value.trim()) return;
    if (new TextEncoder().encode(value).byteLength > 200) { setError("Keep the search to 200 bytes or fewer."); return; }
    const token = ++request.current;
    setSearching(true); setError(""); setResults(undefined);
    try {
      const found = await catalog.searchWorks(medium, value.trim());
      if (token === request.current) setResults(found);
    } catch {
      if (token === request.current) setError("Lookup is unavailable right now. Try again, or enter the details below.");
    } finally { if (token === request.current) setSearching(false); }
  }

  const name = (item: CatalogWork) => item.releaseYear ? `${item.title} (${item.releaseYear})` : item.title;
  return <>
    {canLookUp && <form className={styles.form} aria-label={`Look up ${article} ${noun}`} onSubmit={(event) => { event.preventDefault(); void search(query); }}>
      <label className="ll-label">Look it up online
        <input type="search" className="ll-field" autoFocus name="query" placeholder="Title…" autoComplete="off" maxLength={200} value={query}
          onChange={(event) => { request.current++; setQuery(event.target.value); setSearching(false); setError(""); }} />
      </label>
      <p className="ll-muted">Lookup sends only what you type to Wikidata{medium === "show" ? ", and a chosen show's TVmaze ID to TVmaze if you add its episodes" : ""}. Your library and notes are not sent.</p>
      <button className="ll-button-secondary" disabled={searching || !query.trim()}>{searching ? "Looking…" : "Look up"}</button>
      <InlineError>{error}</InlineError>
      {results && <div aria-live="polite">
        <p className="ll-muted">{results.items.length ? "Choose one to fill in the details below, then check them." : "Nothing found. Try another title, or enter the details below."}</p>
        <ul className={styles.catalogResults} aria-label="Lookup results">
          {results.items.map((item) => <li key={item.providerId}>
            <button type="button" aria-label={`Use ${name(item)}`} aria-pressed={chosen?.providerId === item.providerId} onClick={() => { setChosen(item); setWithEpisodes(false); }}>
              <strong>{name(item)}</strong>
              {item.authors.length > 0 && <span>{item.authors.join(", ")}</span>}
              {item.cast && item.cast.length > 0 && <small>{item.cast.slice(0, 3).join(", ")}</small>}
            </button>
          </li>)}
        </ul>
      </div>}
      {tvmazeId !== undefined && (
        <label className={styles.checkRow}>
          <input type="checkbox" checked={withEpisodes} onChange={(event) => setWithEpisodes(event.target.checked)} />
          <span>Also add its episodes from TVmaze</span>
        </label>
      )}
    </form>}
    <WorkForm key={chosen?.providerId ?? "typed"} medium={medium} {...(chosen || preset ? { seed: withPreset(chosen ? seedFromCatalog(chosen, medium) : { title: "", authors: [] }, preset) } : {})} onClose={onClose}
      onSaved={(work) => {
        // The show's page says how adding its episodes went; the show itself is already saved.
        if (withEpisodes && tvmazeId !== undefined) void addEpisodesFromTvmaze(work.id, tvmazeId);
        onSaved(work);
      }} onBusyChange={onBusyChange} />
  </>;
}
