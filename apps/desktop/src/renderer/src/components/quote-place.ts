import { useEffect, useState } from "react";
import { MAX_READER_PLACES_BOOKS, type BookId, type QuoteLocation } from "@leaflogue/contracts";
import { describeQuoteLocation, readablePlace } from "@leaflogue/domain";
import { onAnnotationsChanged } from "./annotations-changed";

/** A quote as far as placing it goes: its own mark, the place its reader stored, and the book whose file can place it. */
export interface PlaceableQuote {
  readonly id: string;
  readonly bookId: BookId;
  readonly location?: QuoteLocation;
  readonly sourceLocation?: string;
  /** Set for quotes from films, songs and the rest; only a book has a file to search. */
  readonly medium?: string;
}

/** Places found in linked book files, by highlight, and the books already asked about. */
const found = new Map<string, string>();
const asked = new Map<BookId, Promise<void>>();
let queued: BookId[] = [];
let flushing: Promise<void> | undefined;

/** Every card on a page asks at once, so their books go to the linked files in as few requests as fit. */
function lookUp(bookId: BookId): Promise<void> {
  const known = asked.get(bookId);
  if (known) return known;
  queued.push(bookId);
  flushing ??= Promise.resolve().then(async () => {
    flushing = undefined;
    const books = queued;
    queued = [];
    for (let start = 0; start < books.length; start += MAX_READER_PLACES_BOOKS) {
      const places: Readonly<Record<string, string>> = await window.leaflogue.reader?.places?.(books.slice(start, start + MAX_READER_PLACES_BOOKS)).catch(() => ({})) ?? {};
      for (const [id, place] of Object.entries(places)) found.set(id, place);
    }
  });
  asked.set(bookId, flushing);
  return flushing;
}

// An edited quote, a reviewed location or a newly linked file can move a place, so ask afresh.
let listening = false;
function forgetOnChange() {
  if (listening) return;
  listening = true;
  onAnnotationsChanged(() => { found.clear(); asked.clear(); });
}

/**
 * Where a quote sits, in words a person reads: its own mark, else the place its
 * reader stored when that reads well, else where its words fall in the book's
 * linked file. A raw anchor (a Kobo span, a file path) is never shown.
 */
export function useQuotePlace(quote: PlaceableQuote | undefined): string | undefined {
  const own = quote?.location ? describeQuoteLocation(quote.location) : readablePlace(quote?.sourceLocation);
  const searchable = quote !== undefined && !own && !quote.medium && typeof window.leaflogue.reader?.places === "function";
  const id = quote?.id ?? "";
  const bookId = quote?.bookId;
  const [place, setPlace] = useState(() => searchable ? found.get(id) : undefined);
  // Bumped when annotations change, after the cache above is cleared, so a card already on screen asks again.
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!searchable) return;
    forgetOnChange();
    return onAnnotationsChanged(() => setGeneration((value) => value + 1));
  }, [searchable]);
  useEffect(() => {
    if (!searchable || !bookId) return;
    let current = true;
    void lookUp(bookId).then(() => { if (current) setPlace(found.get(id)); });
    return () => { current = false; };
  }, [searchable, bookId, id, generation]);
  return own ?? (searchable ? place : undefined);
}
