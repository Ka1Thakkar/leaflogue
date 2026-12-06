import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CatalogShowListing, EpisodesAdded, Work, WorkId } from "@leaflogue/contracts";
import { containedPlace, normalizeWorkMetadata } from "@leaflogue/domain";
import { href } from "../router";
import { Download, Plus } from "./icons";
import { Dialog, InlineError } from "./shared";
import { useContainedWorks, type ContainedEntry } from "./contained-works";
import { useContainedSearch } from "./contained-search";
import { parseDuration } from "./WorkForm";
import styles from "./knowledge.module.css";
import sheet from "./work.module.css";

type Episode = ContainedEntry;

const inOrder = (a: Episode, b: Episode) =>
  (a.link.season ?? 0) - (b.link.season ?? 0) || (a.link.number ?? 0) - (b.link.number ?? 0) || a.work.title.localeCompare(b.work.title);

/** A show's episodes in season order, re-read on demand. Shared by the show's page and the side panel. */
export function useEpisodes(show: Work) {
  const { entries, failed, reload } = useContainedWorks(show);
  const episodes = useMemo(() => (entries ? [...entries].sort(inOrder) : undefined), [entries]);
  return { episodes, failed, reload };
}

const watched = (work: Work) => work.status === "finished";

/** "3 of 12 watched": how far through the listed episodes the reader is. */
export function episodesWatched(episodes: readonly Episode[]): string {
  return `${episodes.filter(({ work }) => watched(work)).length.toLocaleString()} of ${episodes.length.toLocaleString()} watched`;
}

/**
 * Episodes grouped by season, each a link to its own page. With `onWatch`,
 * each has its watched box; without it (the side panel), a watched episode
 * only says so, so the page keeps the one control for it.
 */
export function EpisodeList({ episodes, onWatch, pending }: {
  readonly episodes: readonly Episode[];
  readonly onWatch?: (episode: Work, watched: boolean) => void;
  /** The episode whose change is being saved. */
  readonly pending?: WorkId;
}) {
  const seasons = [...new Set(episodes.map(({ link }) => link.season ?? 0))];
  return <>
    {seasons.map((season) => (
      <div key={season} className={sheet.season}>
        {seasons.length > 1 || season > 1 ? <h3 className="ui-label">{season ? `Season ${season}` : "Specials"}</h3> : null}
        <ol className={`${sheet.episodes} ${onWatch ? sheet.watchable : ""}`}>
          {episodes.filter(({ link }) => (link.season ?? 0) === season).map(({ link, work }) => (
            <li key={link.id} data-watched={watched(work) ? "" : undefined}>
              {onWatch && (
                <input type="checkbox" className={sheet.watchBox} checked={watched(work)} disabled={pending !== undefined || work.archived}
                  aria-label={`Watched ${containedPlace(link) ?? ""} ${work.title}`.replace(/\s+/gu, " ")}
                  onChange={(event) => onWatch(work, event.target.checked)} />
              )}
              <a href={href.page(work)}>
                <span className={sheet.episodeNumber}>{link.number ?? ""}</span>
                <b>{work.title}</b>
                {"durationSeconds" in work.details && work.details.durationSeconds ? <small>{Math.max(1, Math.round(work.details.durationSeconds / 60))} min</small>
                  : !onWatch && watched(work) ? <small>Watched</small> : null}
              </a>
            </li>
          ))}
        </ol>
      </div>
    ))}
  </>;
}

// --- Episodes from TVmaze ------------------------------------------------

type Fetch = { readonly state: "adding" } | { readonly state: "done"; readonly result: EpisodesAdded } | { readonly state: "failed" };
const fetches = new Map<WorkId, Fetch>();
const listeners = new Set<() => void>();
const announce = () => { for (const listener of listeners) listener(); };

/**
 * Add a show's TVmaze episodes, remembered by show so its page can say how
 * it went even when the request began elsewhere: adding a show from the
 * lookup starts it while the add dialog closes.
 */
export function addEpisodesFromTvmaze(showId: WorkId, tvmazeId: number): Promise<void> {
  const catalog = window.leaflogue.catalog;
  if (!catalog?.addEpisodes) return Promise.resolve();
  fetches.set(showId, { state: "adding" });
  announce();
  return catalog.addEpisodes({ showId, tvmazeId }).then(
    (result) => { fetches.set(showId, { state: "done", result }); announce(); },
    () => { fetches.set(showId, { state: "failed" }); announce(); },
  );
}

function useEpisodeFetch(showId: WorkId): Fetch | undefined {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => fetches.get(showId));
}

/** What an add from TVmaze did, in plain words. */
function fetchSummary(fetch: Fetch): string {
  if (fetch.state === "adding") return "Adding episodes from TVmaze…";
  if (fetch.state === "failed") return "";
  const { added, kept } = fetch.result;
  if (added === 0) return kept > 0 ? "No new episodes on TVmaze. This show has every one listed there." : "TVmaze lists no aired episodes for this show yet.";
  return `Added ${added.toLocaleString()} episode${added === 1 ? "" : "s"} from TVmaze.${kept > 0 ? ` ${kept.toLocaleString()} ${kept === 1 ? "was" : "were"} already here.` : ""}`;
}

