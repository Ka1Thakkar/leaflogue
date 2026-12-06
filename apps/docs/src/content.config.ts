import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({ extend: z.object({
      // Guides sharing a tag are suggested under each other as related guides.
      tags: z.array(z.string()).default([]),
      // The banner for pages rendered with <StarlightPage> (the blog, the 404):
      // their own crumbs, facts and picture, or `hidden` for no banner at all.
      opening: z.object({
        crumbs: z.array(z.object({ label: z.string(), href: z.string().optional() })).default([]),
        facts: z.array(z.string()).default([]),
        hero: z.object({ src: z.string(), alt: z.string() }).optional(),
        hidden: z.boolean().default(false),
      }).optional(),
    }) }),
  }),
  // One Markdown file per post, straight in src/content/blog (no folders).
  blog: defineCollection({
    loader: glob({ pattern: "*.md", base: "./src/content/blog" }),
    schema: z.object({
      title: z.string().optional(),
      date: z.coerce.date().optional(),
      tags: z.array(z.string()).default([]),
      excerpt: z.string().optional(),
      draft: z.boolean().default(false),
    }),
  }),
};
