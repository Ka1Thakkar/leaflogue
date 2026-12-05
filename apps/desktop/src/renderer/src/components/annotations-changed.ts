/** The window event every page listens to after a passage, note or colour changes. */
const ANNOTATIONS_CHANGED = "leaflogue:annotations-changed";

/** Tell every open page that a passage, note or colour changed, so each refreshes once. */
export function announceAnnotationsChanged(): void {
  window.dispatchEvent(new Event(ANNOTATIONS_CHANGED));
}

/** Run `listener` whenever annotations change; returns the call that stops listening. */
export function onAnnotationsChanged(listener: () => void): () => void {
  window.addEventListener(ANNOTATIONS_CHANGED, listener);
  return () => window.removeEventListener(ANNOTATIONS_CHANGED, listener);
}
