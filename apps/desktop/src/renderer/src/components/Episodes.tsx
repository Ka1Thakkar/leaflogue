import { useEffect, useState } from "react";
import type { Work, WorkLink } from "@leaflogue/contracts";
import { normalizeWorkMetadata } from "@leaflogue/domain";
import { href } from "../router";
import { Plus } from "./icons";
import { Dialog, InlineError } from "./shared";
import { listAllWorkLinks } from "./work-links";
import { parseDuration } from "./WorkForm";
import styles from "./knowledge.module.css";
import sheet from "./work.module.css";

type Episode = { readonly link: WorkLink; readonly work: Work };

/** Every "contains" link from the show and every episode, each read once in pages. */
async function readEpisodes(show: Work): Promise<Episode[]> {
  const links = (await listAllWorkLinks(show.id)).filter((link) => link.kind === "contains" && link.fromWorkId === show.id);
  const episodes = await Promise.all(links.map(async (link) => {
    const work = await window.leaflogue.works.get(link.toWorkId);
    return work ? [{ link, work }] : [];
  }));
  return episodes.flat().sort((a, b) => (a.link.season ?? 0) - (b.link.season ?? 0) || (a.link.number ?? 0) - (b.link.number ?? 0) || a.work.title.localeCompare(b.work.title));
}

/** A show's episodes in season order, re-read on demand. Shared by the show's page and the side panel. */
export function useEpisodes(show: Work) {
  const [episodes, setEpisodes] = useState<readonly Episode[]>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void readEpisodes(show).then((next) => { if (active) { setEpisodes(next); setFailed(false); } }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [show, version]);
  return { episodes, failed, reload: () => setVersion((value) => value + 1) };
}

/** Episodes grouped by season, each a link to its own page. */
export function EpisodeList({ episodes }: { readonly episodes: readonly Episode[] }) {
  const seasons = [...new Set(episodes.map(({ link }) => link.season ?? 0))];
  return <>
    {seasons.map((season) => (
      <div key={season} className={sheet.season}>
        {seasons.length > 1 || season > 1 ? <h3 className="ui-label">{season ? `Season ${season}` : "Specials"}</h3> : null}
        <ol className={sheet.episodes}>
          {episodes.filter(({ link }) => (link.season ?? 0) === season).map(({ link, work }) => (
            <li key={link.id}>
              <a href={href.page(work)}>
                <span className={sheet.episodeNumber}>{link.number ?? ""}</span>
                <b>{work.title}</b>
                {"durationSeconds" in work.details && work.details.durationSeconds ? <small>{Math.max(1, Math.round(work.details.durationSeconds / 60))} min</small> : null}
              </a>
            </li>
          ))}
        </ol>
      </div>
    ))}
  </>;
}

/**
 * A show's episodes by season, each its own page, with the next one a click
 * away. `readOnly` where episodes can't be added here: only those kept show.
 */
export function Episodes({ show, readOnly = false }: { readonly show: Work; readonly readOnly?: boolean }) {
  const { episodes, failed, reload } = useEpisodes(show);
  const last = episodes?.at(-1)?.link;
  const next = { season: last?.season ?? 1, number: (last?.number ?? 0) + 1 };
  if (readOnly && !failed && episodes?.length === 0) return null;
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-episodes-heading">
      <div className={sheet.panelHead}>
        <h2 id="work-episodes-heading" className="ui-label">Episodes</h2>
        {!readOnly && <Dialog label="Add episode" title={`Add an episode of ${show.title}`} icon={Plus} secondary>
          {(close) => <EpisodeForm show={show} next={next} onClose={close} onAdded={reload} />}
        </Dialog>}
      </div>
      {failed && <InlineError>Leaflogue couldn't read this show's episodes just now.</InlineError>}
      {!readOnly && episodes?.length === 0 && <p className="ll-muted">Add the episodes you watch to keep quotes and reflections on each one.</p>}
      <EpisodeList episodes={episodes ?? []} />
    </section>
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
          work = normalizeWorkMetadata({ medium: "episode", title: String(form.get("title") ?? ""), ...(duration ? { details: { durationSeconds: duration } } : {}) });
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
