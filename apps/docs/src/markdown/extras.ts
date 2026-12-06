import type { Element, ElementContent, Root } from "hast";
import type { HastNode, HastPluginDefinition, PluginFactoryContext } from "satteri";

/**
 * Markdown extras shared by the guides and the blog, ported from the
 * portfolio's renderer so both sites write Markdown the same way:
 * - `||hidden text||` is a click-to-reveal spoiler (see MarkdownExtras.astro).
 * - `==text==` is a highlight.
 * - `![Alt](/a.webp "{side=right, width=18rem}")` sits beside the paragraph
 *   before it; `{aspect=…, width=…, height=…, fit=cover}` sizes an image.
 * Blog posts also drop an image on their first line, which the post banner
 * shows as the hero instead.
 */
export function markdownExtras({ fileURL }: PluginFactoryContext): HastPluginDefinition[] {
  return fileURL?.pathname.includes("/src/content/blog/") ? [inlineMarks, imageLayout, blogHero] : [inlineMarks, imageLayout];
}

const inlineMarks: HastPluginDefinition = {
  name: "inline-marks",
  text(node, context) {
    for (let parent: Readonly<HastNode> | undefined = context.parent(node); parent; parent = context.parent(parent)) {
      if (parent.type === "element" && (parent.tagName === "code" || parent.tagName === "pre")) return;
    }
    const parts = splitInlineMarks(node.value);
    if (parts) context.replaceNode(node, parts);
  },
};

export function splitInlineMarks(value: string): ElementContent[] | undefined {
  const parts = value.split(/(\|\|[^|]+?\|\||==[^=]+?==)/g);
  if (parts.length === 1) return undefined;
  return parts.filter(Boolean).map((part): ElementContent => {
    const inner: ElementContent[] = [{ type: "text", value: part.slice(2, -2) }];
    if (part.startsWith("||") && part.endsWith("||") && part.length > 4) {
      return { type: "element", tagName: "button", properties: { type: "button", className: ["md-spoiler"], ariaPressed: "false", ariaLabel: "Spoiler, select to reveal" }, children: inner };
    }
    if (part.startsWith("==") && part.endsWith("==") && part.length > 4) return { type: "element", tagName: "mark", properties: {}, children: inner };
    return { type: "text", value: part };
  });
}

export type ImageOptions = { side?: "left" | "right"; aspect: string; width?: string; height?: string; fit: "contain" | "cover"; paragraphs: number };

const LENGTH = "([0-9]+(?:\\.[0-9]+)?(?:px|rem|%|vw))(?=\\s*(?:,|\\}|$))";

/** Reads `{side=…, aspect=…, width=…, height=…, fit=…, paragraphs=…}` from an image title. Only safe values pass. */
export function parseImageOptions(title: unknown): ImageOptions | undefined {
  if (typeof title !== "string" || !/^\s*\{.*\}\s*$/.test(title)) return undefined;
  const side = title.match(/\bside\s*=\s*(left|right)\b/i)?.[1]?.toLowerCase() as ImageOptions["side"];
  const width = title.match(new RegExp(`\\bwidth\\s*=\\s*${LENGTH}`, "i"))?.[1]?.toLowerCase();
  const height = title.match(new RegExp(`\\bheight\\s*=\\s*${LENGTH}`, "i"))?.[1]?.toLowerCase();
  const paragraphs = Number(title.match(/\bparagraphs\s*=\s*(\d+)\b/i)?.[1] ?? 1);
  return {
    ...(side ? { side } : {}),
    aspect: aspectOf(title.match(/\b(?:aspect|ratio)\s*=\s*(landscape|portrait|\d+(?:\.\d+)?(?:\s*[/:]\s*\d+(?:\.\d+)?)?)/i)?.[1]?.toLowerCase()),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    fit: /\bfit\s*=\s*cover\b/i.test(title) ? "cover" : "contain",
    paragraphs: paragraphs > 0 ? paragraphs : 1,
  };
}

