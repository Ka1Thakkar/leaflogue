import { forwardRef, Fragment, memo, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import type { BookId, HighlightId, ThreadId, WorkId } from "@leaflogue/contracts";
import { href as route } from "../router";
import { ThreadCard, WorkCards, type CardItem } from "./AssistantCards";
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
/** `leaflogue://work/<id>` and `leaflogue://thread/<id>`: a work or thread the Assistant shows as a card. */
const CARD_LINK = /^leaflogue:\/\/(work|thread)\/([\da-f-]{36})$/iu;
/** Links the app handles itself survive; everything else goes through the usual safe filter. */
const urlTransform = (url: string) => READER_LINK.test(url) || CARD_LINK.test(url) ? url : defaultUrlTransform(url);

/** Opens the book in the side reader at the quote; where there is no reader (the web), it stays words. */
function ReaderLink({ bookId, highlightId, children, onlyWithReader }: { readonly bookId: BookId; readonly highlightId: HighlightId; readonly children: ReactNode; readonly onlyWithReader?: boolean }) {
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

const components: Components = {
  a({ href, children, node }) {
    const reader = href && READER_LINK.exec(href);
    // A quote card's "Open" means nothing where there is no reader, so it goes.
    if (reader) return <ReaderLink bookId={reader[1] as BookId} highlightId={reader[2] as HighlightId} onlyWithReader={node?.properties?.dataQuoteOpen !== undefined}>{children}</ReaderLink>;
    // Named inside a sentence, a work or thread is a plain link to its page.
    const card = href && CARD_LINK.exec(href);
    if (card) return <a href={card[1]!.toLowerCase() === "work" ? route.work(card[2] as WorkId) : route.thread(card[2] as ThreadId)}>{children}</a>;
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
  // The cards cardLines made, and every other div as it was.
  div({ node, children, ...rest }) {
    const kind = node?.properties?.dataCards;
    const items = kind ? JSON.parse(String(node?.properties?.dataItems)) as CardItem[] : [];
    if (kind === "works") return <WorkCards items={items} />;
    if (kind === "thread") return <ThreadCard item={items[0]!} />;
    return <div {...rest}>{children}</div>;
  },
};

const plugins = [remarkGfm];

/** The little of the HTML tree the quote plugin reads. */
interface HastNode { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] }

/** An attribution opens with a dash: "— Author, Title". */
const ATTRIBUTION = /^\s*[—―]\s/u;
/** The same, on its own line at the end of the quote's words. */
const ATTRIBUTION_LINE = /\n\s*(?=[—―]\s)/u;

const textOf = (node: HastNode): string => node.value ?? node.children?.map(textOf).join("") ?? "";

/** Splits "words\n— Author, Title" into the words and a paragraph of their own for the attribution. */
function splitAttribution(paragraph: HastNode): HastNode[] {
  const children = paragraph.children ?? [];
  const at = children.findIndex((child) => child.type === "text" && ATTRIBUTION_LINE.test(child.value ?? ""));
  if (at < 0) return [paragraph];
  const [before = "", after = ""] = (children[at]!.value ?? "").split(ATTRIBUTION_LINE, 2);
  return [
    { ...paragraph, children: [...children.slice(0, at), { type: "text", value: before }] },
    { type: "element", tagName: "p", properties: {}, children: [{ type: "text", value: after }, ...children.slice(at + 1)] },
  ];
}

const element = (tagName: string, properties: Record<string, unknown>, children: HastNode[]): HastNode => ({ type: "element", tagName, properties, children });
const text = (value: string): HastNode => ({ type: "text", value });

/**
 * "— Title · Author" becomes the source strip under a quote: the title in bold,
 * then the author and any location. A link to the quote's place in the reader
 * moves to an open icon at the end of the strip.
 */
function sourceStrip(citation: HastNode): HastNode[] {
  const source = textOf(citation).replace(ATTRIBUTION, "").trim();
  const split = source.indexOf(" · ");
  const words = split > 0 ? [element("strong", {}, [text(source.slice(0, split))]), text(source.slice(split))] : [text(source)];
  const link = (citation.children ?? []).find((child) => child.tagName === "a" && READER_LINK.test(String(child.properties?.href ?? "")));
  return [
    element("span", { className: ["ui-quote-source"] }, words),
    // An icon, named for screen readers and on hover.
    ...(link ? [element("a", { href: link.properties!.href, dataQuoteOpen: "", title: "Open in the reader" }, [element("span", { className: ["sr-only"] }, [text(`Open ${source} in the reader`)])])] : []),
  ];
}

/**
 * Marks the attribution that closes a quoted passage, so a quote reads as the
 * words and, under them, who said them and where.
 */
function quoteAttributions() {
  /** An attribution written as the paragraph after the quote belongs inside it. */
  const takeInAttribution = (parent: HastNode, index: number) => {
    const siblings = parent.children!;
    const next = siblings.findIndex((child, at) => at > index && !(child.type === "text" && !child.value?.trim()));
    const paragraph = siblings[next];
    if (next < 0 || paragraph?.tagName !== "p" || !ATTRIBUTION.test(textOf(paragraph))) return;
    siblings.splice(index + 1, next - index);
    siblings[index]!.children!.push({ type: "text", value: "\n" }, paragraph);
  };
  const visit = (node: HastNode) => {
    node.children?.forEach((child, index) => { if (child.tagName === "blockquote" && child.children) takeInAttribution(node, index); });
    node.children?.forEach(visit);
    if (node.tagName !== "blockquote" || !node.children) return;
    const last = node.children.findLastIndex((child) => child.tagName === "p");
    if (last < 0) return;
    const parts = splitAttribution(node.children[last]!);
    const citation = parts.at(-1)!;
    if (!ATTRIBUTION.test(textOf(citation))) return;
    citation.properties = { ...citation.properties, className: ["ui-quote-citation"] };
    citation.children = sourceStrip(citation);
    node.children.splice(last, 1, ...parts.flatMap((part, index) => index ? [{ type: "text", value: "\n" }, part] : [part]));
  };
  return (tree: HastNode) => { visit(tree); };
}

type Card = CardItem & { readonly kind: "work" | "thread" };

/** The cards a paragraph or list item holds, if card links are all it holds; otherwise undefined. */
function cardsIn(node: HastNode): Card[] | undefined {
  const cards: Card[] = [];
  for (const child of node.children ?? []) {
    if (child.type === "text" && !child.value?.trim()) continue;
    if (child.tagName === "br") continue;
    // A list item's single paragraph, as a loose list writes it.
    const nested = child.tagName === "p" ? cardsIn(child) : undefined;
    if (nested) { cards.push(...nested); continue; }
    const match = child.tagName === "a" ? CARD_LINK.exec(String(child.properties?.href ?? "")) : null;
    if (!match) return undefined;
    cards.push({ kind: match[1]!.toLowerCase() as Card["kind"], id: match[2]!.toLowerCase(), title: textOf(child).trim() });
  }
  return cards.length ? cards : undefined;
}

/** The divs MarkdownText's components show as cards: works one after another make one list. */
function cardElements(cards: readonly Card[]): HastNode[] {
  const out: HastNode[] = [];
  let works: CardItem[] = [];
  const flush = () => { if (works.length) out.push(element("div", { dataCards: "works", dataItems: JSON.stringify(works) }, [])); works = []; };
  for (const { kind, id, title } of cards) {
    if (kind === "work") { if (!works.some((work) => work.id === id)) works.push({ id, title }); continue; }
    flush();
    out.push(element("div", { dataCards: "thread", dataItems: JSON.stringify([{ id, title }]) }, []));
  }
  flush();
  return out;
}

/**
 * A line holding nothing but a link to a work or thread becomes its card, and
 * lines of them one after another (or a list of them) one card listing them all.
 * A link inside a sentence stays a link.
 */
function cardLines() {
  const visit = (node: HastNode) => {
    const children = node.children;
    if (!children) return;
    const out: HastNode[] = [];
    let run: Card[] = [];
    let gap: HastNode[] = [];
    const flush = () => { if (run.length) out.push(...cardElements(run)); run = []; out.push(...gap); gap = []; };
    for (const child of children) {
      // Blank text between blocks joins a run rather than ending it.
      if (child.type === "text" && !child.value?.trim()) { (run.length ? gap : out).push(child); continue; }
      const isList = child.tagName === "ul" || child.tagName === "ol";
      const items = isList ? child.children?.filter((item) => item.tagName === "li") ?? [] : [];
      const cards = child.tagName === "p" ? cardsIn(child)
        : isList && items.length ? items.map(cardsIn).reduce<Card[] | undefined>((all, each) => all && each ? [...all, ...each] : undefined, [])
        : undefined;
      if (cards) { run.push(...cards); gap = []; continue; }
      flush();
      visit(child);
      out.push(child);
    }
    flush();
    node.children = out;
  };
  return (tree: HastNode) => { visit(tree); };
}

const htmlPlugins = [quoteAttributions, cardLines];

/**
 * Reader-written Markdown with raw HTML dropped and links kept inside the app.
 * Memoised, so a growing conversation only parses the message that changed.
 */
export const MarkdownText = memo(forwardRef<HTMLDivElement, { readonly text: string; readonly className?: string; readonly id?: string }>(
  function MarkdownText({ text, className, id }, ref) {
    return (
      <div ref={ref} id={id} className={className}>
        <ReactMarkdown remarkPlugins={plugins} rehypePlugins={htmlPlugins} skipHtml urlTransform={urlTransform} components={components}>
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
