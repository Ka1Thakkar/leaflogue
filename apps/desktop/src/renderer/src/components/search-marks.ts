import { useEffect, type RefObject } from "react";

/** The words of a search, as the library's search reads them: each one matches the start of a word. */
export function searchTerms(search: string): readonly string[] {
  return [...new Set(search.normalize("NFC").toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))]
    // The longest first, so "lighthouse" wins over "light" where both start at the same letter.
    .sort((a, b) => b.length - a.length);
}

function escape(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** Where each term starts a word in the text, as [start, end) offsets, in order and never overlapping. */
export function matchRanges(text: string, terms: readonly string[]): readonly (readonly [number, number])[] {
  if (terms.length === 0) return [];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escape).join("|")})`, "giu");
  const found: [number, number][] = [];
  for (const match of text.matchAll(pattern)) found.push([match.index, match.index + match[0].length]);
  return found;
}

const HIGHLIGHT = "ll-search";

/**
 * Paint the words a search matched wherever they appear inside `root`'s
 * passages (`[data-search-marks]`), with the CSS Custom Highlight API: the
 * text itself is never rewrapped, so collapsing, editing and selection all
 * keep working. Repaints as the list below changes; clears when the search does.
 */
export function useSearchMarks(root: RefObject<HTMLElement | null>, search: string): void {
  useEffect(() => {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    const element = root.current;
    const terms = searchTerms(search);
    if (!registry || typeof Highlight === "undefined" || !element || terms.length === 0) {
      registry?.delete(HIGHLIGHT);
      return;
    }
    let frame = 0;
    const paint = () => {
      frame = 0;
      const ranges: Range[] = [];
      for (const block of element.querySelectorAll("[data-search-marks]")) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const [start, end] of matchRanges(node.textContent ?? "", terms)) {
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, end);
            ranges.push(range);
          }
        }
      }
      registry.set(HIGHLIGHT, new Highlight(...ranges));
    };
    paint();
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(paint); });
    observer.observe(element, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      registry.delete(HIGHLIGHT);
    };
  }, [root, search]);
}