/** A show's episodes by season, each its own page and watched box, with the next one a click away. */
/** `readOnly` where episodes can't be changed here (the web): only those kept show, without watched boxes. */
export function Episodes({ show, onShowChanged, readOnly = false }: { readonly show: Work; readonly onShowChanged?: (show: Work) => void; readonly readOnly?: boolean }) {
  const { episodes, failed, reload } = useEpisodes(show);
  const [shown, setShown] = useState<readonly Episode[]>();
  const [pending, setPending] = useState<WorkId>();
  const [error, setError] = useState("");
  const fetch = useEpisodeFetch(show.id);
  useEffect(() => { setShown(episodes); }, [episodes]);
  // Episodes added from TVmaze appear once they are in.
  useEffect(() => { if (fetch?.state === "done") reload(); }, [fetch]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = shown?.filter(({ link }) => (link.season ?? 0) > 0).at(-1)?.link;
  const next = { season: last?.season ?? 1, number: (last?.number ?? 0) + 1 };
  const canFetch = !readOnly && window.leaflogue.catalog?.addEpisodes !== undefined && window.leaflogue.catalog.findShows !== undefined;

  async function watch(episode: Work, seen: boolean) {
    setPending(episode.id);
    setError("");
    try {
      const change = await window.leaflogue.works.setStatus({ id: episode.id, expectedRevision: episode.revision, status: seen ? "finished" : "unread" });
      setShown((current) => current?.map((entry) => entry.work.id === episode.id ? { ...entry, work: change.work } : entry));
      if (change.parent) onShowChanged?.(change.parent.work);
    } catch {
      setError("That episode changed elsewhere before it could be saved. Reload and try again.");
    } finally {
      setPending(undefined);
    }
  }

  async function watchAll(seen: boolean) {
    if (!window.leaflogue.works.setContainedStatus) return;
    setPending(show.id);
    setError("");
    try {
      const change = await window.leaflogue.works.setContainedStatus!({ parentId: show.id, status: seen ? "finished" : "unread" });
      onShowChanged?.(change.parent);
      reload();
    } catch {
      setError("The episodes couldn't all be marked. Reload and try again.");
    } finally {
      setPending(undefined);
    }
  }
  const search = useContainedSearch(shown, "episodes");
  const allWatched = Boolean(shown?.length) && shown!.every(({ work }) => watched(work));
  const someWatched = !allWatched && Boolean(shown?.some(({ work }) => watched(work)));

  if (readOnly && !failed && shown?.length === 0) return null;
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-episodes-heading">
      <div className={sheet.panelHead}>
        <h2 id="work-episodes-heading" className="ui-label">Episodes</h2>
        {shown && shown.length > 0 && <span className="ui-sub" data-episodes-watched="">{episodesWatched(shown)}</span>}
        {!readOnly && window.leaflogue.works.setContainedStatus && shown && shown.length > 1 && (
          <label className={sheet.watchAll}>
            <input type="checkbox" checked={allWatched} ref={(box) => { if (box) box.indeterminate = someWatched; }} disabled={pending !== undefined}
              onChange={(event) => void watchAll(event.target.checked)} />
            All watched
          </label>
        )}
        <div className={sheet.panelActions}>
          {canFetch && (
            <Dialog label="Add from TVmaze" title={`Add episodes of ${show.title} from TVmaze`} icon={Download} secondary disabled={fetch?.state === "adding"}>
              {(close) => <TvmazeEpisodesForm show={show} onClose={close} />}
            </Dialog>
          )}
          {!readOnly && <Dialog label="Add episode" title={`Add an episode of ${show.title}`} icon={Plus} secondary>
            {(close) => <EpisodeForm show={show} next={next} onClose={close} onAdded={reload} />}
          </Dialog>}
        </div>
      </div>
      {fetch && fetch.state !== "failed" && <p className="ll-muted" role="status">{fetchSummary(fetch)}</p>}
      {fetch?.state === "failed" && <InlineError>The episodes couldn&apos;t be added from TVmaze just now. Try again with Add from TVmaze.</InlineError>}
      {failed && <InlineError>Leaflogue couldn&apos;t read this show&apos;s episodes just now.</InlineError>}
      <InlineError>{error}</InlineError>
      {!readOnly && shown?.length === 0 && <p className="ll-muted">Add the episodes you watch to keep quotes and reflections on each one, and tick them off as you go.</p>}
      {search.field}
      {search.empty}
      <EpisodeList episodes={search.matching ?? []} {...(readOnly ? {} : { onWatch: (episode: Work, seen: boolean) => void watch(episode, seen) })} {...(pending ? { pending } : {})} />
    </section>
  );
}

/**
 * Find the show on TVmaze by its title and year, let the reader confirm
 * which one it is, then add its episodes. Nothing is sent until they ask.
 */
