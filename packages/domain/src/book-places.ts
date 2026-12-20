import type { ReaderDocument, ReaderTocEntry } from "@leaflogue/contracts";

/**
 * Anchors a reader keeps for itself: a Kobo span id, a file path or URI, an
 * EPUB CFI, a KOReader XPointer, or this app's own reader anchor. They locate a
 * passage for software but say nothing to a person.
 */
const MACHINE_ANCHOR = /^(?:span#|epub:|article:|epubcfi\(|file:|\/)|kobo\\?\.\d/iu;

/** A stored location worth showing, or nothing when only a machine could read it. */
export function readablePlace(location: string | undefined): string | undefined {
  const place = location?.trim();
  if (!place || MACHINE_ANCHOR.test(place)) return undefined;
  // One unbroken token with path or anchor punctuation ("OEBPS/ch3.xhtml", "#p12") is an anchor too.
  if (!/\s/u.test(place) && /[#/\\!:]/u.test(place)) return undefined;
  return place;
}

/** The passage being placed: its words, and the location its reader stored, if any. */
export interface PlacedPassage {
  readonly text: string;
  readonly sourceLocation?: string;
}

/** Words compared the way a reader sees them: case, spacing and curly quotes aside. */
function normalize(text: string): string {
  return text.toLocaleLowerCase("en").replace(/[‘’‛`]/gu, "'").replace(/[“”„]/gu, "\"").replace(/­/gu, "").replace(/\s+/gu, " ");
}

/**
 * The contents entry that names a chapter: the first entry for the last file at or
 * before it. Where a part's file holds just its one chapter, the chapter names it.
 * Sections inside the file ("2.1", "2.5 Conclusion") can't be told apart by where
 * they start, so the chapter's own heading stands for all of them.
 */
function tocHeading(toc: readonly ReaderTocEntry[], chapter: number): string | undefined {
  const file = toc.filter((item) => item.chapter <= chapter).at(-1)?.chapter;
  const group = toc.filter((item) => item.chapter === file);
  let pick = group[0];
  while (pick) {
    const depth = pick.depth + 1;
    const below = group.filter((item) => item.depth === depth);
    if (below.length !== 1) break;
    pick = below[0];
  }
  return pick?.title;
}

const OWN_ANCHOR =/^(?:epub|article):[^:]+:(\d+):(\d+)/u;

/**
 * Places passages in a linked book: the contents entry they fall under and how
 * far through the book they sit ("Chapter 3 · 42%"), or a PDF's page. The book's
 * text is prepared once, so many passages of one book are placed cheaply.
 */
export function bookPlacer(document: ReaderDocument): (passage: PlacedPassage) => string | undefined {
  const chapters = document.chapters.map((chapter) => normalize(chapter.text));
  const starts: number[] = [];
  let total = 0;
  for (const text of chapters) { starts.push(total); total += text.length; }
  const label = (chapter: number, offset: number): string | undefined => {
    const entry = document.chapters[chapter];
    if (!entry) return undefined;
    if (document.format === "pdf") return entry.title;
    const heading = tocHeading(document.toc ?? [], chapter) ?? readablePlace(entry.title);
    const percent = Math.max(1, Math.round(((starts[chapter]! + offset) / Math.max(total, 1)) * 100));
    return heading ? `${heading} · ${percent}%` : `${percent}%`;
  };
  return ({ text, sourceLocation }) => {
    const own = sourceLocation?.match(OWN_ANCHOR);
    if (own) {
      const chapter = Number(own[1]);
      const paragraphs = document.chapters[chapter]?.paragraphs ?? [];
      const offset = paragraphs.slice(0, Number(own[2])).reduce((sum, paragraph) => sum + normalize(paragraph).length + 1, 0);
      return label(chapter, offset);
    }
    const words = normalize(text).trim();
    // A word or two could be anywhere in the book, so too short a passage gets no place rather than a wrong one.
    if (words.length < 12) return undefined;
    // The opening words find it; a shorter opening still finds a passage that runs past its chapter's end.
    for (const needle of new Set([words.slice(0, 80), words.slice(0, 40)])) {
      for (let chapter = 0; chapter < chapters.length; chapter += 1) {
        const at = chapters[chapter]!.indexOf(needle);
        if (at >= 0) return label(chapter, at);
      }
    }
    return undefined;
  };
}

/** One passage's place in a linked book; see bookPlacer for placing many. */
export function placeInDocument(document: ReaderDocument, passage: PlacedPassage): string | undefined {
  return bookPlacer(document)(passage);
}
