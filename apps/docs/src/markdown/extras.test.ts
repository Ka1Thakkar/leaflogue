import { describe, expect, it } from "vitest";
import { markdownExtras, parseImageOptions, splitInlineMarks } from "./extras";

const plugins = (path: string) => markdownExtras({ fileURL: new URL(`file://${path}`) } as never);
const named = (path: string, name: string) => plugins(path).find(plugin => plugin.name === name)!;

const text = (value: string) => ({ type: "text", value });
const paragraph = (...children: unknown[]) => ({ type: "element", tagName: "p", properties: {}, children });
const image = (title?: string) => ({ type: "element", tagName: "img", properties: { src: "/a.webp", alt: "A", ...(title ? { title } : {}) }, children: [] });

/** Runs a root hook against a fake tree and returns what it did. */
async function runRoot(plugin: ReturnType<typeof named>, children: unknown[]) {
  const calls: { replaced: [unknown, unknown][]; removed: unknown[]; frontmatter: Record<string, unknown> } = { replaced: [], removed: [], frontmatter: {} };
  await plugin.before!({ type: "root", children } as never, {
    data: { astro: { frontmatter: calls.frontmatter } },
    replaceNode: (node: unknown, next: unknown) => calls.replaced.push([node, next]),
    removeNode: (node: unknown) => calls.removed.push(node),
  } as never);
  return calls;
}

describe("splitInlineMarks", () => {
  it("leaves plain text alone", () => {
    expect(splitInlineMarks("Nothing to see.")).toBeUndefined();
    expect(splitInlineMarks("a | b || c")).toBeUndefined();
  });

  it("turns ||text|| into a spoiler and ==text== into a highlight", () => {
    expect(splitInlineMarks("He ||dies|| at the ==end==.")).toEqual([
      text("He "),
      { type: "element", tagName: "button", properties: { type: "button", className: ["md-spoiler"], ariaPressed: "false", ariaLabel: "Spoiler, select to reveal" }, children: [text("dies")] },
      text(" at the "),
      { type: "element", tagName: "mark", properties: {}, children: [text("end")] },
      text("."),
    ]);
  });

  it("skips text inside code", async () => {
    const replaced: unknown[] = [];
    const node = text("||not a spoiler||");
    const code = { type: "element", tagName: "code", children: [node] };
    await named("/site/src/content/docs/a.md", "inline-marks").text!(node as never, { parent: (child: unknown) => (child === node ? code : undefined), replaceNode: (_: unknown, next: unknown) => replaced.push(next) } as never);
    expect(replaced).toEqual([]);
  });
});

describe("parseImageOptions", () => {
  it("only reads a title written as {options}", () => {
    expect(parseImageOptions(undefined)).toBeUndefined();
    expect(parseImageOptions("A plain caption with side=left in it")).toBeUndefined();
  });

  it("reads side, aspect, size, fit and paragraph count", () => {
    expect(parseImageOptions("{side=right, aspect=portrait, width=18rem, height=40vw, fit=cover, paragraphs=2}")).toEqual({ side: "right", aspect: "9 / 16", width: "18rem", height: "40vw", fit: "cover", paragraphs: 2 });
    expect(parseImageOptions("{side=left}")).toEqual({ side: "left", aspect: "16 / 9", fit: "contain", paragraphs: 1 });
    expect(parseImageOptions("{aspect=4:3}")).toMatchObject({ aspect: "4 / 3" });
  });

  it("refuses CSS it doesn't allow", () => {
    expect(parseImageOptions("{width=calc(100% - 1px), height=10em; color:red, side=up}")).toEqual({ aspect: "16 / 9", fit: "contain", paragraphs: 1 });
  });
});

describe("image layout", () => {
  const layout = named("/site/src/content/docs/a.md", "image-layout");

  it("puts a side image beside the paragraphs before it", async () => {
    const first = paragraph(text("One."));
    const second = paragraph(text("Two."));
    const pictured = paragraph(image("{side=left, width=40%, paragraphs=2}"));
    const { replaced, removed } = await runRoot(layout, [first, text("\n"), second, pictured]);
    expect(removed).toEqual([first, second]);
    expect(replaced).toEqual([[pictured, {
      type: "element", tagName: "div", properties: { className: ["md-side", "md-side-left"], style: "--md-image-aspect: 16 / 9; --md-image-width: 40%" },
      children: [
        { type: "element", tagName: "div", properties: { className: ["md-side-text"] }, children: [first, second] },
        { type: "element", tagName: "figure", properties: { className: ["md-image"] }, children: [{ ...image(), properties: { src: "/a.webp", alt: "A" } }] },
      ],
    }]]);
  });

  it("stops at a heading or another image", async () => {
    const heading = { type: "element", tagName: "h2", properties: {}, children: [text("Title")] };
    const pictured = paragraph(image("{side=right, paragraphs=3}"));
    const only = paragraph(text("Only this."));
    const { removed } = await runRoot(layout, [heading, only, pictured]);
    expect(removed).toEqual([only]);
  });

  it("frames a sized image on its own and leaves plain images alone", async () => {
    const sized = paragraph(image("{aspect=landscape, width=20rem, fit=cover}"));
    const plain = paragraph(image("Just a caption"));
    const { replaced } = await runRoot(layout, [sized, plain]);
    expect(replaced).toEqual([[sized, { type: "element", tagName: "figure", properties: { className: ["md-image", "md-image-framed", "md-image-cover"], style: "--md-image-aspect: 16 / 9; --md-image-width: 20rem" }, children: [{ ...image(), properties: { src: "/a.webp", alt: "A" } }] }]]);
  });
});

describe("blog hero", () => {
  it("moves a blog post's leading image into its frontmatter as the hero", async () => {
    expect(plugins("/site/src/content/docs/a.md").map(plugin => plugin.name)).toEqual(["inline-marks", "image-layout"]);
    const hero = paragraph(image());
    const { removed, frontmatter } = await runRoot(named("/site/src/content/blog/a.md", "blog-hero"), [text("\n"), hero, paragraph(image())]);
    expect(removed).toEqual([hero]);
    expect(frontmatter.hero).toEqual({ src: "/a.webp", alt: "A" });
    const later = await runRoot(named("/site/src/content/blog/a.md", "blog-hero"), [paragraph(text("Words first.")), hero]);
    expect(later.removed).toEqual([]);
    expect(later.frontmatter.hero).toBeUndefined();
  });
});
