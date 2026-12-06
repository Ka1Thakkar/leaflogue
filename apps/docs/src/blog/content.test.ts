import { describe, expect, it } from "vitest";
import { buildBlog, type BlogSource } from "./content";

const source = (id: string, data: Partial<BlogSource["data"]> = {}, body = "Some words here."): BlogSource => ({
  id,
  body,
  data: { tags: [], draft: false, ...data },
});

describe("posts", () => {
  it("leaves drafts out of the list, related posts and pages", () => {
    const blog = buildBlog([source("hidden", { draft: true, tags: ["Launch"] }), source("shown", { tags: ["Launch"] })]);
    expect(blog.posts.map(post => post.id)).toEqual(["shown"]);
    expect(blog.post("hidden")).toBeUndefined();
    expect(blog.related(blog.post("shown")!)).toEqual([]);
  });

  it("makes a title and an excerpt when the frontmatter has none", () => {
    const post = buildBlog([source("good-material", {}, "# Heading\n\n![Cover](/cover.webp)\n\nThe **first** [real](/x) ||secret|| paragraph.\n\nSecond.")]).post("good-material")!;
    expect(post.title).toBe("Good Material");
    expect(post.excerpt).toBe("The first real secret paragraph.");
  });

  it("keeps a frontmatter title and excerpt", () => {
    expect(buildBlog([source("a", { title: "Chosen", excerpt: "Said so." })]).post("a")).toMatchObject({ title: "Chosen", excerpt: "Said so." });
  });

  it("lists newest first, undated posts last by title", () => {
    const blog = buildBlog([
      source("old", { date: new Date("2025-01-01") }),
      source("zebra"),
      source("new", { date: new Date("2026-06-01") }),
      source("apple"),
    ]);
    expect(blog.posts.map(post => post.id)).toEqual(["new", "old", "apple", "zebra"]);
  });

  it("uses an image on the first line as the hero", () => {
    const blog = buildBlog([source("a", {}, "\n![Shelf](/salon/shelf.webp \"caption\")\n\nText."), source("b", {}, "Text.\n\n![Late](/late.webp)")]);
    expect(blog.post("a")!.hero).toEqual({ src: "/salon/shelf.webp", alt: "Shelf" });
    expect(blog.post("b")!.hero).toBeUndefined();
  });
});

describe("related posts", () => {
  it("ranks by shared tags, then newest, and skips the post itself and untagged posts", () => {
    const blog = buildBlog([
      source("current", { tags: ["Launch", "Story"] }),
      source("two-tags", { tags: ["Story", "Launch"] }),
      source("one-tag-old", { tags: ["Story"], date: new Date("2025-01-01") }),
      source("one-tag-new", { tags: ["Launch"], date: new Date("2026-01-01") }),
      source("unrelated", { tags: ["Release notes"] }),
      source("untagged"),
    ]);
    expect(blog.related(blog.post("current")!).map(post => post.id)).toEqual(["two-tags", "one-tag-new", "one-tag-old"]);
    expect(blog.related(blog.post("current")!, 1)).toHaveLength(1);
  });
});

it("counts each post's reading time", () => {
  expect(buildBlog([source("long", {}, Array(401).fill("word").join(" "))]).post("long")!.minutes).toBe(3);
});
