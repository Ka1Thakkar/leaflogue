/**
 * A quote the tools returned in this answer, with the link that cites it.
 * The app keeps these for one answer and matches the reply's quotes against
 * them, so a quote the Assistant wrote without its link still gets its source.
 */
export interface CitedQuote {
  readonly text: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly location?: string;
  readonly link: string;
}

/** Quotes shorter than this say too little to be told apart. */
const MIN_LENGTH = 20;
const QUOTE_LINK = /leaflogue:\/\/(?:quote|read)\//u;
const BLOCKQUOTE = /^ {0,3}> ?/u;
/** An attribution opens with a dash: "— Title · Author". */
const ATTRIBUTION = /^\s*[—―–]\s/u;

/** Case, curly quotes, dashes, emphasis and spacing set aside, so the reply's typography never hides a match. */
function normalize(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase()
    .replace(/[‘’‛′]/gu, "'").replace(/[“”„″]/gu, "\"").replace(/[‐‑‒–—―]/gu, "-")
    .replace(/[*_`]/gu, "").replace(/\s+/gu, " ").trim();
}

const trimQuotes = (text: string) => text.replace(/^["'\s]+|["'\s]+$/gu, "");

/** The quote's words in the pieces it kept: an ellipsis marks words left out. */
function partsOf(words: string): readonly string[] {
  return trimQuotes(normalize(words)).split(/\s*(?:…|\.\.\.)\s*/u).map(trimQuotes).filter((part) => part.length >= 4);
}

/** Whether a returned quote holds every part, in order. */
function holds(text: string, parts: readonly string[]): boolean {
  const kept = normalize(text);
  let from = 0;
  for (const part of parts) {
    const at = kept.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

/** The one quote these words are from: the only one holding them, or the one the citation names; never a guess. */
function match(quotes: readonly CitedQuote[], words: string, said: string): CitedQuote | undefined {
  const parts = partsOf(words);
  if (parts.join(" ").length < MIN_LENGTH) return undefined;
  const holding = [...new Map(quotes.filter((quote) => holds(quote.text, parts)).map((quote) => [quote.link, quote])).values()];
  if (holding.length === 1) return holding[0];
  const named = holding.filter((quote) => said && normalize(said).includes(normalize(quote.title)));
  return named.length === 1 ? named[0] : undefined;
}

const escapeLabel = (text: string) => text.replace(/[[\]\\]/gu, "\\$&");
const citationOf = (quote: CitedQuote) =>
  `— [${escapeLabel([quote.title, quote.authors.join(", "), quote.location].filter(Boolean).join(" · "))}](${quote.link})`;

/**
 * The reply with each quote it wrote without a link cited from the quotes the
 * tools returned: a citation by title alone is replaced, a missing one added
 * as the quote's last line. Quotes that already link, that no tool returned,
 * or that more than one returned quote could be, are left as written.
 */
export function citeQuotes(markdown: string, quotes: readonly CitedQuote[]): string {
  if (quotes.length === 0 || !markdown.includes(">")) return markdown;
  const lines = markdown.split("\n");
  for (let start = 0; start < lines.length; start++) {
    if (!BLOCKQUOTE.test(lines[start]!)) continue;
    let end = start;
    while (end + 1 < lines.length && BLOCKQUOTE.test(lines[end + 1]!)) end++;
    const block = lines.slice(start, end + 1);
    const next = start;
    start = end;
    if (block.some((line) => QUOTE_LINK.test(line))) continue;
    const content = block.map((line) => line.replace(BLOCKQUOTE, ""));
    // The attribution: the quote's last line, or the line just after it (a blank line between).
    const lastLine = content.findLastIndex((line) => line.trim());
    const inside = lastLine >= 0 && ATTRIBUTION.test(content[lastLine]!) ? next + lastLine : undefined;
    const after = [end + 1, end + 2].find((at) => at < lines.length && lines.slice(end + 1, at).every((line) => !line.trim()) && ATTRIBUTION.test(lines[at]!));
    if (after !== undefined && QUOTE_LINK.test(lines[after]!)) continue;
    const attribution = inside ?? after;
    const words = content.filter((_, index) => next + index !== inside).join(" ");
    const said = attribution === undefined ? "" : lines[attribution]!.replace(BLOCKQUOTE, "");
    const found = match(quotes, words, said);
    if (!found) continue;
    const citation = citationOf(found);
    if (inside !== undefined) lines[inside] = `> ${citation}`;
    else if (after !== undefined) lines[after] = citation;
    else { lines.splice(end + 1, 0, `> ${citation}`); start = end + 1; }
  }
  return lines.join("\n");
}
