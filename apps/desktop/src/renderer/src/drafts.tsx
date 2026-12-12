import { createContext, useContext, useEffect, useState } from "react";
export const DraftScope = createContext("preview");
interface Draft { fields: Record<string, string>; revision?: number; savedAt: number }
const owner = crypto.randomUUID();
const now = () => Date.now();
/** One record per editor: two windows never overwrite each other's unsaved text. */
export function useDraftForm(resource: string, revision?: number, onRecover?: (fields: Record<string, string>) => void) {
  const scope = useContext(DraftScope);
  const prefix = `leaflogue.draft.v1:${encodeURIComponent(scope)}:${encodeURIComponent(resource)}:`;
  const [editor] = useState(() => `${owner}:${crypto.randomUUID()}`);
  const key = `${prefix}${editor}`;
  // State rather than refs: the form element and the revision a recovered draft was written against.
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const [baseRevision, setBaseRevision] = useState(revision);
  // The other editor's draft this one took over: a successful save retires it too, so it is not offered again.
  const [recoveredFrom, setRecoveredFrom] = useState<string>();
  const [status, setStatus] = useState("");
  const [recoverable, setRecoverable] = useState<{ key: string; draft: Draft }[]>([]);
  useEffect(() => {
    if (scope === "__pending__") return;
    try {
      const drafts: { key: string; draft: Draft }[] = [];
      for (let index = 0; index < localStorage.length; index++) {
        const storedKey = localStorage.key(index)!;
        if (!storedKey.startsWith(prefix) || storedKey === key) continue;
        try {
          const draft = JSON.parse(localStorage.getItem(storedKey)!) as Draft;
          if (draft.fields && typeof draft.savedAt === "number" && Date.now() - draft.savedAt < 30 * 86400_000) drafts.push({ key: storedKey, draft });
        } catch { /* damaged draft is never applied to a form */ }
      }
      setRecoverable(drafts.sort((a, b) => b.draft.savedAt - a.draft.savedAt));
    } catch { setStatus("Draft recovery is unavailable in this browser"); }
  }, [key, prefix, scope]);
  const save = () => {
    if (!form || scope === "__pending__") return;
    const fields: Record<string, string> = {};
    for (const [name, value] of new FormData(form)) if (typeof value === "string") fields[name] = value;
    try { localStorage.setItem(key, JSON.stringify({ fields, revision: baseRevision, savedAt: now() })); setStatus("Draft saved on this device"); }
    catch { setStatus("Draft could not be saved on this device. Keep this window open."); }
  };
  const clear = () => {
    try { localStorage.removeItem(key); if (recoveredFrom) localStorage.removeItem(recoveredFrom); } catch { /* a successful server save remains successful */ }
    setRecoverable((items) => items.filter((entry) => entry.key !== recoveredFrom));
    setStatus("Saved");
  };
  useEffect(() => {
    form?.addEventListener("leaflogue:draft-committed", clear);
    return () => form?.removeEventListener("leaflogue:draft-committed", clear);
  });
  return {
    form: setForm, save, clear, revision: () => baseRevision,
    status: <div role="status" className="ll-muted">
      {status}
      {/* A draft written against an older version is refused until the person decides it should replace the newer one. */}
      {baseRevision !== revision && recoveredFrom && <button type="button" className="ll-text-button" onClick={() => { setBaseRevision(revision); setStatus("Saving will replace the newer version with your recovered text"); }}>Save over the newer version</button>}
      {recoverable.map(({ key: storedKey, draft }, index) => <span key={storedKey}>
        <button type="button" className="ll-text-button" onClick={() => {
          if (!form) return;
          for (const [name, value] of Object.entries(draft.fields)) {
            const field = form.elements.namedItem(name);
            if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && typeof value === "string") field.value = value;
          }
          setBaseRevision(draft.revision);
          setRecoveredFrom(storedKey);
          onRecover?.(draft.fields);
          try { localStorage.setItem(key, JSON.stringify(draft)); } catch { setStatus("Recovered text could not be saved on this device"); return; }
          setStatus(draft.revision !== revision ? "Recovered draft: this changed since it was written, so saving it is refused unless you choose to save over the newer version." : "Draft recovered on this device");
        }}>Recover draft {index + 1} ({new Date(draft.savedAt).toLocaleString()})</button>
        <button type="button" className="ll-text-button" onClick={() => { try { localStorage.removeItem(storedKey); setRecoverable((items) => items.filter((entry) => entry.key !== storedKey)); } catch { setStatus("Draft could not be discarded"); } }}>Discard recovered draft {index + 1}</button>
      </span>)}
    </div>,
  };
}
