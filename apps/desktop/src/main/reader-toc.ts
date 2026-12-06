import type { ReaderTocEntry } from "@leaflogue/contracts";

/** One run of PDF text: its words, its font size, and how far down its page it sits (0 top, 1 bottom). */
export interface PageLine { readonly text: string; readonly size: number; readonly top: number }

const NAMED = /^(chapter|part|book|section|prologue|epilogue|introduction|preface|foreword|afterword|appendix|contents|acknowledg(e)?ments)\b/iu;

/**
 * Chapters for a PDF without bookmarks: text set well above the body size near
 * the top of a page, or a line that names itself a chapter. Running headers that
 * repeat on many pages are ignored, and a heading is kept only on its first page.
 */
export function detectHeadings(pages: readonly (readonly PageLine[])[]): ReaderTocEntry[] {
  const sizes = pages.flat().filter((line) => line.text.trim()).flatMap((line) => Array<number>(Math.min(line.text.length, 200)).fill(line.size)).sort((a, b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)];
  if (!body) return [];
  const key = (line: PageLine) => line.text.replace(/\s+/gu, " ").trim().toLowerCase();
  const repeats = new Map<string, number>();
  for (const lines of pages) for (const text of new Set(lines.filter((line) => line.top < 0.45).map(key))) repeats.set(text, (repeats.get(text) ?? 0) + 1);
  // Text near the top of many pages is a running header, not a chapter.
  const running = (line: PageLine) => (repeats.get(key(line)) ?? 0) > Math.max(2, pages.length * 0.2);
  const found: ReaderTocEntry[] = []; const seen = new Set<string>();
  pages.forEach((lines, chapter) => {
    const top = lines.filter((line) => line.top < 0.45 && line.text.trim() && !running(line));
    const large = top.filter((line) => line.size >= body * 1.35);
    const named = top.find((line) => line.size >= body * 0.99 && NAMED.test(line.text.trim()));
    const parts = large.length ? large : named ? [named] : [];
    const title = parts.map((line) => line.text.trim()).join(" ").replace(/\s+/gu, " ").slice(0, 120);
    if (!/\p{L}/u.test(title) || title.length < 2 || seen.has(title.toLowerCase())) return;
    seen.add(title.toLowerCase()); found.push({ title, chapter, depth: 0 });
  });
  return found.length >= 2 ? found.slice(0, 2000) : [];
}
