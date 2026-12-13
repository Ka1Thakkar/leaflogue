import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_EMBED_OPTIONS, EMBED_HEIGHT_MESSAGE, embedCode, embedColour, embedSource, embedTheme, parseEmbedOptions, PassageEmbed, PassagePage, passagePageSource, reportEmbedHeight } from "./passage-embed";

describe("embed options", () => {
  it("reads only the values it knows and falls back to the defaults", () => {
    expect(parseEmbedOptions(new URLSearchParams(""))).toEqual(DEFAULT_EMBED_OPTIONS);
    expect(parseEmbedOptions({ theme: "neon", background: "glass", notes: "yes", size: "huge" })).toEqual(DEFAULT_EMBED_OPTIONS);
    expect(parseEmbedOptions({ theme: "dark", background: "transparent", notes: "1", size: "large" }))
      .toEqual({ theme: "dark", background: "transparent", notes: true, size: "large" });
    // Next's search params may repeat a key; the first one counts.
    expect(parseEmbedOptions({ theme: ["light", "dark"] }).theme).toBe("light");
  });

  it("accepts only six-digit hex colours, so an address can't carry CSS", () => {
    expect(embedColour("1A1714")).toBe("1a1714");
    expect(embedColour("#cfae3f")).toBe("cfae3f");
    for (const bad of ["red", "fff", "12345g", "ff0000;background:url(x)", "ff0000 !important", "", undefined]) expect(embedColour(bad)).toBeUndefined();
    expect(parseEmbedOptions({ card: "1a1714", text: "nope", accent: "ff0000;x" }).colours).toEqual({ card: "1a1714" });
  });

  it("writes an address that reads back to the same options, leaving defaults out", () => {
    const base = "https://libredex.example/embed/abc";
    expect(embedSource(base, DEFAULT_EMBED_OPTIONS)).toBe(base);
    const options = { theme: "light", background: "transparent", notes: true, size: "small", colours: { card: "1a1714", text: "f3e9d2", accent: "cfae3f" } } as const;
    const source = embedSource(base, options);
    expect(source).toBe(`${base}?theme=light&background=transparent&notes=1&size=small&card=1a1714&text=f3e9d2&accent=cfae3f`);
    expect(parseEmbedOptions(new URL(source).searchParams)).toEqual(options);
  });

  it("carries only the theme and colours on to the passage's own page", () => {
    const options = { theme: "dark", background: "transparent", notes: true, size: "small", colours: { card: "1a1714", accent: "cfae3f" } } as const;
    expect(passagePageSource("/p/abc", options)).toBe("/p/abc?theme=dark&card=1a1714&accent=cfae3f");
    expect(passagePageSource("/p/abc", DEFAULT_EMBED_OPTIONS)).toBe("/p/abc");
    expect(passagePageSource("/p/abc", { ...DEFAULT_EMBED_OPTIONS, colours: { card: "red;x" } })).toBe("/p/abc");
  });

  it("gives the passage page its own look when the site asks, falling back to the embed's", () => {
    const donut = parseEmbedOptions(new URLSearchParams("background=transparent&text=160f02&accent=c87c3d&pageTheme=dark&pageCard=160f02&pageText=f2e8cb&pageAccent=d3ab10"));
    expect(donut.colours).toEqual({ text: "160f02", accent: "c87c3d" });
    expect(donut.page).toEqual({ theme: "dark", colours: { card: "160f02", text: "f2e8cb", accent: "d3ab10" } });
    expect(passagePageSource("/p/abc", donut)).toBe("/p/abc?theme=dark&card=160f02&text=f2e8cb&accent=d3ab10");
    // One page colour overrides just that one; without pageTheme the colours pick the theme.
    expect(passagePageSource("/p/abc", parseEmbedOptions({ theme: "light", text: "160f02", pageCard: "1a1714" }))).toBe("/p/abc?card=1a1714&text=160f02");
    expect(parseEmbedOptions({ pageTheme: "neon", pageCard: "url(x)" }).page).toBeUndefined();
    const options = { ...DEFAULT_EMBED_OPTIONS, page: { theme: "dark", colours: { card: "160f02" } } } as const;
    expect(embedSource("/embed/abc", options)).toBe("/embed/abc?pageTheme=dark&pageCard=160f02");
    expect(parseEmbedOptions(new URL(embedSource("https://x.example/embed/abc", options)).searchParams)).toEqual(options);
  });

  it("escapes the title and frame address in the embed code, and resizes only its own frame", () => {
    const code = embedCode("https://libredex.example/embed/abc?theme=dark&notes=1", 'A "B" & <C>');
    expect(code).toContain('src="https://libredex.example/embed/abc?theme=dark&amp;notes=1"');
    expect(code).toContain('title="Passage from A &quot;B&quot; &amp; &lt;C>"');
    expect(code).toContain("data-leaflogue-embed");
    expect(code).toContain(`d.type!=="${EMBED_HEIGHT_MESSAGE}"`);
    expect(code).toContain("f.contentWindow===e.source");
    expect(code).toContain("d.height<5000");
  });
});

