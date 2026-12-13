import type { CSSProperties, ReactNode } from "react";

/**
 * A published passage as it appears on someone else's page: the card a host's
 * embed page draws, and the same card the Publish dialog previews. Hosts that
 * serve public passages (such as Libredex) render it at /embed/<id>, reading
 * the options below from the page's query string.
 */

export type EmbedTheme = "system" | "light" | "dark";
export type EmbedBackground = "card" | "transparent";
/** The scale of the card's text and spacing. Its width is the frame's; its height fits the passage. */
export type EmbedSize = "small" | "regular" | "large";

/**
 * Colours a site can pass to match its own design, as six-digit hex without
 * the "#" (in the address: card=, text=, accent=). Each one left out keeps
 * the theme's own; the softer tones are mixed from the text and card colours.
 */
export interface EmbedColours {
  /** The card's fill, and what the softer tones are mixed toward. */
  readonly card?: string;
  /** The passage and title. */
  readonly text?: string;
  /** The opening quotation mark and the link's hover. */
  readonly accent?: string;
}

export interface EmbedOptions {
  /** The colours the card uses; "system" follows the visitor's light or dark setting. */
  readonly theme: EmbedTheme;
  /** "transparent" drops the card's fill and edge so the passage sits on the page behind it. */
  readonly background: EmbedBackground;
  /** Show the reflections published with the passage. */
  readonly notes: boolean;
  /** The text size, from the address's size=small|large; regular when left out. */
  readonly size?: EmbedSize;
  /** A site's own colours, over the theme's. */
  readonly colours?: EmbedColours;
  /**
   * A different look for the passage's own page, which the credit opens
   * (pageTheme=, pageCard=, pageText=, pageAccent=). The embed ignores it.
   */
  readonly page?: PageLook;
}

/** The passage page's own theme and colours, over the embed's. */
export interface PageLook {
  readonly theme?: EmbedTheme;
  readonly colours?: EmbedColours;
}

export const DEFAULT_EMBED_OPTIONS: EmbedOptions = Object.freeze({ theme: "system", background: "card", notes: false, size: "regular" });

const COLOUR_KEYS = ["card", "text", "accent"] as const;
const HEX = /^[0-9a-f]{6}$/i;

