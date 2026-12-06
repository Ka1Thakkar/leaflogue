import { formatEpubChapter, type EpubFormatBudget } from "./epub-format";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { readZipEntries } from "./zip-archive";
import { SaxesParser } from "saxes";
import type { ReaderDocument, ReaderTocEntry } from "@leaflogue/contracts";

const MAX_FILE = 50 * 1024 * 1024;
const MAX_EXPANDED = 100 * 1024 * 1024;
const MAX_ENTRY = 8 * 1024 * 1024;

const EPUB_LIMITS = { maxFile: MAX_FILE, maxExpanded: MAX_EXPANDED, maxEntry: MAX_ENTRY, maxEntries: 4000 } as const;

/** XML is parsed as data, never inserted into a browser or allowed to resolve entities. */
function xml(text: string, handlers: {
  open?: (name: string, attributes: Record<string, string>) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
}) {
  const parser = new SaxesParser({ xmlns: false });
  parser.on("doctype", (value) => { if (value.trim().toLowerCase() !== "html") throw new Error("EPUB external entities and document types are not supported."); });
  parser.on("opentag", (tag) => handlers.open?.(tag.name.split(":").at(-1)!.toLowerCase(), tag.attributes as Record<string, string>));
  parser.on("closetag", (tag) => handlers.close?.(tag.name.split(":").at(-1)!.toLowerCase()));
  parser.on("text", (value) => handlers.text?.(value));
  parser.on("cdata", (value) => handlers.text?.(value));
  parser.write(text).close();
}

export function epubText(source: string): string {
  const blocked = new Set(["head", "script", "style", "svg", "math", "iframe", "object", "audio", "video"]);
  const blocks = new Set(["p", "div", "section", "h1", "h2", "h3", "h4", "li", "br", "tr", "blockquote"]);
  let hidden = 0;
  let body = false;
  let output = "";
  xml(source, {
    open(name) {
      if (name === "body") body = true;
      if (blocked.has(name)) hidden++;
      if (body && !hidden && blocks.has(name)) output += "\n\n";
    },
    close(name) {
      if (body && !hidden && blocks.has(name)) output += "\n\n";
      if (blocked.has(name)) hidden--;
      if (name === "body") body = false;
    },
    text(value) { if (body && !hidden) output += value; },
  });
  return output.split(/\n\s*\n/u).map((part) => part.replace(/\s+/gu, " ").trim()).filter(Boolean).join("\n\n");
}

const IDPF_FONT_OBFUSCATION = "http://www.idpf.org/2008/embedding";
const ADOBE_FONT_OBFUSCATION = "http://ns.adobe.com/pdf/enc#RC";

/**
 * META-INF/encryption.xml usually only means embedded fonts are obfuscated,
 * which Calibre conversions and many publishers do. Both published schemes
 * XOR the start of the font with a key derived from the book's identifier, so
 * those fonts are restored in memory. Anything else is real encryption (DRM),
 * which this reader cannot and does not try to open.
 */
function unmaskFonts(files: Map<string, Buffer>, encryption: string, bookIdentifier: string) {
  const entries: { algorithm: string; uri: string }[] = [];
  let current: { algorithm: string; uri: string } | undefined;
  xml(encryption, {
    open(name, attrs) {
      if (name === "encrypteddata") current = { algorithm: "", uri: "" };
      if (name === "encryptionmethod" && current) current.algorithm = attrs.Algorithm ?? "";
      if (name === "cipherreference" && current) current.uri = attrs.URI ?? "";
    },
    close(name) { if (name === "encrypteddata" && current) { entries.push(current); current = undefined; } },
  });
  if (entries.some(({ algorithm }) => algorithm !== IDPF_FONT_OBFUSCATION && algorithm !== ADOBE_FONT_OBFUSCATION)) {
    throw new Error("This book is protected by DRM, so Leaflogue can't open it. Link a DRM-free copy instead.");
  }
  const idpfKey = createHash("sha1").update(bookIdentifier.replace(/[ \t\r\n]/gu, ""), "utf8").digest();
  const adobeHex = bookIdentifier.replace(/^urn:uuid:/iu, "").replace(/-/gu, "");
  const adobeKey = /^[\da-f]{32}$/iu.test(adobeHex) ? Buffer.from(adobeHex, "hex") : undefined;
  for (const { algorithm, uri } of entries) {
    let path: string;
    try { path = posix.normalize(decodeURIComponent(uri)); } catch { continue; }
    const font = files.get(path);
    if (!font) continue;
    const idpf = algorithm === IDPF_FONT_OBFUSCATION;
    const key = idpf && bookIdentifier ? idpfKey : adobeKey;
    // Without the identifier the font cannot be restored; the book still opens
    // in the reader's own fonts rather than showing scrambled glyph data.
    if (!key) { files.delete(path); continue; }
    const restored = Buffer.from(font);
    const length = Math.min(restored.length, idpf ? 1040 : 1024);
    for (let index = 0; index < length; index++) restored[index]! ^= key[index % key.length]!;
    files.set(path, restored);
  }
}

