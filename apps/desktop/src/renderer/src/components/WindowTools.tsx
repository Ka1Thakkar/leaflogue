import { useEffect, useState } from "react";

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
    // A link inside its own context menu (a library tile) has already answered; one menu at a time.
    const menu = (event: MouseEvent) => { if (event.defaultPrevented) return; const route = destination(event); if (route) { event.preventDefault(); setContext({ route, left: Math.min(event.clientX, window.innerWidth - 240), top: Math.min(event.clientY, window.innerHeight - 80) }); } };
    const close = () => setContext(undefined);
    document.addEventListener("click", open); document.addEventListener("auxclick", open); document.addEventListener("contextmenu", menu); document.addEventListener("click", close); window.addEventListener("blur", close);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", open); document.removeEventListener("auxclick", open); document.removeEventListener("contextmenu", menu); document.removeEventListener("click", close); window.removeEventListener("blur", close); document.removeEventListener("keydown", key); };
  }, []);
  return context ? <div role="menu" aria-label="Open destination" className="ui-panel" style={{ position: "fixed", left: context.left, top: context.top, zIndex: 200 }}><button role="menuitem" autoFocus onClick={() => { void window.leaflogue.windows!.open(context.route); setContext(undefined); }}>Open in New Window</button></div> : null;
}
