import { describe, expect, it } from "vitest";
import { readingTimeMinutes, relatedPages } from "./pages";

describe("reading time", () => {
  it("counts prose at 200 words a minute, at least one minute", () => {
    expect(readingTimeMinutes(undefined)).toBe(1);
    expect(readingTimeMinutes(Array(401).fill("word").join(" "))).toBe(3);
  });

  it("ignores code, embeds, imports, image markup and bare links", () => {
    const words = Array(200).fill("word").join(" ");
    const noise = [
      `import WidgetGallery from "../../components/WidgetGallery.astro";`,
      `\`\`\`ts\n${Array(400).fill("code").join(" ")}\n\`\`\``,
      `<iframe src="https://x.test">${Array(400).fill("x").join(" ")}</iframe>`,
      `![${Array(50).fill("alt").join(" ")}](/a.webp "{side=right}") https://example.com/${Array(50).fill("a").join("-")}`,
    ].join("\n\n");
    expect(readingTimeMinutes(`${noise}\n\n${words}`)).toBe(1);
  });
});

describe("related pages", () => {
  const page = (id: string, tags: string[] = [], group = "start") => ({ id, tags, group });

  it("ranks shared tags first, then the same group, keeping the given order for ties", () => {
    const current = page("current", ["sync", "convex"]);
    const pages = [current, page("same-group-1"), page("two-tags", ["convex", "sync"], "web"), page("same-group-2"), page("one-tag", ["sync"], "help"), page("elsewhere", [], "help")];
    expect(relatedPages(current, pages).map(item => item.id)).toEqual(["two-tags", "one-tag", "same-group-1"]);
    expect(relatedPages(current, pages, 5).map(item => item.id)).toEqual(["two-tags", "one-tag", "same-group-1", "same-group-2"]);
  });

  it("finds nothing for a page with no tags in a group of its own", () => {
    const lonely = page("lonely", [], "alone");
    expect(relatedPages(lonely, [lonely, page("other")])).toEqual([]);
  });
});