export async function parseEpub(bytes: Buffer): Promise<ReaderDocument> {
  const files = await readZipEntries(bytes, "EPUB", EPUB_LIMITS);
  if (files.get("mimetype")?.toString().trim() !== "application/epub+zip") throw new Error("Choose a valid EPUB file.");
  const get = (name: string) => {
    const result = files.get(name);
    if (!result) throw new Error("EPUB is missing a required document.");
    return result.toString("utf8");
  };
  let packagePath = "";
  xml(get("META-INF/container.xml"), { open(name, attrs) {
    if (name === "rootfile" && attrs["media-type"] === "application/oebps-package+xml" && !packagePath) packagePath = attrs["full-path"] ?? "";
  } });
  const manifest = new Map<string, { href: string; media: string; properties: string }>();
  const spine: string[] = [];
  let ncx = "";
  const identifiers = new Map<string, string>();
  let uniqueIdentifier = "";
  let identifier: { id: string; text: string } | undefined;
  xml(get(packagePath), {
    open(name, attrs) {
      if (name === "package") uniqueIdentifier = attrs["unique-identifier"] ?? "";
      if (name === "identifier") identifier = { id: attrs.id ?? "", text: "" };
      if (name === "item") manifest.set(attrs.id ?? "", { href: attrs.href ?? "", media: attrs["media-type"] ?? "", properties: attrs.properties ?? "" });
      if (name === "spine") ncx = attrs.toc ?? "";
      if (name === "itemref" && attrs.linear !== "no") spine.push(attrs.idref ?? "");
    },
    text(value) { if (identifier) identifier.text += value; },
    close(name) { if (name === "identifier" && identifier) { identifiers.set(identifier.id, identifier.text.trim()); identifier = undefined; } },
  });
  if (files.has("META-INF/encryption.xml")) unmaskFonts(files, get("META-INF/encryption.xml"), identifiers.get(uniqueIdentifier) ?? [...identifiers.values()][0] ?? "");
  if (!spine.length || spine.length > 1000) throw new Error("EPUB has no supported reading order.");
  // A manifest href that isn't valid percent-encoding names no file we can read;
  // it is skipped rather than failing the whole book over one unused image.
  const pathOf = (href: string): string | undefined => {
    try { return posix.normalize(posix.join(posix.dirname(packagePath), decodeURIComponent(href.split("#")[0]!))); } catch { return undefined; }
  };
  const media = new Map([...manifest.values()].flatMap((item) => { const path = pathOf(item.href); return path ? [[path, item.media] as const] : []; }));
  const budget: EpubFormatBudget = { bytes: 0, embedded: new Map(), sheets: new Set(), linked: new Set() };
  const chapters = spine.map((id, index) => {
    const item = manifest.get(id);
    if (!item || item.media !== "application/xhtml+xml") throw new Error("Only text EPUB chapters are supported yet.");
    const path = pathOf(item.href);
    if (!path || path.startsWith("../") || path.startsWith("/") || item.href.includes(":")) throw new Error("EPUB chapter path is invalid.");
    const formatted = formatEpubChapter(get(path), path, files, media, budget, `article[data-chapter="${index}"]`);
    return { id: path, title: formatted.text.split("\n")[0]?.slice(0, 120) || `Chapter ${index + 1}`, ...formatted };
  });
  const nav = [...manifest.values()].find((item) => item.properties.split(/\s+/u).includes("nav")) ?? manifest.get(ncx);
  const navPath = nav && pathOf(nav.href);
  const navSource = navPath ? files.get(navPath)?.toString("utf8") : undefined;
  let toc: ReaderTocEntry[] = [];
  // A malformed contents page costs the book its table of contents, never its text.
  if (navPath && navSource) try { toc = epubToc(navSource, navPath, new Map(chapters.map((chapter, index) => [chapter.id, index]))); } catch { toc = []; }
  const titled = chapters.map((chapter, index) => ({ ...chapter, title: toc.find((entry) => entry.chapter === index)?.title ?? chapter.title }));
  return { format: "epub", sha256: createHash("sha256").update(bytes).digest("hex"), chapters: titled, ...(toc.length ? { toc } : {}), position: { chapter: 0, paragraph: 0 } };
}

/** The table of contents from an EPUB 3 nav document or an EPUB 2 NCX, mapped to spine chapters. */
export function epubToc(source: string, navPath: string, chapterOf: ReadonlyMap<string, number>): ReaderTocEntry[] {
  type Raw = { href: string; title: string; depth: number };
  const navs: { toc: boolean; entries: Raw[] }[] = []; const ncx: Raw[] = [];
  let nav: (typeof navs)[number] | undefined; let depth = -1; let points = -1;
  let capture: Raw | undefined; let label = ""; let labelling = false;
  // NCX files name their public DTD; one without an internal subset defines no entities.
  xml(source.replace(/<!DOCTYPE\s+ncx\b[^[>]*>/iu, ""), {
    open(name, attrs) {
      if (name === "nav" && !nav) { nav = { toc: /\btoc\b/u.test(attrs["epub:type"] ?? attrs.role ?? ""), entries: [] }; navs.push(nav); depth = -1; }
      if (nav && name === "ol") depth++;
      if (nav && name === "a") capture = { href: attrs.href ?? "", title: "", depth: Math.max(depth, 0) };
      if (name === "navpoint") points++;
      if (name === "navlabel") { label = ""; labelling = true; }
      if (name === "content" && points >= 0) ncx.push({ href: attrs.src ?? "", title: label, depth: points });
    },
    text(value) { if (capture) capture.title += value; else if (labelling) label += value; },
    close(name) {
      if (name === "a" && capture) { nav?.entries.push(capture); capture = undefined; }
      if (nav && name === "ol") depth--;
      if (name === "nav") nav = undefined;
      if (name === "navpoint") points--;
      if (name === "navlabel") labelling = false;
    },
  });
  const raw = ncx.length ? ncx : (navs.find((item) => item.toc) ?? navs[0])?.entries ?? [];
  return raw.slice(0, 2000).flatMap((entry) => {
    let path: string;
    try { path = posix.normalize(posix.join(posix.dirname(navPath), decodeURIComponent(entry.href.split("#")[0]!))); } catch { return []; }
    const chapter = chapterOf.get(path);
    const title = entry.title.replace(/\s+/gu, " ").trim().slice(0, 200);
    return chapter === undefined || !title ? [] : [{ title, chapter, depth: Math.min(entry.depth, 4) }];
  });
}
