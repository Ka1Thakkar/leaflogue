import type { ReaderDocument, Highlight as SavedHighlight } from "@leaflogue/contracts";

/** The reading document, or an inert copy of the whole book (template contents) used for matching. */
export type ReaderRoot = Document | DocumentFragment;
const ownerOf = (root: ReaderRoot) => root.nodeType === 9 ? root as Document : root.ownerDocument!;
export function normalizedQuote(value: string) { return value.replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/\s+/gu, " ").trim(); }

export function textPoint(doc: Document, element: Element, offset: number): [Node, number] | undefined {
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length ?? 0;
    if (offset <= length) return [node, offset];
    offset -= length;
  }
  return undefined;
}
/** Chapter-scoped paragraph coordinates, as saved in `epub:<edition>:chapter:paragraph:start:endParagraph:end`. */
export interface ReaderLocation { readonly chapter: number; readonly paragraph: number; readonly start: number; readonly endParagraph: number; readonly end: number }
export function parseReaderLocation(location: string | undefined, edition?: string): ReaderLocation | undefined {
  if (!location || !/^(?:epub|article):/u.test(location)) return undefined;
  const [, hash, ...values] = location.split(":");
  const numbers = values.map(Number);
  if (numbers.length !== 5 || !numbers.every((value) => Number.isSafeInteger(value) && value >= 0) || (edition !== undefined && hash !== edition)) return undefined;
  const [chapter, paragraph, start, endParagraph, end] = numbers as [number, number, number, number, number];
  return { chapter, paragraph, start, endParagraph, end };
}
/** A location as a live range in whichever document currently holds its chapter. */
export function readerLocationRange(doc: ReaderRoot, location: ReaderLocation): Range | undefined {
  return rangeAt(doc, location.chapter, location.paragraph, location.start, location.endParagraph, location.end);
}
function rangeAt(root: ReaderRoot, chapter: number, paragraph: number, start: number, endParagraph: number, end: number) {
  const first = root.querySelector(`[data-chapter="${chapter}"][data-paragraph="${paragraph}"]`);
  const last = root.querySelector(`[data-chapter="${chapter}"][data-paragraph="${endParagraph}"]`);
  return first && last ? rangeBetween(root, first, start, last, end) : undefined;
}
function rangeBetween(root: ReaderRoot, first: Element, start: number, last: Element, end: number) {
  if (start < 0 || end < 0) return undefined;
  const doc = ownerOf(root);
  const a = textPoint(doc, first, start); const b = textPoint(doc, last, end);
  if (!a || !b) return undefined;
  const range = doc.createRange(); range.setStart(...a); range.setEnd(...b);
  return range.collapsed ? undefined : range;
}

/** The characters `\s` matches, without a regular expression per character. */
function isSpace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a)
    || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff;
}

interface IndexedChapter {
  blocks: { element: HTMLElement; start: number; length: number }[];
  normalized: string;
  offsets: Int32Array;
}
interface EditionIndex {
  hash: string;
  first: Element | null;
  chapters: IndexedChapter[];
  /** Where each saved highlight matched (or didn't), so a refetch or an Undo doesn't search the book again. */
  matches: Map<string, ReaderLocation | null>;
}
const editionIndexes = new WeakMap<ReaderRoot, EditionIndex>();
function edition(doc: ReaderRoot, book: ReaderDocument): EditionIndex {
  const first = doc.querySelector("[data-chapter][data-paragraph]");
  const cached = editionIndexes.get(doc);
  if (cached?.hash === book.sha256 && cached.first === first) return cached;
  const chapters = book.chapters.map((_, chapter) => {
    let raw = "";
    const blocks = Array.from(doc.querySelectorAll<HTMLElement>(`[data-chapter="${chapter}"][data-paragraph]`)).map((element) => {
      const start = raw.length; raw += `${element.textContent ?? ""}\n\n`;
      return { element, start, length: element.textContent?.length ?? 0 };
    });
    // Built a code unit at a time: whitespace runs become one space, curly quotes straight ones.
    const units = new Uint16Array(raw.length); const offsets = new Int32Array(raw.length); let length = 0;
    for (let index = 0; index < raw.length; index++) {
      let code = raw.charCodeAt(index);
      if (isSpace(code)) { if (length === 0 || units[length - 1] === 32) continue; code = 32; }
      else if (code === 0x2018 || code === 0x2019) code = 39;
      else if (code === 0x201c || code === 0x201d) code = 34;
      units[length] = code; offsets[length++] = index;
    }
    let normalized = "";
    for (let at = 0; at < length; at += 8192) normalized += String.fromCharCode(...units.subarray(at, Math.min(length, at + 8192)));
    return { blocks, normalized, offsets: offsets.subarray(0, length) };
  });
  const index = { hash: book.sha256, first, chapters, matches: new Map<string, ReaderLocation | null>() };
  if (first) editionIndexes.set(doc, index);
  return index;
}
function editionIndex(doc: ReaderRoot, book: ReaderDocument) { return edition(doc, book).chapters; }

