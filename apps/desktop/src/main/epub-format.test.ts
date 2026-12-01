import { describe, expect, it } from "vitest";
import { formatEpubChapter } from "./epub-format";

describe("formatted EPUB chapters", () => {
  it("retains headings, emphasis, lists, publisher CSS, fonts and local images", () => {
    const files = new Map([
      ["OPS/style.css", Buffer.from('@import "more.css"; h1 { text-align: center } @font-face { font-family: Book; src: url(font.woff2) }')],
      ["OPS/more.css", Buffer.from('em { font-style: italic }')],
      ["OPS/font.woff2", Buffer.from("font-fixture")],
      ["OPS/cover.png", Buffer.from("image-fixture")],
    ]);
    const result = formatEpubChapter('<html><head><link rel="stylesheet" href="style.css"/></head><body><h1>Title</h1><p>A <em>quiet</em> book.</p><ul><li>One</li></ul><img src="cover.png" alt="Cover"/></body></html>', "OPS/chapter.xhtml", files, new Map([["OPS/font.woff2", "font/woff2"], ["OPS/cover.png", "image/png"]]), { bytes: 0 });
    expect(result.html).toContain('<h1 data-paragraph="0">Title</h1>');
    expect(result.html).toContain("<em >quiet</em>");
    expect(result.html).toContain("<ul >");
    expect(result.html).toContain("data:image/png;base64,");
    expect(result.styles).toContain("text-align: center");
    expect(result.styles).toContain("font-style: italic");
    expect(result.styles).toContain("data:font/woff2;base64,");
    expect(result.text).toBe("Title\n\nA quiet book.\n\nOne");
  });
  it("counts text in nested divs once, as the innermost blocks that hold it", () => {
    const result = formatEpubChapter("<html><body><div><div>First words.</div><div>Second words.</div></div></body></html>", "OPS/chapter.xhtml", new Map(), new Map(), { bytes: 0 });
    // Each quote must have one place in the edition, or imported highlights cannot be matched.
    expect(result.paragraphs).toEqual(["First words.", "Second words."]);
    expect(result.text).toBe("First words.\n\nSecond words.");
    // A chapter of bare text in its body is still one paragraph.
    expect(formatEpubChapter("<html><body>Only words.</body></html>", "OPS/c.xhtml", new Map(), new Map(), { bytes: 0 }).paragraphs).toEqual(["Only words."]);
  });
  it("keeps a chapter's own style rules to that chapter, so a title page can't restyle the book", () => {
    const result = formatEpubChapter('<html><head><style>p { text-align: center } body, html { margin: 2em } @font-face { font-family: T; src: url(data:,) }</style></head><body><p>Title</p></body></html>', "OPS/title.xhtml", new Map(), new Map(), { bytes: 0 }, 'article[data-chapter="0"]');
    expect(result.styles).toContain('article[data-chapter="0"] p');
    expect(result.styles).toMatch(/article\[data-chapter="0"\], article\[data-chapter="0"\] \{|article\[data-chapter="0"\],\s*article\[data-chapter="0"\]/u);
    expect(result.styles).toContain("@font-face");
    expect(result.styles).not.toMatch(/(^|\})\s*p \{/u);
  });
  it("counts a shared stylesheet's fonts once across many chapters", () => {
    const files = new Map([
      ["OPS/book.css", Buffer.from("@font-face { font-family: Book; src: url(book.woff2) } p { color: black }")],
      ["OPS/book.woff2", Buffer.alloc(600 * 1024, 1)],
    ]);
    const media = new Map([["OPS/book.woff2", "font/woff2"], ["OPS/book.css", "text/css"]]);
    const budget = { bytes: 0, embedded: new Map<string, string>(), sheets: new Set<string>(), linked: new Set<string>() };
    const chapter = '<html><head><link rel="stylesheet" href="book.css"/></head><body><p>Words.</p></body></html>';
    const outputs = Array.from({ length: 60 }, (_, index) => formatEpubChapter(chapter, `OPS/c${index}.xhtml`, files, media, budget));
    expect(budget.bytes).toBeLessThan(1024 * 1024);
    // The stylesheet is emitted with the first chapter only.
    expect(outputs.filter(({ styles }) => styles.includes("font-family")).length).toBe(1);
  });
  it("removes active markup and blocks external and escaping resource references", () => {
    const result = formatEpubChapter('<html><head><style>p{background:url(https://example.com/track)}</style></head><body><p onclick="evil()">Safe<script>evil()</script></p><iframe src="https://example.com"/><img src="../../outside" onerror="evil()"/><a href="javascript:evil()">link</a></body></html>', "OPS/chapter.xhtml", new Map(), new Map(), { bytes: 0 });
    expect(result.html).not.toMatch(/script|iframe|onclick|onerror|evil/u);
    expect(result.styles).not.toContain("https://");
    expect(result.styles).toContain("data:,");
    expect(result.text).toBe("Safe");
  });
  it("ignores Adobe page templates linked as stylesheets, as Calibre conversions do", () => {
    const template = Buffer.from("<?xml version='1.0' encoding='utf-8'?>\n<ade:template xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:ade=\"http://ns.adobe.com/2006/ade\"></ade:template>");
    const files = new Map([["OPS/page_styles.css", Buffer.from("p { margin: 0 }")], ["OPS/page-template.xpgt", template], ["OPS/untyped.xpgt", template]]);
    const media = new Map([["OPS/page_styles.css", "text/css"], ["OPS/page-template.xpgt", "application/vnd.adobe-page-template+xml"]]);
    const result = formatEpubChapter('<html><head><link rel="stylesheet" href="page-template.xpgt"/><link rel="stylesheet" type="application/vnd.adobe-page-template+xml" href="untyped.xpgt"/><link rel="stylesheet" href="page_styles.css"/></head><body><p>Kept.</p></body></html>', "OPS/chapter.xhtml", files, media, { bytes: 0 });
    expect(result.styles).toContain("margin: 0");
    expect(result.styles).not.toContain("ade:template");
    expect(result.text).toBe("Kept.");
  });
  it("drops a stylesheet that cannot be parsed and keeps the chapter", () => {
    const files = new Map([["OPS/broken.css", Buffer.from("p { color: red")], ["OPS/bad.css", Buffer.from("<?xml version='1.0'?><x/>")]]);
    const result = formatEpubChapter('<html><head><link rel="stylesheet" href="bad.css"/><style>@import "bad.css"; h1 { font-weight: bold }</style></head><body><h1>Still here</h1></body></html>', "OPS/chapter.xhtml", files, new Map(), { bytes: 0 });
    expect(result.styles).toContain("font-weight: bold");
    expect(result.styles).not.toContain("xml");
    expect(result.text).toBe("Still here");
  });
});
