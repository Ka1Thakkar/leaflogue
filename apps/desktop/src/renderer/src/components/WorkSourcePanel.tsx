import { useLibraryVersion } from "../library-changes";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { UNKEPT_SOURCE_REVISION, type CatalogSubtitleListing, type HighlightId, type QuoteLocation, type TextSourceKind, type Work, type WorkId, type WorkReference, type WorkSource, type WorkSourceView } from "@leaflogue/contracts";
import { describeQuoteLocation, findSourceCue, formatTimestamp, getWorkAdapter, quoteFromCues, textSourceKind } from "@leaflogue/domain";
import { ipcErrorMessage } from "../ipc-error";
import { scheduleDelete } from "./undo";
import { TrackList, useAlbumTracks } from "./AlbumTracks";
import { EpisodeList, useEpisodes } from "./Episodes";
import { useContainedSearch } from "./contained-search";
import { Download, Plus, Trash2, Upload, X } from "./icons";
import { keepOnlineSources } from "./online-sources";
import { HighlightForm } from "./PassageForms";
import { Dialog, Empty, InlineError, Loading } from "./shared";
import knowledge from "./knowledge.module.css";
import styles from "./source-panel.module.css";
import sheet from "./work.module.css";

/**
 * The side panel's first tab for a work that isn't a book: a song's lyrics,
 * an album's tracks, a film's or episode's transcript, a show's episodes or
 * a game's reference links. The work's adapter names the view; this file
 * holds one component per view, so no caller switches on the medium.
 */

/** A quote to show in its source: found by its time, or by its words when the source is untimed. */
export interface SourceTarget {
  readonly workId: WorkId;
  readonly highlightId: HighlightId;
  readonly text: string;
  readonly location?: QuoteLocation | undefined;
  readonly requestId: number;
}

interface ViewProps {
  readonly work: Work;
  readonly target?: SourceTarget | undefined;
  /** The tab is showing: only then does a target scroll, and lists re-read. */
  readonly active: boolean;
}

/** One view per kind of source; the reader keeps its own component for books. */
const VIEWS: Readonly<Record<Exclude<WorkSourceView, "reader">, ComponentType<ViewProps>>> = {
  lyrics: TextSourceView,
  transcript: TextSourceView,
  tracks: TracksView,
  episodes: EpisodesView,
  references: ReferencesView,
};

export function WorkSourcePanel(props: ViewProps) {
  const { view } = getWorkAdapter(props.work.medium).source;
  if (view === "reader") return null;
  const View = VIEWS[view];
  return <View {...props} />;
}

/** The words each text source uses; the adapter's label names the tab itself. */
const TEXT_COPY: Readonly<Record<TextSourceKind, { readonly empty: string; readonly hint: string; readonly paste: string; readonly noun: string }>> = {
  lyrics: {
    empty: "No lyrics yet",
    hint: "Import an .lrc or .txt file, or paste the words. Timed lyrics (.lrc) let a quote open at the line it came from.",
    paste: "Paste lyrics",
    noun: "lyrics",
  },
  transcript: {
    empty: "No transcript yet",
    hint: "Import subtitles (.srt or .vtt) or a .txt transcript, or paste one. Subtitles keep their times, so a quote opens at its moment.",
    paste: "Paste transcript",
    noun: "transcript",
  },
};

/** How long a found line stays lit: long enough for the eye to land on it. */
const FLASH_MS = 2_400;

type Selected = { readonly text: string; readonly location?: QuoteLocation | undefined };