/** A colour as the address carries it (six hex digits, with or without "#"), or nothing if it isn't one. */
export function embedColour(value: string | undefined): string | undefined {
  const bare = value?.trim().replace(/^#/, "");
  return bare && HEX.test(bare) ? bare.toLowerCase() : undefined;
}

/** Whether a hex colour reads better under white text than black (WCAG relative luminance). */
function isDark(hex: string): boolean {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return 1.05 / (luminance + 0.05) > (luminance + 0.05) / 0.05;
}

/**
 * The theme a card is drawn in. A site that sets its own card or text colour
 * but no theme gets the theme that colour belongs to, not the visitor's: dark
 * text on the dark theme's card (or the reverse) would be unreadable.
 */
export function embedTheme(theme: EmbedTheme, colours: EmbedColours | undefined): EmbedTheme {
  if (theme !== "system") return theme;
  const card = embedColour(colours?.card);
  if (card) return isDark(card) ? "dark" : "light";
  const text = embedColour(colours?.text);
  if (text) return isDark(text) ? "light" : "dark";
  return "system";
}

/** The message an embed posts to the page around it, so that page can size the frame to fit. */
export const EMBED_HEIGHT_MESSAGE = "embed-height";

type Query = URLSearchParams | Readonly<Record<string, string | readonly string[] | undefined>>;

function first(query: Query, key: string): string | undefined {
  if (query instanceof URLSearchParams) return query.get(key) ?? undefined;
  const value = query[key];
  return typeof value === "string" ? value : value?.[0];
}

/** Reads an embed page's options from its query string; anything unknown falls back to the default. */
export function parseEmbedOptions(query: Query): EmbedOptions {
  const colours = readColours(query, "");
  const page = { ...withTheme(readTheme(first(query, "pageTheme"))), ...withColours(readColours(query, "page")) };
  const size = first(query, "size");
  return {
    theme: readTheme(first(query, "theme")) ?? "system",
    background: first(query, "background") === "transparent" ? "transparent" : "card",
    notes: first(query, "notes") === "1",
    size: size === "small" || size === "large" ? size : "regular",
    ...withColours(colours),
    ...(Object.keys(page).length ? { page } : {}),
  };
}

const readTheme = (value: string | undefined): EmbedTheme | undefined => value === "light" || value === "dark" ? value : undefined;
const withTheme = (theme: EmbedTheme | undefined) => theme ? { theme } : {};
const withColours = (colours: EmbedColours) => Object.keys(colours).length ? { colours } : {};
/** The address key for a colour: card, or pageCard for the passage page's own. */
const colourKey = (prefix: "" | "page", key: typeof COLOUR_KEYS[number]) => prefix ? `${prefix}${key[0]!.toUpperCase()}${key.slice(1)}` : key;

function readColours(query: Query, prefix: "" | "page"): EmbedColours {
  return Object.fromEntries(COLOUR_KEYS.flatMap((key) => {
    const colour = embedColour(first(query, colourKey(prefix, key)));
    return colour ? [[key, colour]] : [];
  })) as EmbedColours;
}

function withQuery(base: string, query: URLSearchParams): string {
  const search = query.toString();
  return search ? `${base}?${search}` : base;
}

function setColours(query: URLSearchParams, colours: EmbedColours | undefined, prefix: "" | "page" = "") {
  for (const key of COLOUR_KEYS) {
    const colour = embedColour(colours?.[key]);
    if (colour) query.set(colourKey(prefix, key), colour);
  }
}

/**
 * The passage page's look: its own theme and colours where the site gave
 * them, the embed's otherwise. Page colours without a page theme let those
 * colours pick the theme, rather than inheriting one chosen for the embed's.
 */
export function pageLook(options: Pick<EmbedOptions, "theme" | "colours" | "page">): Required<Pick<EmbedOptions, "theme">> & Pick<EmbedOptions, "colours"> {
  const own = options.page?.colours ?? {};
  const colours = { ...options.colours, ...own };
  const theme = options.page?.theme ?? (Object.keys(own).length ? "system" : options.theme);
  return { theme, ...withColours(colours) };
}

/** The embed page's address with the chosen options; defaults are left out so the address stays short. */
export function embedSource(base: string, options: EmbedOptions): string {
  const query = new URLSearchParams();
  if (options.theme !== "system") query.set("theme", options.theme);
  if (options.background === "transparent") query.set("background", "transparent");
  if (options.notes) query.set("notes", "1");
  if (options.size && options.size !== "regular") query.set("size", options.size);
  setColours(query, options.colours);
  if (options.page?.theme) query.set("pageTheme", options.page.theme);
  setColours(query, options.page?.colours, "page");
  return withQuery(base, query);
}

/**
 * The passage's own page (/p/<id>), which an embed's credit opens, in the
 * look the embedding site chose for it (see pageLook). The page reads it back
 * with parseEmbedOptions; its layout ignores the rest.
 */
export function passagePageSource(base: string, options: Pick<EmbedOptions, "theme" | "colours" | "page">): string {
  const { theme, colours } = pageLook(options);
  const query = new URLSearchParams();
  if (theme !== "system") query.set("theme", theme);
  setColours(query, colours);
  return withQuery(base, query);
}

const attribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * The code a reader pastes into a page. The frame starts at a typical card
 * height; the script beside it resizes the frame to the card's real height
 * when the embed reports it. Pages that strip scripts still show the card.
 */
export function embedCode(src: string, title: string): string {
  const frame = `<iframe src="${attribute(src)}" title="${attribute(`Passage from ${title}`)}" loading="lazy" data-leaflogue-embed style="display:block;width:100%;max-width:640px;height:240px;border:0;color-scheme:normal"></iframe>`;
  const script = `<script>addEventListener("message",function(e){var d=e.data;if(!d||d.type!=="${EMBED_HEIGHT_MESSAGE}"||!(d.height>0&&d.height<5000))return;document.querySelectorAll("iframe[data-leaflogue-embed]").forEach(function(f){if(f.contentWindow===e.source)f.style.height=Math.ceil(d.height)+"px"})});</script>`;
  return `${frame}\n${script}`;
}

/**
 * Tells the page around an embed how tall the embed's content is, now and
 * whenever it changes (fonts loading, a narrower frame wrapping more lines).
 * Measure the content, not the document: the document fills the frame, so it
 * would only echo the frame's current height. Returns a function that stops.
 */
export function reportEmbedHeight(content: HTMLElement, target: Window = window): () => void {
  if (target.parent === target) return () => {};
  let last = 0;
  const send = () => {
    const style = target.getComputedStyle(content);
    const height = Math.ceil(content.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom));
    if (height === last) return;
    last = height;
    target.parent.postMessage({ type: EMBED_HEIGHT_MESSAGE, height }, "*");
  };
  send();
  const observer = new ResizeObserver(send);
  observer.observe(content);
  void target.document.fonts?.ready.then(send);
  return () => observer.disconnect();
}

