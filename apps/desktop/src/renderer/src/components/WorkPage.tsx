import { useEffect, useState } from "react";
import type { WorkContents, WorkId } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { TitleRow } from "@leaflogue/ui";
import { href } from "../router";
import { authorsLabel, Cover, Loading, useCrumb } from "./shared";
import styles from "./knowledge.module.css";

/** The page of a film, show, album, song or game. Books keep their reader-backed BookPage. */
export function WorkPage({ workId }: { readonly workId: WorkId }) {
  // undefined while loading, null when the work is not in the library.
  const [contents, setContents] = useState<WorkContents | null>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setContents(undefined);
    setLoadFailed(false);
    Promise.resolve().then(() => window.leaflogue.works.getContents(workId)).then(
      (next) => { if (active) setContents(next ?? null); },
      () => { if (active) setLoadFailed(true); },
    );
    // Leaving the page retires the request: no reply may land after that.
    return () => { active = false; };
  }, [workId, attempt]);
  const work = contents?.work;
  useCrumb(work?.title);

  if (contents === undefined) {
    if (!loadFailed) return <Loading>Opening…</Loading>;
    return (
      <div className="ll-empty">
        <h1 className="ll-title">This couldn't be opened</h1>
        <p className="ll-muted" role="alert">Leaflogue couldn't read it just now. Nothing in your library was changed.</p>
        <div className={styles.actions}>
          <button type="button" className="ll-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
          <a className="ll-button-secondary" href={href.library()}>Back to library</a>
        </div>
      </div>
    );
  }
  if (!work) {
    return (
      <div className="ll-empty">
        <h1 className="ll-title">Not in your library</h1>
        <p className="ll-muted">This is not in your local library, or has been merged into another entry.</p>
        <a className="ll-button-secondary" href={href.library()}>Back to library</a>
      </div>
    );
  }
  const adapter = getWorkAdapter(work.medium);
  return (
    <div className={styles.knowledgePage}>
      <TitleRow title={work.title} meta={[adapter.label, work.releaseYear].filter(Boolean).join(" · ")} />
      <Cover book={work} />
      {work.authors.length > 0 && (
        <dl>
          <div><dt className="ui-label">{adapter.creatorLabel}</dt><dd>{authorsLabel(work.authors)}</dd></div>
        </dl>
      )}
    </div>
  );
}