describe("passage card", () => {
  const card = (props: Partial<Parameters<typeof PassageEmbed>[0]> = {}) => renderToStaticMarkup(
    <PassageEmbed passage={"First line.\nSecond line."} title="Piranesi" authors={["Susanna Clarke"]} theme="system" background="card" {...props} />,
  );

  it("shows the passage, the work and a credit, linking out only when given a page", () => {
    const html = card();
    expect(html).toContain("First line.\nSecond line.");
    expect(html).toContain("<cite>Piranesi</cite>");
    expect(html).toContain("Susanna Clarke");
    expect(html).not.toContain("<a ");
    expect(card({ href: "/p/abc" })).toContain('href="/p/abc" target="_blank" rel="noopener noreferrer"');
  });

  it("draws a site's colours in the theme they belong to, so they stay readable", () => {
    expect(embedTheme("system", undefined)).toBe("system");
    expect(embedTheme("system", { text: "160f02", accent: "c87c3d" })).toBe("light");
    expect(embedTheme("system", { text: "f3e9d2" })).toBe("dark");
    expect(embedTheme("system", { card: "d3ab10", text: "f3e9d2" })).toBe("light");
    expect(embedTheme("system", { card: "1a1714" })).toBe("dark");
    expect(embedTheme("system", { accent: "c87c3d" })).toBe("system");
    expect(embedTheme("dark", { text: "160f02" })).toBe("dark");
    expect(card({ colours: { text: "160f02" } })).toContain('data-theme="light"');
  });

  it("gives a passage's own page the same theme and colours as its card", () => {
    const html = renderToStaticMarkup(<PassagePage theme="dark" colours={{ card: "1a1714", text: "url(x)" }}><p>Inside</p></PassagePage>);
    expect(html).toContain('class="ll-passage-page"');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain("--embed-custom-card:#1a1714");
    expect(html).not.toContain("url(x)");
    expect(html).toContain("<p>Inside</p>");
    expect(renderToStaticMarkup(<PassagePage theme="system"><p /></PassagePage>)).not.toContain("data-custom");
  });

  it("labels reflections and AI explanations", () => {
    const html = card({ notes: [{ body: <p>Mine.</p>, ai: false }, { body: <p>Machine.</p>, ai: true }] });
    expect(html).toContain('aria-label="Reflection"');
    expect(html).toContain('aria-label="AI explanation"');
  });

  it("puts only valid colours into the card's style", () => {
    expect(card()).not.toContain("style=");
    const html = card({ colours: { card: "1a1714", text: "ff0000;background:url(x)" } });
    expect(html).toContain('data-custom=""');
    expect(html).toContain("--embed-custom-card:#1a1714");
    expect(html).not.toContain("url(");
  });
});

describe("embed height", () => {
  it("posts the content's height to the page around the frame, and nothing at the top level", () => {
    const observe = vi.fn(); const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class { observe = observe; disconnect = disconnect; });
    const postMessage = vi.fn();
    const content = { getBoundingClientRect: () => ({ height: 163.2 }) } as unknown as HTMLElement;
    const framed = { parent: { postMessage }, getComputedStyle: () => ({ marginTop: "0px", marginBottom: "0px" }), document: {} } as unknown as Window;
    const stop = reportEmbedHeight(content, framed);
    expect(postMessage).toHaveBeenCalledWith({ type: EMBED_HEIGHT_MESSAGE, height: 164 }, "*");
    expect(observe).toHaveBeenCalledWith(content);
    stop();
    expect(disconnect).toHaveBeenCalled();

    const top = { postMessage } as unknown as Window;
    (top as { parent: Window }).parent = top;
    postMessage.mockClear();
    reportEmbedHeight(content, top);
    expect(postMessage).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