function aspectOf(value?: string) {
  if (value === "portrait") return "9 / 16";
  const ratio = value?.match(/^(\d+(?:\.\d+)?)(?:\s*[/:]\s*(\d+(?:\.\d+)?))?$/);
  const width = Number(ratio?.[1]);
  const height = ratio?.[2] ? Number(ratio[2]) : 1;
  return ratio && width > 0 && height > 0 ? `${width} / ${height}` : "16 / 9";
}

const imageLayout: HastPluginDefinition = {
  name: "image-layout",
  before(root, context) {
    const blocks = root.children.filter(isElement);
    blocks.forEach((block, index) => {
      const img = soleImage(block);
      const options = parseImageOptions(img?.properties.title);
      if (!img || !options) return;
      const sized = /\b(?:aspect|ratio|width|height)\s*=/i.test(String(img.properties.title));
      const properties = copy(img).properties;
      delete properties.title;
      const style = [`--md-image-aspect: ${options.aspect}`, options.width && `--md-image-width: ${options.width}`, options.height && `--md-image-height: ${options.height}`].filter(Boolean).join("; ");
      const figureClasses = ["md-image", ...(options.fit === "cover" ? ["md-image-cover"] : [])];
      const picture = (classes: string[], extra: Record<string, string> = {}): Element => ({ type: "element", tagName: "figure", properties: { className: classes, ...extra }, children: [{ type: "element", tagName: "img", properties, children: [] }] });

      const paragraphs = options.side ? precedingParagraphs(blocks, index, options.paragraphs) : [];
      if (paragraphs.length > 0) {
        context.replaceNode(block, {
          type: "element", tagName: "div", properties: { className: ["md-side", `md-side-${options.side}`], style },
          children: [{ type: "element", tagName: "div", properties: { className: ["md-side-text"] }, children: paragraphs.map(copy) }, picture(figureClasses)],
        });
        for (const paragraph of paragraphs) context.removeNode(paragraph);
      } else {
        context.replaceNode(block, sized ? picture(["md-image", "md-image-framed", ...figureClasses.slice(1)], { style }) : picture(figureClasses));
      }
    });
  },
};

/** The hero a blog post's first-line image becomes; the post page reads it from `remarkPluginFrontmatter.hero`. */
export type BlogHero = { src: string; alt: string };

const blogHero: HastPluginDefinition = {
  name: "blog-hero",
  before(root, context) {
    const first = root.children.find(child => child.type !== "text" || child.value.trim());
    const img = first?.type === "element" ? soleImage(first) : undefined;
    if (!img) return;
    const astro = (context.data as { astro?: { frontmatter: Record<string, unknown> } }).astro;
    if (astro) astro.frontmatter.hero = { src: String(img.properties.src ?? ""), alt: String(img.properties.alt ?? "") } satisfies BlogHero;
    context.removeNode(first!);
  },
};

/** A detached deep copy. Satteri's nodes are lazy views (spreading one loses fields), so moved nodes must be copied. */
function copy<N extends ElementContent>(node: N): N {
  return JSON.parse(JSON.stringify(node)) as N;
}

function isElement(node: Root["children"][number]): node is Element {
  return node.type === "element";
}

function soleImage(block: Element) {
  if (block.tagName !== "p") return undefined;
  const children = block.children.filter(child => child.type !== "text" || child.value.trim());
  return children.length === 1 && children[0]!.type === "element" && children[0]!.tagName === "img" ? children[0] : undefined;
}

/** Up to `count` paragraphs straight before the image, stopping at anything else. */
function precedingParagraphs(blocks: Element[], index: number, count: number) {
  const paragraphs: Element[] = [];
  for (let at = index - 1; at >= 0 && paragraphs.length < count; at -= 1) {
    if (blocks[at]!.tagName !== "p" || soleImage(blocks[at]!)) break;
    paragraphs.unshift(blocks[at]!);
  }
  return paragraphs;
}
