import { useState } from "react";
import { CATALOG_WORK_MEDIA, type CatalogWork, type CatalogWorkMedium, type Work, type WorkCredit } from "@leaflogue/contracts";
import { getWorkAdapter, workLabel } from "@leaflogue/domain";
import { CatalogLookup } from "./CatalogLookup";
import { addEpisodesFromTvmaze } from "./Episodes";
import { addSongsForAlbum, canAddSongsOnline } from "./album-songs";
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
  const [chosen, setChosen] = useState<CatalogWork>();
  // A show's episodes and an album's songs come with it unless the reader unticks it.
  const [withEpisodes, setWithEpisodes] = useState(true);
  const [withSongs, setWithSongs] = useState(true);
  const tvmazeId = medium === "show" && window.leaflogue.catalog?.addEpisodes ? chosen?.tvmazeId : undefined;
  const songsOnline = medium === "album" && chosen !== undefined && canAddSongsOnline();

  const name = (item: CatalogWork) => item.releaseYear ? `${item.title} (${item.releaseYear})` : item.title;
  return <>
    {canLookUp && <CatalogLookup
      search={async (query) => ({ items: (await catalog.searchWorks!(medium, query)).items })}
      formLabel={`Look up ${article} ${noun}`}
      label="Search online"
      placeholder="Title"
      privacy={`Search sends only what you type to Wikidata${medium === "show" ? ", and a chosen show's TVmaze ID to TVmaze if you add its episodes" : medium === "album" ? ", and a chosen album's title and artist to MusicBrainz if you add its songs" : ""}. Your library and notes are not sent.`}
      searchLabel="Search"
      resultsLabel="Lookup results"
      failure="Search is unavailable right now. Try again, or enter the details below."
      empty="Nothing found. Try another title, or enter the details below."
      choose="Choose one to fill in the details below, then check them."
      keyOf={(item) => item.providerId}
      chosen={chosen}
      onChoose={(item) => { setChosen(item); setWithEpisodes(true); setWithSongs(true); }}
      item={(item) => ({ label: `Use ${name(item)}`, body: <>
        <strong>{name(item)}</strong>
        {item.authors.length > 0 && <span>{item.authors.join(", ")}</span>}
        {item.cast && item.cast.length > 0 && <small>{item.cast.slice(0, 3).join(", ")}</small>}
      </> })}
    >
      {tvmazeId !== undefined && (
        <label className={styles.checkRow}>
          <input type="checkbox" checked={withEpisodes} onChange={(event) => setWithEpisodes(event.target.checked)} />
          <span>Also add its episodes from TVmaze</span>
        </label>
      )}
      {songsOnline && (
        <label className={styles.checkRow}>
          <input type="checkbox" checked={withSongs} onChange={(event) => setWithSongs(event.target.checked)} />
          <span>Also add its songs from MusicBrainz</span>
        </label>
      )}
    </CatalogLookup>}
    <WorkForm key={chosen?.providerId ?? "typed"} medium={medium} {...(chosen || preset ? { seed: withPreset(chosen ? seedFromCatalog(chosen, medium) : { title: "", authors: [] }, preset) } : {})} onClose={onClose}
      onSaved={(work) => {
        // The show's page says how adding its episodes went; the show itself is already saved.
        if (withEpisodes && tvmazeId !== undefined) void addEpisodesFromTvmaze(work.id, tvmazeId);
        if (withSongs && songsOnline) void addSongsForAlbum(work);
        onSaved(work);
      }} onBusyChange={onBusyChange} />
  </>;
}