/** Lyrics or a transcript: import, paste or remove it, find a quote's line, and keep a chosen line as a quote. */
function TextSourceView({ work, target, active }: ViewProps) {
  const version = useLibraryVersion();
  const kind = textSourceKind(work.medium)!;
  const copy = TEXT_COPY[kind];
  const sources = window.leaflogue.sources;
  // undefined while reading; null when the work has none yet.
  const [source, setSource] = useState<WorkSource | null>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [flash, setFlash] = useState<{ readonly index: number; readonly requestId: number }>();
  const [notFound, setNotFound] = useState(false);
  const [selected, setSelected] = useState<Selected>();
  const list = useRef<HTMLOListElement>(null);
  const handledTarget = useRef<number>(undefined);

  // Lyrics fetched to show, not kept: one request per work, shared by every re-read, so a library change
  // elsewhere neither asks online again nor leaves a re-read waiting on a request it cancelled.
  const onlineLyrics = useRef<{ readonly workId: WorkId; readonly request: Promise<WorkSource | undefined> }>(undefined);
  // Another work starts blank; a change from elsewhere re-reads in place, keeping the shown text and selection.
  useEffect(() => { setSource(undefined); setSelected(undefined); }, [work.id]);
  useEffect(() => {
    let current = true;
    if (!sources) return;
    sources.get(work.id).then(
      async (next) => {
        // Lyrics the reader chose not to keep are fetched again each time the tab opens.
        const catalog = window.leaflogue.catalog;
        if (!next && catalog?.findLyrics && work.medium === "recording" && !work.archived && !keepOnlineSources()) {
          const cached = onlineLyrics.current?.workId === work.id ? onlineLyrics.current : undefined;
          const request = cached?.request ?? catalog.findLyrics({ workId: work.id, expectedRevision: null, keep: false }).catch(() => undefined);
          onlineLyrics.current = { workId: work.id, request };
          const fetched = await request;
          if (current) setSource(fetched ?? null);
          return;
        }
        if (current) setSource(next ?? null);
      },
      () => { if (current) { setSource(null); setError(`The ${copy.noun} couldn't be read just now.`); } },
    );
    return () => { current = false; };
  }, [work.id, work.medium, work.archived, sources, copy.noun, version]);

  // A quote opened in context: find its line once the source is here and the tab is showing.
  useEffect(() => {
    if (!active || !target || !source || target.workId !== work.id || handledTarget.current === target.requestId) return;
    handledTarget.current = target.requestId;
    const index = findSourceCue(source.cues, target);
    setNotFound(index === undefined);
    if (index === undefined) return;
    setFlash({ index, requestId: target.requestId });
    list.current?.querySelector(`[data-cue="${index}"]`)?.scrollIntoView?.({ block: "center" });
  }, [active, target, source, work.id]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(undefined), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  if (!sources) return <Empty title={copy.empty}><p className="ll-muted">{((label) => `${label} ${label.endsWith("s") ? "are" : "is"} kept in the desktop app.`)(getWorkAdapter(work.medium).source.label)}</p></Empty>;
  if (source === undefined) return <Loading>Opening the {copy.noun}…</Loading>;

  async function run(action: () => Promise<WorkSource | null | undefined>, failure: string) {
    setPending(true);
    setError("");
    try {
      const next = await action();
      if (next !== undefined) { setSource(next); setSelected(undefined); setNotFound(false); }
    } catch (failed) {
      setError(ipcErrorMessage(failed, failure));
    } finally {
      setPending(false);
    }
  }
  // Text fetched but not kept has nothing stored to replace or remove.
  const kept = source !== null && source.revision !== UNKEPT_SOURCE_REVISION;
  const revision = kept ? source.revision : null;
  const importFile = () => run(() => sources.importFile(work.id, revision), `That file couldn't be read as ${copy.noun}.`);
  const catalog = window.leaflogue.catalog;
  const findLyrics = work.medium === "recording" && catalog?.findLyrics
    ? () => run(async () => {
      const found = await catalog.findLyrics!({ workId: work.id, expectedRevision: revision, keep: keepOnlineSources() });
      if (!found) throw new Error("LRCLIB has no lyrics for this song. Check its title and artist, or import or paste them.");
      return found;
    }, "Lyrics couldn't be found online just now. Try again shortly.")
    : undefined;
  const subtitles = (work.medium === "film" || work.medium === "episode") && catalog?.findSubtitles && catalog.saveSubtitles && (
    <Dialog label={source ? "Find other subtitles" : "Find subtitles"} title={`Find subtitles for ${work.title}`} secondary icon={Download}>
      {(close) => <SubtitlePicker work={work} onClose={close} onChoose={(fileId) => run(
        () => catalog.saveSubtitles!({ workId: work.id, fileId, expectedRevision: revision, keep: keepOnlineSources() }),
        "Those subtitles couldn't be downloaded. Try another, or try again shortly.",
      )} />}
    </Dialog>
  );
  const online = findLyrics
    ? <button type="button" className={source ? "ll-button-secondary" : "ll-button"} disabled={pending} onClick={() => void findLyrics()}><Download size={16} aria-hidden="true" />{pending ? "Looking…" : source ? "Find again online" : "Find online"}</button>
    : subtitles;
  // Your quotes stay; the text goes once its Undo has passed.
  const remove = () => {
    if (!source) return;
    const kept = source;
    scheduleDelete({
      message: `${copy.noun[0]!.toUpperCase()}${copy.noun.slice(1)} removed`,
      hide: () => { setSource(null); setSelected(undefined); },
      restore: () => setSource(kept),
      commit: async () => { await sources.remove({ workId: work.id, expectedRevision: kept.revision }); },
      failed: `The ${copy.noun} changed elsewhere, so it wasn't removed.`,
    });
  };
  const editable = !work.archived;
  const paste = editable && (
    <Dialog label={source ? "Paste instead" : copy.paste} title={copy.paste} secondary icon={source ? undefined : Plus}>
      {(close) => <PasteSource noun={copy.noun} onClose={close} onPaste={(text) => sources.saveText({ workId: work.id, text, expectedRevision: revision }).then((next) => { setSource(next); setSelected(undefined); })} />}
    </Dialog>
  );

  if (!source) {
    return <div className={styles.empty}>
      <Empty title={copy.empty}>
        <p className="ll-muted">{editable ? copy.hint : `Restore this ${getWorkAdapter(work.medium).label.toLowerCase()} to add its ${copy.noun}.`}</p>
        {editable && <div className={styles.actions}>
          {online}
          <button type="button" className={online ? "ll-button-secondary" : "ll-button"} disabled={pending} onClick={() => void importFile()}><Upload size={16} aria-hidden="true" />{pending && !online ? "Reading…" : "Import file"}</button>
          {paste}
        </div>}
      </Empty>
      <InlineError>{error}</InlineError>
    </div>;
  }

  /** The line a selection starts in, and its words without the times beside them. */
  const captureSelection = () => {
    const chosen = window.getSelection();
    const range = chosen && chosen.rangeCount > 0 && !chosen.isCollapsed ? chosen.getRangeAt(0) : undefined;
    const root = list.current;
    if (!range || !root || !root.contains(range.commonAncestorContainer)) { setSelected(undefined); return; }
    const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const cue = start?.closest("[data-cue]") ?? Array.from(root.querySelectorAll("[data-cue]")).find((line) => range.intersectsNode(line));
    const index = Number(cue?.getAttribute("data-cue"));
    const quote = Number.isSafeInteger(index) ? quoteFromCues(source.cues, index, chosen!.toString()) : undefined;
    setSelected(quote?.text ? quote : undefined);
  };

  return <div className={styles.text}>
    <div className={styles.toolbar}>
      <small className="ll-muted" data-source-name>{[source.name, source.timed ? "Timed" : "Untimed", kept ? undefined : "Not kept on this computer"].filter(Boolean).join(" · ")}</small>
      {editable && <>
        {online}
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={() => void importFile()}><Upload size={16} aria-hidden="true" />Replace from file</button>
        {paste}
        {kept && <button type="button" className="ll-icon-button" aria-label={`Remove ${copy.noun}`} title={`Remove ${copy.noun}`} disabled={pending} onClick={remove}><Trash2 size={16} aria-hidden="true" /></button>}
      </>}
    </div>
    <InlineError>{error}</InlineError>
    {notFound && <p role="status" className="ll-muted">This quote&apos;s line isn&apos;t in these {copy.noun}. Its time or words may differ.</p>}
    <ol ref={list} className={`${styles.cues} font-reader`} aria-label={getWorkAdapter(work.medium).source.label} onMouseUp={captureSelection} onKeyUp={captureSelection}>
      {source.cues.map((cue, index) => (
        <li key={index} data-cue={index} {...(flash?.index === index ? { "data-focused": "" } : {})}>
          {cue.start !== undefined && <time className={styles.time} dateTime={`PT${cue.start}S`}>{formatTimestamp(cue.start)}</time>}
          <span>{cue.speaker && <small className={styles.speaker}>{cue.speaker}</small>}{cue.text}</span>
        </li>
      ))}
    </ol>
    {editable && <div className={styles.keep} data-keep-quote>
      <p className={selected ? undefined : "ll-muted"}>
        {selected
          ? <>“{selected.text.length > 80 ? `${selected.text.slice(0, 80).trimEnd()}…` : selected.text}”{selected.location && <span className="ll-muted"> · {describeQuoteLocation(selected.location)}</span>}</>
          : `Select words in the ${copy.noun} to keep them as a quote.`}
      </p>
      <Dialog label="Keep as quote" title="Keep a quote" icon={Plus} disabled={!selected}>
        {(close) => <HighlightForm bookId={work.id} medium={work.medium} draft={selected ?? { text: "" }} onClose={close} onSaved={() => { window.getSelection()?.removeAllRanges(); setSelected(undefined); }} />}
      </Dialog>
    </div>}
  </div>;
}

/** Subtitles OpenSubtitles has for a film or episode, most downloaded first, to choose one from. */
function SubtitlePicker({ work, onClose, onChoose }: { readonly work: Work; readonly onClose: () => void; readonly onChoose: (fileId: number) => Promise<void> }) {
  const [listings, setListings] = useState<readonly CatalogSubtitleListing[]>();
  const [chosen, setChosen] = useState<number>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    window.leaflogue.catalog!.findSubtitles!(work.id).then(
      (found) => { if (active) { setListings(found); setChosen(found[0]?.fileId); } },
      (failed: unknown) => { if (active) { setListings([]); setError(ipcErrorMessage(failed, "OpenSubtitles is unavailable right now. Try again shortly.")); } },
    );
    return () => { active = false; };
  }, [work.id]);
  return <form className={knowledge.form} aria-label="Choose subtitles" onSubmit={(event) => {
    event.preventDefault();
    if (chosen === undefined) return;
    void onChoose(chosen);
    onClose();
  }}>
    <p className="ll-muted">Leaflogue sends this {work.medium === "episode" ? "episode's show, season and number" : "film's title and year"} to OpenSubtitles with your API key. Your library and notes are not sent. Each download counts toward your key&apos;s daily limit.</p>
    {listings === undefined && <Loading>Looking on OpenSubtitles…</Loading>}
    {listings && listings.length > 0 && <fieldset className={sheet.matches}>
      <legend className="ll-label">Which subtitles?</legend>
      {listings.map((listing) => <label key={listing.fileId}>
        <input type="radio" name="subtitles" checked={chosen === listing.fileId} onChange={() => setChosen(listing.fileId)} />
        <span><b>{listing.release}</b><small>{[listing.language.toUpperCase(), `${listing.downloads.toLocaleString()} downloads`, listing.hearingImpaired ? "Hearing impaired" : undefined].filter(Boolean).join(" · ")}</small></span>
      </label>)}
    </fieldset>}
    {listings?.length === 0 && !error && <p className="ll-muted">OpenSubtitles has no subtitles for this in your language. Import a file instead.</p>}
    <InlineError>{error}</InlineError>
    <div className={knowledge.actions}>
      <button className="ll-button" disabled={chosen === undefined}>Use these subtitles</button>
      <button type="button" className="ll-button-secondary" onClick={onClose}>Cancel</button>
    </div>
  </form>;
}

