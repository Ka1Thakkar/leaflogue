/** Page facts shared by the guides and the blog, ported from the portfolio. */

/** Minutes to read the prose, at 200 words a minute. Code, embeds, MDX imports, image markup and bare URLs don't count. */
export function readingTimeMinutes(markdown = "") {
  const prose = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/^(?:import|export)\s.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[`*_~>#|=]/g, " ");
  const words = prose.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return Math.max(1, Math.ceil(words / 200));
}

type Relatable = { id: string; tags: string[]; group?: string };

/**
 * Pages sharing the most tags with `current`, then pages in the same group.
 * Ties keep the order of `pages`, so pass them in reading order (the guides'
 * sidebar, or the blog's newest first).
 */
export function relatedPages<P extends Relatable>(current: P, pages: P[], limit = 3) {
  return pages
    .filter(page => page.id !== current.id)
    .map(page => ({ page, score: page.tags.filter(tag => current.tags.includes(tag)).length * 10 + (current.group !== undefined && page.group === current.group ? 1 : 0) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ page }) => page);
}
