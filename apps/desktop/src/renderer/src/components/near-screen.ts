import { useCallback, useState } from "react";

/** About two screens each way, so a card is whole well before it is scrolled to. */
const MARGIN = "1600px 0px 1600px 0px";

type Listener = (entry: IntersectionObserverEntry) => void;
const listeners = new WeakMap<Element, Listener>();
// One observer for every card: a list of thousands would otherwise make thousands.
let observer: IntersectionObserver | undefined;

function watch(element: Element, listener: Listener): () => void {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) listeners.get(entry.target)?.(entry);
  }, { rootMargin: MARGIN });
  const watching = observer;
  listeners.set(element, listener);
  watching.observe(element);
  return () => {
    listeners.delete(element);
    watching.unobserve(element);
  };
}

/** Something the reader has under way in a card, which putting it to rest would lose. */
function inUse(element: Element): boolean {
  if (element.contains(document.activeElement) || element.querySelector("form, dialog[open], [aria-expanded='true']")) return true;
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.containsNode(element, true));
}

/**
 * Whether a card is near the screen, for a long list to build only those in
 * full: a whole quote card is about 70 elements and 0.4 MB, so thousands of
 * them took the window past 900 MB. A card starts whole. Once far away it is
 * told its height, for something plain to stand in at the same size; put `ref`
 * on whichever is showing. A card in use, or one to `keep`, stays whole.
 */
export function useNearScreen(keep: boolean): { readonly near: boolean; readonly height: number; readonly ref: (element: HTMLElement | null) => (() => void) | undefined } {
  const [far, setFar] = useState<{ readonly height: number }>();
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element || typeof IntersectionObserver === "undefined") return undefined;
    return watch(element, ({ isIntersecting, boundingClientRect }) => {
      if (isIntersecting) setFar(undefined);
      // No height: the list itself isn't showing, so nothing is known about where the card is.
      else if (boundingClientRect.height > 0 && !inUse(element)) setFar((current) => current ?? { height: boundingClientRect.height });
    });
  }, []);
  return { near: keep || far === undefined, height: far?.height ?? 0, ref };
}
