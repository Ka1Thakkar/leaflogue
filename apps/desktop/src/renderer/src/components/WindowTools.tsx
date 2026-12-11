import { useCallback, useContext, useEffect, useState } from "react";
import { DraftScope } from "../drafts";
import { href } from "../router";
interface Recent { route: string; title: string; read: boolean }
export function useRememberDestination() {
  const scope = useContext(DraftScope);
  return useCallback((route: string, title: string, read = false) => {
    const key = `leaflogue.recents.v1:${encodeURIComponent(scope)}`;
    try {
      const items = JSON.parse(localStorage.getItem(key) ?? "[]") as Recent[];
      const valid = Array.isArray(items) ? items.filter((item) => item && typeof item.route === "string") : [];
      // Visiting a place that was recorded as somewhere you were reading keeps it as one, so Resume reading stays.
      const reading = read || valid.some((item) => item.route === route && item.read === true);
      const recent = valid.filter((item) => item.route !== route && (!reading || !item.read || item.route.split("?")[0] !== route.split("?")[0]));
      localStorage.setItem(key, JSON.stringify([{ route, title, read: reading }, ...recent].slice(0, 20)));
      window.dispatchEvent(new Event("leaflogue:recents-changed"));
    } catch { /* navigation remains available if browser storage is unavailable */ }
  }, [scope]);
}
export function WindowTools({ route, title }: { readonly route: string; readonly title: string }) {
  const scope = useContext(DraftScope);
  const remember = useRememberDestination();
  const [recent, setRecent] = useState<Recent[]>([]);
  const [restore, setRestore] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (route.startsWith("#/library/") || route.startsWith("#/threads/")) remember(route, title); }, [route, title, remember]);
  useEffect(() => {
    const read = () => {
      try { const items = JSON.parse(localStorage.getItem(`leaflogue.recents.v1:${encodeURIComponent(scope)}`) ?? "[]") as Recent[]; setRecent(Array.isArray(items) ? items.filter((item) => typeof item.route === "string" && /^#\/(library|works|threads)\//u.test(item.route) && typeof item.title === "string").slice(0, 20) : []); } catch { setRecent([]); }
    };
    read(); window.addEventListener("leaflogue:recents-changed", read); window.addEventListener("storage", read);
    return () => { window.removeEventListener("leaflogue:recents-changed", read); window.removeEventListener("storage", read); };
  }, [scope]);
  useEffect(() => { void window.leaflogue.windows?.restoration().then(setRestore).catch(() => setError("Workspace settings unavailable")); }, []);
  const resume = recent.find((item) => item.read);
  return <details><summary aria-label="Windows and recent destinations">Recent</summary><div className="ui-panel" style={{ position: "absolute", right: 8, zIndex: 100, maxWidth: 420, padding: 16 }}>
    {window.leaflogue.windows && <>
      <button className="ll-text-button" onClick={() => { void window.leaflogue.windows!.open(href.library()).catch(() => setError("Window could not be opened")); }}>New Window</button>
      <button className="ll-text-button" onClick={() => { void window.leaflogue.windows!.reopen().catch(() => setError("Window could not be reopened")); }}>Reopen Closed Window</button>
      <label><input type="checkbox" checked={restore} onChange={(event) => { void window.leaflogue.windows!.restoration(event.target.checked).then(setRestore).catch(() => setError("Workspace setting could not be saved")); }} />Restore windows after restart</label>
    </>}
    {resume && <p><a href={resume.route}>Resume reading: {resume.title}</a></p>}
    <ul>{recent.map((item) => <li key={item.route}><a href={item.route}>{item.title}</a></li>)}</ul>
    {!recent.length && <p className="ll-muted">Books, threads and reading locations you visit appear here.</p>}
    <p role="status">{error}</p>
  </div></details>;
}

/** Native windows are privileged IPC; browser links retain their normal semantics. */
export function NativeDestinationLinks() {
  const [context, setContext] = useState<{ route: string; left: number; top: number }>();
  useEffect(() => {
    if (!window.leaflogue.windows) return;
    const destination = (event: MouseEvent) => {
      const anchor = (event.target as Element)?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      const url = new URL(anchor.href);
      return url.origin === location.origin && url.pathname === location.pathname && /^#\/(library|works|threads|highlights)/u.test(url.hash) ? url.hash : undefined;
    };
    const open = (event: MouseEvent) => {
      if (!(event.type === "auxclick" ? event.button === 1 : event.button === 0 && (event.metaKey || event.ctrlKey))) return;
      const route = destination(event); if (!route) return;
      event.preventDefault(); void window.leaflogue.windows!.open(route);
    };
    const menu = (event: MouseEvent) => { const route = destination(event); if (route) { event.preventDefault(); setContext({ route, left: Math.min(event.clientX, window.innerWidth - 240), top: Math.min(event.clientY, window.innerHeight - 80) }); } };
    const close = () => setContext(undefined);
    document.addEventListener("click", open); document.addEventListener("auxclick", open); document.addEventListener("contextmenu", menu); document.addEventListener("click", close); window.addEventListener("blur", close);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", open); document.removeEventListener("auxclick", open); document.removeEventListener("contextmenu", menu); document.removeEventListener("click", close); window.removeEventListener("blur", close); document.removeEventListener("keydown", key); };
  }, []);
  return context ? <div role="menu" aria-label="Open destination" className="ui-panel" style={{ position: "fixed", left: context.left, top: context.top, zIndex: 200 }}><button role="menuitem" autoFocus onClick={() => { void window.leaflogue.windows!.open(context.route); setContext(undefined); }}>Open in New Window</button></div> : null;
}
