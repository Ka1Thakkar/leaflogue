import { useEffect, useRef, useState } from "react";
export const LIBRARY_EVENT = "leaflogue:library-changed";
export function announceLibraryChange() { window.dispatchEvent(new Event(LIBRARY_EVENT)); }
export function useLibraryRefresh(refresh: () => unknown) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => {
    const changed = () => { void Promise.resolve(latest.current()).catch(() => undefined); };
    window.addEventListener(LIBRARY_EVENT, changed);
    return () => window.removeEventListener(LIBRARY_EVENT, changed);
  }, []);
}

export function useLibraryVersion() {
  const [version, setVersion] = useState(0);
  useLibraryRefresh(() => setVersion((current) => current + 1));
  return version;
}