/** Explicit edition anchors first; imported quotes are placed only when unique. */
export function matchReaderHighlight(doc: ReaderRoot, book: ReaderDocument, highlight: SavedHighlight): Range | undefined {
  const location = matchReaderLocation(doc, book, highlight);
  return location && readerLocationRange(doc, location);
}
/** Where a saved highlight sits in this edition, independent of which chapters are on screen. */
export function matchReaderLocation(doc: ReaderRoot, book: ReaderDocument, highlight: SavedHighlight): ReaderLocation | undefined {
  const { matches } = edition(doc, book);
  const key = `${highlight.sourceLocation ?? ""}\u0000${highlight.text}`;
  const known = matches.get(key);
  if (known !== undefined) return known ?? undefined;
  const location = locate(doc, book, highlight);
  matches.set(key, location ?? null);
  return location;
}
function locate(doc: ReaderRoot, book: ReaderDocument, highlight: SavedHighlight): ReaderLocation | undefined {
  const quote = normalizedQuote(highlight.text);
  if (!quote) return undefined;
  if (/^(?:epub|article):/u.test(highlight.sourceLocation ?? "")) {
    const [, hash] = highlight.sourceLocation!.split(":");
    const location = parseReaderLocation(highlight.sourceLocation);
    if (!location) return undefined;
    if (hash === book.sha256) {
      const range = readerLocationRange(doc, location);
      return range && normalizedQuote(range.toString()) === quote ? location : undefined;
    }
    // A deliberately attached replacement file may locate the unchanged quote,
    // but never inherits coordinates from a different edition or format.
  }
  const places = quotePlaces(doc, book, highlight.text, 2);
  return places.length === 1 ? parseReaderLocation(places[0]!.location) : undefined;
}
export interface ReaderHighlightCandidate { range: Range; chapter: number; location: string; excerpt: string }
interface QuotePlace { chapter: number; location: string; first: Element; startOffset: number; last: Element; endOffset: number }
/** Where a quote appears in this edition, as text offsets: no DOM ranges, so placing every saved highlight stays cheap. */
function quotePlaces(doc: ReaderRoot, book: ReaderDocument, text: string, limit: number): QuotePlace[] {
  const quote = normalizedQuote(text);
  if (!quote) return [];
  const found: QuotePlace[] = [];
  const chapters = editionIndex(doc, book);
  for (let chapter = 0; chapter < chapters.length; chapter++) {
    const { blocks, normalized, offsets } = chapters[chapter]!;
    let cursor = 0;
    while (cursor < normalized.length) {
      const start = normalized.indexOf(quote, cursor); if (start < 0) break;
      const rawStart = offsets[start]!; const rawEnd = offsets[start + quote.length - 1]! + 1;
      const first = blocks.find((block) => rawStart >= block.start && rawStart < block.start + block.length);
      const last = blocks.find((block) => rawEnd > block.start && rawEnd <= block.start + block.length);
      if (first && last) {
        const paragraph = Number(first.element.dataset.paragraph); const endParagraph = Number(last.element.dataset.paragraph);
        const startOffset = rawStart - first.start; const endOffset = rawEnd - last.start;
        found.push({ chapter, location: `${book.format === "article" ? "article" : "epub"}:${book.sha256}:${chapter}:${paragraph}:${startOffset}:${endParagraph}:${endOffset}`, first: first.element, startOffset, last: last.element, endOffset });
        if (found.length >= limit) return found;
      }
      cursor = start + 1;
    }
  }
  return found;
}
/** Explicit review may find an imported quote in several places or a new edition. */
export function readerHighlightCandidates(doc: ReaderRoot, book: ReaderDocument, text: string, limit = 100): ReaderHighlightCandidate[] {
  return quotePlaces(doc, book, text, limit).flatMap(({ chapter, location, first, startOffset, last, endOffset }) => {
    const range = rangeBetween(doc, first, startOffset, last, endOffset);
    return range ? [{ range, chapter, location, excerpt: first.textContent?.slice(Math.max(0, startOffset - 60), startOffset + 180) ?? "" }] : [];
  });
}

export function readerSelection(doc: Document, book: ReaderDocument) {
  const selection = doc.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return undefined;
  const range = selection.getRangeAt(0).cloneRange(); const text = range.toString().trim();
  if (!text || text.length > 100_000) return undefined;
  const blocks = Array.from(doc.querySelectorAll<HTMLElement>("[data-paragraph]"));
  const selected = blocks.filter((node) => range.intersectsNode(node));
  const first = selected[0]; const last = selected.at(-1);
  if (!first || !last || first.dataset.chapter !== last.dataset.chapter) return undefined;
  const offset = (element: Element, node: Node, position: number, fallback: number) => {
    if (!element.contains(node)) return fallback;
    const before = doc.createRange(); before.selectNodeContents(element); before.setEnd(node, position); return before.toString().length;
  };
  const start = offset(first, range.startContainer, range.startOffset, 0);
  const end = offset(last, range.endContainer, range.endOffset, last.textContent?.length ?? 0);
  return { text, range, sourceLocation: `${book.format === "article" ? "article" : "epub"}:${book.sha256}:${first.dataset.chapter}:${first.dataset.paragraph}:${start}:${last.dataset.paragraph}:${end}` };
}
