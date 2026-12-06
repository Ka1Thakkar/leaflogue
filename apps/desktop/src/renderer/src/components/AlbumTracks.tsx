import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Select, SelectItem } from "@leaflogue/ui";
import type { Work, WorkLink } from "@leaflogue/contracts";
import { normalizeWorkMetadata } from "@leaflogue/domain";
import { href } from "../router";
import { Dialog, InlineError } from "./shared";
import { Download, Pencil, Plus, X } from "./icons";
import { canAddSongsOnline, MusicBrainzSongsForm, SongFetchStatus, useSongFetch } from "./album-songs";
import { scheduleDelete } from "./undo";
import { formatDuration } from "./WorkForm";
import { listAllWorks } from "./works-list";
import { useContainedWorks } from "./contained-works";
import { useContainedSearch } from "./contained-search";
import styles from "./knowledge.module.css";
import sheet from "./work.module.css";

export type Track = { link: WorkLink; work: Work };
const ordered = (a: Track, b: Track) => (a.link.disc ?? 1) - (b.link.disc ?? 1) || (a.link.position ?? Infinity) - (b.link.position ?? Infinity) || a.work.title.localeCompare(b.work.title);

/**
 * An album's songs in disc and track order, re-read on demand. Shared by the
 * work page's Tracks panel and the side panel. `error` covers both reading
 * the list and the panel's own changes; reloading clears it.
 */
export function useAlbumTracks(album: Work) {
  const { entries, failed, reload } = useContainedWorks(album);
  const tracks = useMemo(() => (entries ? [...entries].sort(ordered) : undefined), [entries]);
  const [actionError, setError] = useState("");
  const error = actionError || (failed ? "The tracklist couldn't be loaded. Try again." : "");
  return { tracks, error, setError, reload: () => { setError(""); reload(); } };
}

/** The numbered tracklist; `actions` adds a track's controls where it can be edited. */
export function TrackList({ tracks, actions }: { readonly tracks: readonly Track[]; readonly actions?: (track: Track) => ReactNode }) {
  const discs = new Set(tracks.map(track => track.link.disc ?? 1)).size;
  return <ol className={`${sheet.episodes} ${sheet.tracks}`}>
    {tracks.map(track => {
      const duration = "durationSeconds" in track.work.details ? track.work.details.durationSeconds : undefined;
      return <li key={track.link.id}>
        <a href={href.page(track.work)}>
          {/* The disc only matters when there is more than one. */}
          <span className={sheet.episodeNumber}>{discs > 1 ? `${track.link.disc ?? 1}.` : ""}{track.link.position ?? "–"}</span>
          <b>{track.work.title}</b>
          {duration !== undefined && <small>{formatDuration(duration, "recording")}</small>}
        </a>
        {actions?.(track)}
      </li>;
    })}
  </ol>;
}

