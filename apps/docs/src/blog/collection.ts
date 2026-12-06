import { getCollection, type CollectionEntry } from "astro:content";
import { buildBlog } from "./content";

let blog: Promise<ReturnType<typeof buildBlog<CollectionEntry<"blog">>>> | undefined;

/** The published blog, built once per build from the `blog` collection. */
export function getBlog() {
  blog ??= getCollection("blog").then(entries => buildBlog(entries));
  return blog;
}

export const blogHref = (id?: string) => (id ? `/blog/${id}/` : "/blog/");
