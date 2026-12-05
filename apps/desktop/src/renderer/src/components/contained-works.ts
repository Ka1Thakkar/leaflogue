import { useEffect, useState } from "react";
import type { Work, WorkLink } from "@leaflogue/contracts";

/** A work inside another (an episode in its show, a song on its album) with the link that places it. */
export type ContainedEntry = { readonly link: WorkLink; readonly work: Work };

/** The works inside `parent`, of the medium its adapter holds, read in one call; the caller orders them. */
export async function readContainedWorks(parent: Work): Promise<ContainedEntry[]> {
  return [...await window.leaflogue.works.listContained(parent.id)];
}

/**
 * The works inside `parent`, read while `enabled` and re-read on `reload`.
 * `entries` stays undefined while loading, and when the medium holds none.
 */
export function useContainedWorks(parent: Work, enabled = true) {
  const [entries, setEntries] = useState<readonly ContainedEntry[]>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  // Keyed on the parent's identity and revision, so a new copy of the same work does not read again.
  const { id, revision } = parent;
  useEffect(() => {
    let active = true;
    if (!enabled) { setEntries(undefined); return; }
    void window.leaflogue.works.listContained(id).then((next) => { if (active) { setEntries(next); setFailed(false); } }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [id, revision, enabled, version]);
  return { entries, failed, reload: () => setVersion((value) => value + 1) };
}