export interface EmbedNote {
  readonly body: ReactNode;
  readonly ai: boolean;
}

/** Leaflogue's leaf, drawn in the current text colour. */
function Leaf() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 19C5 10 10 5 20 5c0 10-5 15-14 15M5 19l8-8" />
    </svg>
  );
}

/** A site's colours as the card's custom properties. Only validated hex reaches the style, so a crafted address can't inject CSS. */
function customColours(colours: EmbedColours | undefined) {
  const style = Object.fromEntries(COLOUR_KEYS.flatMap((key) => {
    const colour = embedColour(colours?.[key]);
    return colour ? [[`--embed-custom-${key}`, `#${colour}`]] : [];
  })) as CSSProperties;
  return Object.keys(style).length > 0 ? { "data-custom": "", style } : {};
}

/**
 * The page around a passage on its own public page: it fills the window in
 * the card's theme, or in the colours the embedding site passed on, so the
 * page a visitor opens from an embed still looks like that site.
 */
export function PassagePage({ theme, colours, children }: {
  readonly theme: EmbedTheme;
  readonly colours?: EmbedColours | undefined;
  readonly children: ReactNode;
}) {
  return <div className="ll-passage-page" data-theme={embedTheme(theme, colours)} {...customColours(colours)}>{children}</div>;
}

/**
 * The passage card. Needs passage-embed.css. Pure markup, so a host can draw
 * it on the server; `href` is the passage's public page, which the
 * Leaflogue credit links to.
 */
export function PassageEmbed({ passage, title, authors, notes = [], href, theme, background, size = "regular", colours }: {
  readonly passage: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly notes?: readonly EmbedNote[];
  readonly href?: string;
  readonly theme: EmbedTheme;
  readonly background: EmbedBackground;
  readonly size?: EmbedSize | undefined;
  readonly colours?: EmbedColours | undefined;
}) {
  return (
    <figure className="ll-passage-embed" data-theme={embedTheme(theme, colours)} data-background={background} data-size={size} {...customColours(colours)}>
      <blockquote className="ll-passage-embed-quote">{passage}</blockquote>
      {notes.length > 0 && (
        <div className="ll-passage-embed-notes">
          {notes.map((note, index) => (
            <section key={index} className="ll-passage-embed-note" aria-label={note.ai ? "AI explanation" : "Reflection"}>
              <p className="ll-passage-embed-label" aria-hidden="true">{note.ai ? "AI explanation" : "Reflection"}</p>
              {note.body}
            </section>
          ))}
        </div>
      )}
      <figcaption className="ll-passage-embed-source">
        <span className="ll-passage-embed-work">
          <cite>{title}</cite>
          {authors.length > 0 && <span>{authors.join(", ")}</span>}
        </span>
        {href
          ? <a className="ll-passage-embed-brand" href={href} target="_blank" rel="noopener noreferrer"><Leaf /><span translate="no">Leaflogue</span><span className="ll-passage-embed-sr"> (opens the passage in a new tab)</span></a>
          : <span className="ll-passage-embed-brand"><Leaf /><span translate="no">Leaflogue</span></span>}
      </figcaption>
    </figure>
  );
}
