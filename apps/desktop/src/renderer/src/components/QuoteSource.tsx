import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import type { BookId, Highlight, HighlightId } from "@leaflogue/contracts";
import { Icon } from "@leaflogue/ui";
import { href as route } from "../router";
import { Thumb, useWorks } from "./AssistantCards";
import { onAnnotationsChanged } from "./annotations-changed";
import { useQuotePlace } from "./quote-place";
import { useReaderJump } from "./reader-jump";
import { creatorsLabel, useArtWash } from "./shared";

/** Opens the book in the side reader at the quote; where there is no reader (the web), it stays words. */
export function ReaderLink({ bookId, highlightId, children, onlyWithReader }: { readonly bookId: BookId; readonly highlightId: HighlightId; readonly children: ReactNode; readonly onlyWithReader?: boolean }) {
  const showReaderAt = useReaderJump();
  if (!showReaderAt || !window.leaflogue.reader) return onlyWithReader ? null : <span>{children}</span>;
  const open = async (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const works = window.leaflogue.works;
    const title = (works?.getMany ? (await works.getMany([bookId]).catch(() => []))[0]?.title : undefined)
      ?? (await window.leaflogue.library.getBookContents(bookId).catch(() => undefined))?.book.title ?? "Book";
    // The reader opens the attached file; a link that no longer resolves says so in the panel.
    await window.leaflogue.reader?.open(bookId).catch(() => undefined);
    showReaderAt(bookId, title, highlightId);
  };
  return <a href={`#/library/${bookId}?highlight=${highlightId}`} data-reader-link="" onClick={(event) => void open(event)}>{children}</a>;
}

/** A work's kept quotes, read once for every quote of it a reply cites, and again after an edit. */
const kept = new Map<BookId, Promise<readonly Highlight[]>>();
let listening = false;

function keptQuotes(bookId: BookId): Promise<readonly Highlight[]> {
  if (!listening) { listening = true; onAnnotationsChanged(() => kept.clear()); }
  const known = kept.get(bookId);
  if (known) return known;
  const quotes = window.leaflogue.library.getBookContents(bookId).then((contents): readonly Highlight[] => contents?.highlights ?? [], (): readonly Highlight[] => []);
  kept.set(bookId, quotes);
  return quotes;
}

function useKeptQuote(bookId: BookId, highlightId: HighlightId): Highlight | undefined {
  const [quote, setQuote] = useState<Highlight>();
  useEffect(() => {
    let current = true;
    void keptQuotes(bookId).then((quotes) => { if (current) setQuote(quotes.find((item) => item.id === highlightId)); });
    return () => { current = false; };
  }, [bookId, highlightId]);
  return quote;
}

/**
 * The source strip under a quote the Assistant cites, drawn from the library
 * rather than the reply's words: the work's cover, title, maker and where the
 * quote sits, then a way to it (the reader at the quote when the book's file is
 * attached, else the work's page at the quote). Until the work is read, or if it
 * has gone, the reply's own words stand in.
 */
export function QuoteSource({ bookId, highlightId, inReader, children }: { readonly bookId: BookId; readonly highlightId: HighlightId; readonly inReader: boolean; readonly children: ReactNode }) {
  const work = useWorks([bookId])?.get(bookId);
  const quote = useKeptQuote(bookId, highlightId);
  const place = useQuotePlace(quote && { id: quote.id, bookId: quote.bookId, ...(quote.location ? { location: quote.location } : {}), ...(quote.sourceLocation ? { sourceLocation: quote.sourceLocation } : {}), ...(work && work.medium !== "book" ? { medium: work.medium } : {}) });
  const showReaderAt = useReaderJump();
  const maker = work ? creatorsLabel(work) : undefined;
  const label = work ? `Open this quote in ${work.title}` : "Open this quote";
  const words = work ? [work.title, maker, place].filter(Boolean).join(" · ") : undefined;
  const { props: wash, onArt } = useArtWash();
  return <>
    {/* A faint wash of the work's cover behind the strip, as the work's own cards have. */}
    {work && <span className="ll-art-wash" data-quote-wash="" aria-hidden="true" {...wash} />}
    {work ? <Thumb work={work} onArt={onArt} /> : <Icon name="book" size={14} aria-hidden="true" />}
    <span className="ui-quote-source">{work ? <><strong>{work.title}</strong>{words!.slice(work.title.length)}</> : children}</span>
    {inReader && showReaderAt && window.leaflogue.reader
      ? <ReaderLink bookId={bookId} highlightId={highlightId}><span className="sr-only">{label}</span></ReaderLink>
      : <a href={route.page({ id: bookId, medium: work?.medium ?? "book" }, { highlightId })} title={label}><span className="sr-only">{label}</span></a>}
  </>;
}
