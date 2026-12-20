/**
 * A work, thread or set of statistics the tools returned in this answer, with
 * the link the app draws its card from. The reply names it as [[Title]] and
 * linkCards puts the link in, so the model never copies an id.
 */
export interface NamedCard {
  readonly title: string;
  readonly link: string;
  /** A work's medium id and its kind in words ("film", "Film"), to tell works that share a title apart. */
  readonly medium?: string;
  readonly kind?: string;
}

const NAME = /\[\[([^\n]+?)\]\](?!\])/gu;
const STATISTICS = /^statistics(?:\s*·.*)?$/iu;

const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase()
  .replace(/[‘’‛′]/gu, "'").replace(/[“”„″]/gu, "\"").replace(/[‐‑‒–—―]/gu, "-").replace(/\s+/gu, " ").trim();
const escapeLabel = (text: string) => text.replace(/[[\]\\]/gu, "\\$&");

/** The one card a name stands for: its title exactly, or the only one starting with it; a kind after " · " narrows works that share a title. */
function cardFor(name: string, cards: readonly NamedCard[]): NamedCard | undefined {
  if (STATISTICS.test(name.trim())) return cards.findLast((card) => card.link.startsWith("leaflogue://stats/"));
  const named = cards.filter((card) => !card.link.startsWith("leaflogue://stats/"));
  const unique = (pool: readonly NamedCard[]) => new Set(pool.map((card) => card.link)).size === 1 ? pool[0] : undefined;
  const titled = (title: string) => named.filter((card) => normalize(card.title) === title);
  // A title that itself holds " · " is matched whole first.
  const whole = titled(normalize(name));
  if (whole.length) return unique(whole);
  const split = name.lastIndexOf(" · ");
  const title = normalize(split > 0 ? name.slice(0, split) : name);
  const hint = split > 0 ? normalize(name.slice(split + 3)) : undefined;
  const ofKind = (pool: readonly NamedCard[]) => hint ? pool.filter((card) => [card.medium, card.kind].some((kind) => kind && normalize(kind) === hint)) : pool;
  const exact = titled(title);
  if (exact.length) return unique(ofKind(exact));
  return title.length >= 4 ? unique(ofKind(named.filter((card) => normalize(card.title).startsWith(title)))) : undefined;
}

function linkLine(line: string, cards: readonly NamedCard[]): string {
  // Code spans stay as written: only the parts between them are read.
  return line.split(/(`[^`]*`)/u).map((part) => part.startsWith("`") ? part : part.replace(NAME, (_, name: string) => {
    const card = cardFor(name, cards);
    return card ? `[${escapeLabel(card.title)}](${card.link})` : STATISTICS.test(name.trim()) ? "Statistics" : name;
  })).join("");
}

/**
 * The reply with each [[Name]] linked to the card the look-ups returned for
 * it, so the app shows it as a card on a line of its own and as a link inside
 * a sentence. A name no look-up returned, or one that could be either of two
 * works, stays as its words. Fenced code is left alone.
 */
export function linkCards(markdown: string, cards: readonly NamedCard[]): string {
  if (!markdown.includes("[[")) return markdown;
  let fenced = false;
  return markdown.split("\n").map((line) => {
    if (/^\s{0,3}(```|~~~)/u.test(line)) { fenced = !fenced; return line; }
    return fenced ? line : linkLine(line, cards);
  }).join("\n");
}
