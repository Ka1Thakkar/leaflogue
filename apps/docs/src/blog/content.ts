import { readingTimeMinutes, relatedPages } from "../markdown/pages";

/**
 * The blog's content model. Each post is one Markdown file in
 * src/content/blog, published at /blog/<file name>/.
 *
 * Pure functions over the collection entries, so the rules can be tested
 * without Astro. Drafts are dropped here, once, and nothing downstream sees them.
 */

export type BlogSource = {
  id: string;
  body?: string;
  data: { title?: string; date?: Date; tags: string[]; excerpt?: string; draft: boolean };
};

export type BlogPost<S extends BlogSource = BlogSource> = {
  id: string;
  title: string;
  excerpt: string;
  date?: Date;
  tags: string[];
  /** An image on the post's first line; the banner shows it and the body drops it. */
  hero?: { src: string; alt: string };
  minutes: number;
  source: S;
};

export function buildBlog<S extends BlogSource>(sources: S[]) {
  const posts = sources.filter(source => !source.data.draft).map(source => toPost(source)).sort(newestFirst);
  return {
    /** Published posts, newest first. */
    posts,
    post: (id: string) => posts.find(post => post.id === id),
    /** Posts sharing the most tags with this one, newest first among equals. */
    related: (current: BlogPost<S>, limit = 3) => relatedPages(current, posts, limit),
  };
}

export function formatPostDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function toPost<S extends BlogSource>(source: S): BlogPost<S> {
  const body = source.body ?? "";
  return {
    id: source.id,
    title: source.data.title ?? source.id.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" "),
    excerpt: source.data.excerpt ?? excerptOf(body),
    date: source.data.date,
    tags: source.data.tags,
    hero: leadingImage(body),
    minutes: readingTimeMinutes(body),
    source,
  };
}

function newestFirst(a: BlogPost, b: BlogPost) {
  return (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0) || a.title.localeCompare(b.title);
}

function excerptOf(markdown: string) {
  const paragraph = markdown.split(/\n{2,}/).map(block => block.trim()).find(block => block && !/^(#|!|<iframe|```)/.test(block));
  return (paragraph ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~>#]|\|\||==/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function leadingImage(markdown: string) {
  const first = markdown.split("\n").map(line => line.trim()).find(Boolean);
  const match = first?.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
  return match ? { src: match[2]!, alt: match[1]! } : undefined;
}