function PasteSource({ noun, onClose, onPaste }: { readonly noun: string; readonly onClose: () => void; readonly onPaste: (text: string) => Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <form className={knowledge.form} onSubmit={async (event) => {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text") ?? "");
    if (!text.trim()) { setError(`Paste the ${noun} first.`); return; }
    setPending(true);
    setError("");
    try { await onPaste(text); onClose(); }
    catch (failed) { setError(ipcErrorMessage(failed, `The ${noun} couldn't be kept. Check the text, then try again.`)); setPending(false); }
  }}>
    <label className="ll-label">
      {noun[0]!.toLocaleUpperCase() + noun.slice(1)}
      <textarea autoFocus className="ll-field" name="text" rows={12} required placeholder={"Plain lines, or timed lines like [01:02.50] or 00:01:02,500 --> 00:01:04,000"} />
    </label>
    <InlineError>{error}</InlineError>
    <div className={knowledge.actions}>
      <button className="ll-button" disabled={pending}>{pending ? "Saving…" : "Keep"}</button>
      <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Cancel</button>
    </div>
  </form>;
}

/** An album's songs, read fresh each time the tab opens. Adding and ordering them stays on the album's page. */
function TracksView({ work, active }: ViewProps) {
  return active ? <Tracks album={work} /> : null;
}

function Tracks({ album }: { readonly album: Work }) {
  const { tracks, error } = useAlbumTracks(album);
  const search = useContainedSearch(tracks, "songs");
  if (error) return <InlineError>{error}</InlineError>;
  if (!tracks) return <Loading>Reading the tracklist…</Loading>;
  if (tracks.length === 0) return <Empty title="No songs yet"><p className="ll-muted">Add songs with Add song on this album&apos;s page. Each song keeps its own lyrics and quotes.</p></Empty>;
  return <div className={styles.list}>{search.field}{search.empty}<TrackList tracks={search.matching ?? []} /></div>;
}

/** A show's episodes, read fresh each time the tab opens. Adding them stays on the show's page. */
function EpisodesView({ work, active }: ViewProps) {
  return active ? <ShowEpisodes show={work} /> : null;
}

function ShowEpisodes({ show }: { readonly show: Work }) {
  const { episodes, failed } = useEpisodes(show);
  const search = useContainedSearch(episodes, "episodes");
  if (failed) return <InlineError>Leaflogue couldn&apos;t read this show&apos;s episodes just now.</InlineError>;
  if (!episodes) return <Loading>Reading the episodes…</Loading>;
  if (episodes.length === 0) return <Empty title="No episodes yet"><p className="ll-muted">Add episodes on this show&apos;s page, one at a time or all at once from TVmaze. Each episode keeps its own transcript and quotes.</p></Empty>;
  return <div className={styles.list}>{search.field}{search.empty}<EpisodeList episodes={search.matching ?? []} /></div>;
}

/** A game's reference links: pages kept beside it, opened in the browser after asking. */
function ReferencesView({ work }: ViewProps) {
  const sources = window.leaflogue.sources;
  const [references, setReferences] = useState<readonly WorkReference[]>();
  const [error, setError] = useState("");
  const [localVersion, setVersion] = useState(0);
  const version = useLibraryVersion() + localVersion;
  useEffect(() => {
    let current = true;
    if (!sources) return;
    sources.listReferences(work.id).then(
      (next) => { if (current) { setReferences(next); setError(""); } },
      () => { if (current) { setReferences([]); setError("These links couldn't be read just now."); } },
    );
    return () => { current = false; };
  }, [work.id, sources, version]);
  if (!sources) return <Empty title="No references yet"><p className="ll-muted">References are kept in the desktop app.</p></Empty>;
  if (!references) return <Loading>Reading the links…</Loading>;
  const editable = !work.archived;
  const reload = () => setVersion((value) => value + 1);
  const add = editable && (
    <Dialog label="Add link" title={`Add a link for ${work.title}`} icon={Plus} secondary={references.length > 0}>
      {(close) => <ReferenceForm work={work} onClose={close} onAdded={reload} />}
    </Dialog>
  );
  if (references.length === 0) {
    return <div className={styles.empty}>
      <Empty title="No references yet">
        <p className="ll-muted">Keep pages you go back to while you play, like a wiki page, a map or the script.</p>
        {add}
      </Empty>
      <InlineError>{error}</InlineError>
    </div>;
  }
  return <div className={styles.references}>
    <InlineError>{error}</InlineError>
    <ul>
      {references.map((reference) => (
        <li key={reference.id}>
          <button type="button" className={styles.link} onClick={() => void window.leaflogue.system.openExternal(reference.url).catch(() => undefined)}>
            <b>{reference.title}</b>
            <small className="ll-muted">{new URL(reference.url).hostname}</small>
          </button>
          {editable && <button type="button" className="ll-icon-button" aria-label={`Remove ${reference.title}`} title="Remove link" onClick={() => {
            sources.removeReference({ id: reference.id, workId: work.id }).then(reload, () => setError("That link couldn't be removed. Try again."));
          }}><X size={16} aria-hidden="true" /></button>}
        </li>
      ))}
    </ul>
    {add}
  </div>;
}

function ReferenceForm({ work, onClose, onAdded }: { readonly work: Work; readonly onClose: () => void; readonly onAdded: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <form className={knowledge.form} onSubmit={async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      await window.leaflogue.sources!.addReference({ workId: work.id, title: String(form.get("title") ?? ""), url: String(form.get("url") ?? "") });
      onAdded();
      onClose();
    } catch (failed) {
      setError(ipcErrorMessage(failed, "That link couldn't be kept. Check the address starts with https://."));
      setPending(false);
    }
  }}>
    <label className="ll-label">Web address<input autoFocus required className="ll-field" name="url" type="url" inputMode="url" placeholder="https://" maxLength={2048} autoComplete="off" /></label>
    <label className="ll-label">Title<input className="ll-field" name="title" maxLength={300} placeholder="Optional, like Wiki or Script" autoComplete="off" /></label>
    <InlineError>{error}</InlineError>
    <div className={knowledge.actions}>
      <button className="ll-button" disabled={pending}>{pending ? "Adding…" : "Add link"}</button>
      <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Cancel</button>
    </div>
  </form>;
}