/** An album's tracklist. `readOnly` where tracks can't be changed here: only the songs kept show. */
export function AlbumTracks({ album, readOnly = false }: { readonly album: Work; readonly readOnly?: boolean }) {
  const { tracks, error, setError, reload } = useAlbumTracks(album);
  const editable = !album.archived && !readOnly;
  /** Tracks taken off the album but still inside their Undo. */
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const fetch = useSongFetch(album.id);
  const search = useContainedSearch(tracks, "songs");
  // Songs added from MusicBrainz appear once they are in.
  useEffect(() => { if (fetch?.state === "done") reload(); }, [fetch]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = tracks?.at(-1)?.link;
  const next = { disc: last?.disc ?? 1, position: (last?.position ?? 0) + 1 };
  if (readOnly && !error && tracks?.length === 0) return null;
  return <section className={`ui-panel ${sheet.panel}`} aria-labelledby="album-tracks-heading">
    <div className={sheet.panelHead}>
      <h2 id="album-tracks-heading" className="ui-label">Tracks</h2>
      {editable && <div className={sheet.panelActions}>
        {canAddSongsOnline() && <Dialog label="Add from MusicBrainz" title={`Add the songs of ${album.title} from MusicBrainz`} icon={Download} secondary disabled={fetch?.state === "adding"}>
          {close => <MusicBrainzSongsForm album={album} onClose={close} />}
        </Dialog>}
        <Dialog label="Add song" title={`Add a song to ${album.title}`} icon={Plus} secondary>
          {close => <TrackForm album={album} next={next} tracks={tracks ?? []} onSaved={() => { reload(); close(); }} />}
        </Dialog>
      </div>}
    </div>
    {editable && <SongFetchStatus fetch={fetch} />}
    <InlineError>{error}</InlineError>
    {error && <button type="button" className="ll-button-secondary" onClick={reload}>Retry tracklist</button>}
    {editable && tracks?.length === 0 && <p className="ll-muted">Add a new song or choose one already in your library. Removing a track here keeps the song and its writing.</p>}
    {search.field}
    {search.empty}
    <TrackList tracks={(search.matching ?? []).filter((track) => !removing.has(track.link.id))} actions={!editable ? undefined : track => <div className={sheet.trackActions}>
      <Dialog label={`Edit track number for ${track.work.title}`} title={`Disc and track number for ${track.work.title}`} icon={Pencil} iconOnly>
        {close => <TrackForm album={album} track={track} next={next} tracks={tracks ?? []} onSaved={() => { reload(); close(); }} />}
      </Dialog>
      <button type="button" className="ll-icon-button" aria-label={`Remove ${track.work.title} from album`} title="Remove from album" onClick={() => {
        setError("");
        // The song stays in the library, with its quotes and reflections; only the album's link goes.
        scheduleDelete({
          message: `${track.work.title} removed from ${album.title}`,
          hide: () => setRemoving((current) => new Set([...current, track.link.id])),
          restore: () => setRemoving((current) => new Set([...current].filter((id) => id !== track.link.id))),
          commit: async () => { await window.leaflogue.works.deleteLink({ id: track.link.id, expectedRevision: track.link.revision }); reload(); },
          failed: "That track changed elsewhere, so it wasn't removed.",
        });
      }}><X size={16} aria-hidden="true" /></button>
    </div>} />
  </section>;
}

function TrackForm({ album, track, next, tracks, onSaved }: {
  readonly album: Work; readonly track?: Track; readonly next: { disc: number; position: number };
  readonly tracks: readonly Track[]; readonly onSaved: () => void;
}) {
  const [mode, setMode] = useState("new");
  const [songs, setSongs] = useState<Work[]>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (mode !== "existing") return;
    let active = true;
    void listAllWorks(false, "recording").then(items => { if (active) setSongs(items.filter(work => !tracks.some(row => row.work.id === work.id))); }, () => { if (active) setError("Songs couldn't be loaded. Choose New song or reopen this dialog to retry."); });
    return () => { active = false; };
  }, [mode, tracks]);
  return <form className={styles.form} onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const disc = Number(data.get("disc"));
    const position = Number(data.get("position"));
    if (![disc, position].every(value => Number.isSafeInteger(value) && value >= 1 && value <= 100000)) { setError("Disc and track must be whole numbers from 1 to 100000."); return; }
    setPending(true); setError("");
    try {
      if (track) await window.leaflogue.works.updateLink({ kind: "contains", fromWorkId: album.id, toWorkId: track.work.id, id: track.link.id, expectedRevision: track.link.revision, disc, position });
      else if (mode === "existing") {
        const song = songs?.find(item => item.id === data.get("song"));
        if (!song) throw new Error("Select a song");
        await window.leaflogue.works.createLink({ kind: "contains", fromWorkId: album.id, toWorkId: song.id, disc, position });
      } else {
        const work = normalizeWorkMetadata({ medium: "recording", title: String(data.get("title") ?? ""), authors: album.authors, ...(album.coverUrl ? { coverUrl: album.coverUrl } : {}) });
        await window.leaflogue.works.createContained({ parentId: album.id, work, disc, position });
      }
      onSaved();
    } catch { setError("The track couldn't be saved. Check the title or selection, then reload if the album changed elsewhere."); setPending(false); }
  }}>
    <fieldset disabled={pending} className={styles.fields}>
      {!track && <>
        <label className="ll-label">Song source<Select className="ll-field" aria-label="Song source" value={mode} onValueChange={value => { setMode(value); setError(""); }}><SelectItem value="new">New song</SelectItem><SelectItem value="existing">From library</SelectItem></Select></label>
        {mode === "new" ? <label className="ll-label">Title<input className="ll-field" name="title" required maxLength={1000} /></label> : <label className="ll-label">Song<Select className="ll-field" aria-label="Song" name="song" required disabled={!songs?.length} placeholder={songs === undefined ? "Loading songs…" : songs.length ? "Choose a song" : "No other songs in your library"}>{songs?.map(song => <SelectItem key={song.id} value={song.id}>{song.title} · {song.authors.join(", ")}</SelectItem>)}</Select></label>}
      </>}
      <div className={styles.formColumns}>
        <label className="ll-label">Disc<input className="ll-field" name="disc" type="number" min="1" max="100000" required defaultValue={track?.link.disc ?? next.disc} /></label>
        <label className="ll-label">Track<input className="ll-field" name="position" type="number" min="1" max="100000" required defaultValue={track?.link.position ?? next.position} /></label>
      </div>
    </fieldset>
    <InlineError>{error}</InlineError>
    <button className="ll-button" disabled={pending || (!track && mode === "existing" && !songs?.length)}>{pending ? "Saving…" : track ? "Save track" : "Add song"}</button>
  </form>;
}
