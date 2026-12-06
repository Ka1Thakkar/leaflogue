import { forwardRef, Fragment, memo, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import type { BookId, HighlightId } from "@leaflogue/contracts";
import { useReaderJump } from "./reader-jump";
import remarkGfm from "remark-gfm";

function openLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
  // The renderer never navigates. The main process confirms with the reader
  // and opens only credential-free https links in their browser.
  event.preventDefault();
  void window.leaflogue.system.openExternal(href).catch(() => undefined);
}

/** `leaflogue://read/<book>?highlight=<quote>`: the Assistant's link to a quote's place in the reader. */
const READER_LINK = /^leaflogue:\/\/read\/([\da-f-]{36})\?highlight=([\da-f-]{36})$/iu;
/** Links the app handles itself survive; everything else goes through the usual safe filter. */
const urlTransform = (url: string) => READER_LINK.test(url) ? url : defaultUrlTransform(url);

/** Opens the book in the side reader at the quote; where there is no reader (the web), it stays words. */
function ReaderLink({ bookId, highlightId, children }: { readonly bookId: BookId; readonly highlightId: HighlightId; readonly children: ReactNode }) {
  const showReaderAt = useReaderJump();
  if (!showReaderAt || !window.leaflogue.reader) return <span>{children}</span>;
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

const components: Components = {
  a({ href, children }) {
    const reader = href && READER_LINK.exec(href);
    if (reader) return <ReaderLink bookId={reader[1] as BookId} highlightId={reader[2] as HighlightId}>{children}</ReaderLink>;
    if (!href || !/^https:\/\//iu.test(href)) return <span>{children}</span>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" onClick={(event) => openLink(event, href)} title={href}>
        {children}
        <span className="sr-only"> (opens in your browser after confirmation)</span>
      </a>
    );
  },
  // Remote images stay blocked by the content policy, so show their words.
  img({ alt }) {
    return alt ? <span>{alt}</span> : null;
  },
};

const plugins = [remarkGfm];

/**
 * Reader-written Markdown with raw HTML dropped and links kept inside the app.
 * Memoised, so a growing conversation only parses the message that changed.
 */
export const MarkdownText = memo(forwardRef<HTMLDivElement, { readonly text: string; readonly className?: string; readonly id?: string }>(
  function MarkdownText({ text, className, id }, ref) {
    return (
      <div ref={ref} id={id} className={className}>
        <ReactMarkdown remarkPlugins={plugins} skipHtml urlTransform={urlTransform} components={components}>
          {text}
        </ReactMarkdown>
      </div>
    );
  },
));

/** Words from a book, shown as written: paragraphs and line breaks kept, nothing read as Markdown. */
export const PlainText = forwardRef<HTMLDivElement, { readonly text: string; readonly className?: string; readonly id?: string }>(
  function PlainText({ text, className, id }, ref) {
    const paragraphs = text.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);
    return (
      <div ref={ref} id={id} className={className}>
        {paragraphs.map((paragraph, index) => (
          <p key={index}>
            {paragraph.split(/\s*\n\s*/u).map((line, lineIndex) => (
              <Fragment key={lineIndex}>{lineIndex > 0 && <br />}{line}</Fragment>
            ))}
          </p>
        ))}
      </div>
    );
  },
);
