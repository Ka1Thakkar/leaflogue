import { useState, useSyncExternalStore } from "react";
import type { CatalogAlbumListing, TracksAdded, Work, WorkId } from "@leaflogue/contracts";
import { InlineError } from "./shared";
import styles from "./knowledge.module.css";
import sheet from "./work.module.css";

/*
 * An album's songs from MusicBrainz. Adds are remembered by album so its page
 * can say how one went even when it began elsewhere: adding an album from
 * the lookup starts it while the add dialog closes.
 */

type Fetch = { readonly state: "adding" } | { readonly state: "done"; readonly result: TracksAdded } | { readonly state: "failed" } | { readonly state: "not-found" };
const fetches = new Map<WorkId, Fetch>();
const listeners = new Set<() => void>();
const announce = () => { for (const listener of listeners) listener(); };
const settle = (albumId: WorkId, fetch: Fetch) => { fetches.set(albumId, fetch); announce(); };

export const canAddSongsOnline = () => window.leaflogue.catalog?.findAlbums !== undefined && window.leaflogue.catalog.addTracks !== undefined;

/** Add the songs a release lists that the album lacks. */
export function addSongsFromMusicBrainz(albumId: WorkId, releaseId: string): Promise<void> {
  const catalog = window.leaflogue.catalog;
  if (!catalog?.addTracks) return Promise.resolve();
  settle(albumId, { state: "adding" });
  return catalog.addTracks({ albumId, releaseId }).then((result) => settle(albumId, { state: "done", result }), () => settle(albumId, { state: "failed" }));
}

const fold = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase();

/** The release most likely to be this album: the same title (and year, when known), else MusicBrainz's best match. */
export function likelyRelease(album: Pick<Work, "title" | "releaseYear">, releases: readonly CatalogAlbumListing[]): CatalogAlbumListing | undefined {
  const titled = releases.filter((release) => fold(release.title) === fold(album.title));
  return titled.find((release) => album.releaseYear === undefined || release.year === album.releaseYear) ?? titled[0];
}

/** Find a just-added album on MusicBrainz and add its songs, without asking which release: the album page says how it went. */
export async function addSongsForAlbum(album: Work): Promise<void> {
  const catalog = window.leaflogue.catalog;
  if (!catalog?.findAlbums) return;
  settle(album.id, { state: "adding" });
  try {
    const release = likelyRelease(album, await catalog.findAlbums(album.title, album.authors[0]));
    if (!release) { settle(album.id, { state: "not-found" }); return; }
    await addSongsFromMusicBrainz(album.id, release.releaseId);
  } catch {
    settle(album.id, { state: "failed" });
  }
}

export function useSongFetch(albumId: WorkId): Fetch | undefined {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => fetches.get(albumId));
}

/** What an add from MusicBrainz did, in plain words. */
export function SongFetchStatus({ fetch }: { readonly fetch: Fetch | undefined }) {
  if (!fetch) return null;
  if (fetch.state === "failed") return <InlineError>The songs couldn&apos;t be added from MusicBrainz just now. Try again with Add from MusicBrainz.</InlineError>;
  if (fetch.state === "not-found") return <p className="ll-muted" role="status">MusicBrainz has no album by that title. Try Add from MusicBrainz with another spelling.</p>;
  if (fetch.state === "adding") return <p className="ll-muted" role="status">Adding songs from MusicBrainz…</p>;
  const { added, kept } = fetch.result;
  const text = added === 0
    ? kept > 0 ? "No new songs on MusicBrainz. This album has every one listed there." : "MusicBrainz lists no songs for that release."
    : `Added ${added.toLocaleString()} song${added === 1 ? "" : "s"} from MusicBrainz.${kept > 0 ? ` ${kept.toLocaleString()} ${kept === 1 ? "was" : "were"} already here.` : ""}`;
  return <p className="ll-muted" role="status">{text}</p>;
}

/**
 * Find the album on MusicBrainz by title and artist, let the reader choose
 * the release (editions differ in their songs), then add its songs.
 */
export function MusicBrainzSongsForm({ album, onClose }: { readonly album: Work; readonly onClose: () => void }) {
  const [title, setTitle] = useState(album.title);
  const [artist, setArtist] = useState(album.authors[0] ?? "");
  const [searching, setSearching] = useState(false);
  const [releases, setReleases] = useState<readonly CatalogAlbumListing[]>();
  const [chosen, setChosen] = useState<string>();
  const [error, setError] = useState("");
  const reset = () => { setReleases(undefined); setChosen(undefined); };

  async function find() {
    const catalog = window.leaflogue.catalog;
    if (!catalog?.findAlbums || !title.trim()) return;
    setSearching(true); setError(""); reset();
    try {
      const found = await catalog.findAlbums(title.trim(), artist.trim() || undefined);
      setReleases(found);
      setChosen(likelyRelease({ title: title.trim(), releaseYear: album.releaseYear }, found)?.releaseId);
    } catch {
      setError("MusicBrainz is unavailable right now. Try again shortly.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <form className={styles.form} aria-label="Find the album on MusicBrainz" onSubmit={(event) => {
      event.preventDefault();
      if (chosen === undefined) { void find(); return; }
      void addSongsFromMusicBrainz(album.id, chosen);
      onClose();
    }}>
      <div className={styles.formColumns}>
        <label className="ll-label">Album title
          <input type="search" className="ll-field" autoFocus maxLength={300} autoComplete="off" value={title} onChange={(event) => { setTitle(event.target.value); reset(); }} />
        </label>
        <label className="ll-label">Artist
          <input type="search" className="ll-field" maxLength={300} autoComplete="off" value={artist} onChange={(event) => { setArtist(event.target.value); reset(); }} />
        </label>
      </div>
      <p className="ll-muted">Leaflogue sends only this title and artist to MusicBrainz. Your library and notes are not sent. Songs you already have are kept as they are.</p>
      {releases && (
        <fieldset className={sheet.matches} disabled={searching}>
          <legend className="ll-label">Which release is it?</legend>
          {releases.map((release) => (
            <label key={release.releaseId}>
              <input type="radio" name="musicbrainz-release" value={release.releaseId} checked={chosen === release.releaseId} onChange={() => setChosen(release.releaseId)} />
              <span>
                <b>{release.title}</b>
                <small>{[release.artist, release.year, release.edition, release.trackCount !== undefined ? `${release.trackCount} tracks` : undefined].filter(Boolean).join(" · ")}</small>
              </span>
            </label>
          ))}
          {releases.length === 0 && <p className="ll-muted">MusicBrainz has no album by that title. Try another spelling, or leave the artist out.</p>}
        </fieldset>
      )}
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        {chosen === undefined
          ? <button className="ll-button" disabled={searching || !title.trim()}>{searching ? "Looking…" : "Find on MusicBrainz"}</button>
          : <button className="ll-button">Add songs</button>}
        <button type="button" className="ll-button-secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
