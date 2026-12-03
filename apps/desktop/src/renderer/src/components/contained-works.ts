import { useEffect, useState } from "react";
import type { Work, WorkLink } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { listAllWorkLinks } from "./work-links";

/** A work inside another (an episode in its show, a song on its album) with the link that places it. */
export type ContainedEntry = { readonly link: WorkLink; readonly work: Work };

/**
 * The works inside `parent`, by its `contains` links, of the medium its
 * adapter holds. Read once per link in pages; the caller orders them.
 */
export async function readContainedWorks(parent: Work): Promise<ContainedEntry[]> {
  const childMedium = getWorkAdapter(parent.medium).childMedium;
  if (!childMedium) return [];
  const links = (await listAllWorkLinks(parent.id)).filter((link) => link.kind === "contains" && link.fromWorkId === parent.id);
  const entries = await Promise.all(links.map(async (link) => {
    const work = await window.leaflogue.works.get(link.toWorkId);
    return work?.medium === childMedium ? [{ link, work }] : [];
  }));
  return entries.flat();
}

/**
 * The works inside `parent`, read while `enabled` and re-read on `reload`.
 * `entries` stays undefined while loading, and when the medium holds none.
 */
export function useContainedWorks(parent: Work, enabled = true) {
  const [entries, setEntries] = useState<readonly ContainedEntry[]>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    if (!enabled) { setEntries(undefined); return; }
    void readContainedWorks(parent).then((next) => { if (active) { setEntries(next); setFailed(false); } }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [parent, enabled, version]);
  return { entries, failed, reload: () => setVersion((value) => value + 1) };
}