function TvmazeEpisodesForm({ show, onClose }: { readonly show: Work; readonly onClose: () => void }) {
  const [query, setQuery] = useState(show.title);
  const [searching, setSearching] = useState(false);
  const [shows, setShows] = useState<readonly CatalogShowListing[]>();
  const [chosen, setChosen] = useState<number>();
  const [error, setError] = useState("");

  async function find() {
    const catalog = window.leaflogue.catalog;
    if (!catalog?.findShows || !query.trim()) return;
    setSearching(true); setError(""); setShows(undefined); setChosen(undefined);
    try {
      const found = await catalog.findShows(query.trim(), ...(show.releaseYear !== undefined ? [show.releaseYear] : []));
      setShows(found);
      // The likely one is chosen, but the reader still confirms it.
      const likely = found.find((listing) => listing.title.toLocaleLowerCase() === show.title.toLocaleLowerCase() &&
        (show.releaseYear === undefined || listing.premieredYear === show.releaseYear));
      if (likely) setChosen(likely.tvmazeId);
    } catch {
      setError("TVmaze is unavailable right now. Try again shortly.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <form className={styles.form} aria-label="Find the show on TVmaze" onSubmit={(event) => {
      event.preventDefault();
      if (chosen === undefined) { void find(); return; }
      void addEpisodesFromTvmaze(show.id, chosen);
      onClose();
    }}>
      <label className="ll-label">Show title
        <input type="search" className="ll-field" autoFocus maxLength={200} autoComplete="off" value={query}
          onChange={(event) => { setQuery(event.target.value); setShows(undefined); setChosen(undefined); }} />
      </label>
      <p className="ll-muted">Leaflogue sends only this title to TVmaze. Your library and notes are not sent. Episodes you already have are kept as they are.</p>
      {shows && (
        <fieldset className={sheet.matches} disabled={searching}>
          <legend className="ll-label">Which show is it?</legend>
          {shows.map((listing) => (
            <label key={listing.tvmazeId}>
              <input type="radio" name="tvmaze-show" value={listing.tvmazeId} checked={chosen === listing.tvmazeId} onChange={() => setChosen(listing.tvmazeId)} />
              <span>
                <b>{listing.title}</b>
                <small>{[listing.premieredYear, listing.network].filter(Boolean).join(" · ") || "TVmaze"}</small>
              </span>
            </label>
          ))}
          {shows.length === 0 && <p className="ll-muted">TVmaze has no show by that title. Try another spelling.</p>}
        </fieldset>
      )}
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        {chosen === undefined
          ? <button className="ll-button" disabled={searching || !query.trim()}>{searching ? "Looking…" : "Find on TVmaze"}</button>
          : <button className="ll-button">Add episodes</button>}
        <button type="button" className="ll-button-secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function EpisodeForm({ show, next, onClose, onAdded }: {
  readonly show: Work;
  readonly next: { readonly season: number; readonly number: number };
  readonly onClose: () => void;
  readonly onAdded: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className={styles.form}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        const form = new FormData(event.currentTarget);
        const whole = (name: string) => Number(String(form.get(name) ?? "").trim());
        const season = whole("season");
        const number = whole("number");
        const duration = parseDuration(String(form.get("durationSeconds") ?? ""), "episode");
        if (!Number.isSafeInteger(season) || season < 1 || !Number.isSafeInteger(number) || number < 1) { setError("Season and episode are whole numbers from 1."); return; }
        if (Number.isNaN(duration)) { setError("Write the running time in minutes, like 24, or as 0:24."); return; }
        let work;
        try {
          work = normalizeWorkMetadata({ medium: "episode", title: String(form.get("title") ?? ""), ...(show.coverUrl ? { coverUrl: show.coverUrl } : {}), ...(duration ? { details: { durationSeconds: duration } } : {}) });
        } catch {
          setError("Give the episode a title.");
          return;
        }
        setPending(true);
        setError("");
        try {
          await window.leaflogue.works.createContained({ parentId: show.id, work, season, number });
          onAdded();
          onClose();
        } catch {
          setError("The episode couldn't be added. Check the show still exists, then try again.");
          setPending(false);
        }
      }}
    >
      <fieldset disabled={pending} className={styles.fields}>
        <label className="ll-label">Title<input autoFocus required name="title" className="ll-field" maxLength={1000} autoComplete="off" /></label>
        <div className={styles.formColumns}>
          <label className="ll-label">Season<input name="season" className="ll-field" inputMode="numeric" defaultValue={next.season} autoComplete="off" /></label>
          <label className="ll-label">Episode<input name="number" className="ll-field" inputMode="numeric" defaultValue={next.number} autoComplete="off" /></label>
        </div>
        <label className="ll-label">Running time<input name="durationSeconds" className="ll-field" inputMode="numeric" placeholder="24" autoComplete="off" /></label>
      </fieldset>
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button className="ll-button" disabled={pending}>{pending ? "Adding…" : "Add episode"}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
