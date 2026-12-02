import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen } from "./icons";
import { useCommands } from "../palette/commands";
import { useContextWorkspace } from "./ContextPanel";
import styles from "./dictionary.module.css";

/** Local dictionary shared by every reading surface in the desktop renderer. */
export function Dictionary() {
  const lookup = window.leaflogue.system.lookupWord;
  const context = useContextWorkspace();
  const [selection, setSelection] = useState<{ word: string; left: number; top: number }>();
  const show = useCallback((word = "") => { setSelection(undefined); context?.showDictionary(word); }, [context]);
  useEffect(() => {
    if (!lookup) return;
    const selectedWord = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('input, textarea, [contenteditable="true"], dialog, [data-dictionary-control]')) return;
      const selected = window.getSelection();
      const word = selected?.toString().trim() ?? "";
      if (!selected?.rangeCount || !/^[\p{L}][\p{L}\p{M}'’-]{0,59}$/u.test(word) || !event.target.closest("#content, [data-reading-context]")) { setSelection(undefined); return; }
      const rect = selected.getRangeAt(0).getBoundingClientRect();
      setSelection({ word, left: Math.max(8, Math.min(rect.left, innerWidth - 190)), top: Math.max(8, Math.min(rect.bottom + 8, innerHeight - 48)) });
    };
    const readerSelection = (event: Event) => {
      const detail = (event as CustomEvent<{ word: string; left: number; top: number }>).detail;
      if (!detail) { setSelection(undefined); return; }
      if (typeof detail.word !== "string" || !/^[\p{L}][\p{L}\p{M}'’-]{0,59}$/u.test(detail.word) || !Number.isFinite(detail.left) || !Number.isFinite(detail.top)) return;
      setSelection({ word: detail.word, left: Math.max(8, Math.min(detail.left, innerWidth - 190)), top: Math.max(8, Math.min(detail.top + 8, innerHeight - 48)) });
    };
    window.addEventListener("leaflogue:reader-selection", readerSelection);
    const clear = () => setSelection(undefined);
    document.addEventListener("mouseup", selectedWord);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("leaflogue:reader-selection", readerSelection); document.removeEventListener("mouseup", selectedWord); window.removeEventListener("scroll", clear, true); window.removeEventListener("resize", clear); window.removeEventListener("keydown", escape); };
  }, [lookup]);
  useEffect(() => {
    const define = (event: Event) => {
      const word: unknown = (event as CustomEvent<unknown>).detail;
      if (typeof word !== "string" || !/^[\p{L}][\p{L}\p{M}'’-]{0,59}$/u.test(word)) return;
      show(word);
    };
    window.addEventListener("leaflogue:reader-define", define);
    return () => window.removeEventListener("leaflogue:reader-define", define);
  }, [show]);
  useCommands(lookup ? [{ id: "dictionary.open", title: "Open offline dictionary", subtitle: "English definitions and synonyms, on this computer", keywords: "define word meaning vocabulary wordnet lookup", icon: "library", run: () => show() }] : []);
  if (!lookup) return null;
  return selection ? createPortal(<button type="button" data-dictionary-control className={styles.selection} style={{ left: selection.left, top: selection.top }} onMouseDown={event => event.preventDefault()} onClick={() => show(selection.word)}><BookOpen size={15} aria-hidden="true" />Define “{selection.word}”</button>, document.body) : null;
}
