import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import react from "@astrojs/react";
import { satteri } from "@astrojs/markdown-satteri";
import { markdownExtras } from "./src/markdown/extras.ts";

// Vercel exposes the production hostname at build time. Set SITE_URL to
// override it when the site moves to its own host.
const site = process.env.SITE_URL
  ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined);

export default defineConfig({
  site,
  telemetry: false,
  devToolbar: { enabled: false },
  markdown: { processor: satteri({ hastPlugins: [{
    name: "external-links",
    element: { filter: ["a"], visit(node, context) {
      if (node.tagName === "a" && /^(https?:)?\/\//iu.test(String(node.properties?.href ?? ""))) {
        context.setProperty(node, "target", "_blank");
        context.setProperty(node, "rel", ["noopener", "noreferrer"]);
      }
    } },
  }, markdownExtras] }) },
  integrations: [
    react(),
    starlight({
      title: "Leaflogue",
      description: "A local-first home for books, passages, and reading notes.",
      favicon: "/favicon.svg",
      social: [{ icon: "github", label: "Leaflogue on GitHub", href: "https://github.com/Ka1Thakkar/leaflogue" }],
      editLink: { baseUrl: "https://github.com/Ka1Thakkar/leaflogue/edit/main/apps/docs/" },
      customCss: ["./src/styles/tokens.css", "./src/styles/docs.css", "./src/styles/salon-docs.css"],
      credits: false,
      // Apply the reader's chosen accent before the first paint (see AccentPicker).
      head: [{ tag: "script", content: 'try { const accent = localStorage.getItem("leaflogue-accent"); if (["blue", "red", "gold", "green", "purple"].includes(accent)) document.documentElement.dataset.accent = accent; } catch {}' }],
      // src/pages/404.astro replaces Starlight's page-not-found route.
      disable404Route: true,
      components: {
        SiteTitle: "./src/components/SiteTitle.astro",
        PageTitle: "./src/components/EmptyPageTitle.astro",
        PageFrame: "./src/components/SalonPageFrame.astro",
        Header: "./src/components/SalonHeader.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
        SocialIcons: "./src/components/SocialIcons.astro",
        EditLink: "./src/components/EditLink.astro",
        Footer: "./src/components/SalonFooter.astro",
      },
      sidebar: [
        { label: "Start here", items: ["start/install", "start/first-library"] },
        { label: "Your library", items: ["library/importing", "library/organise", "library/films-shows-music-games", "library/search", "library/statistics"] },
        { label: "Reading", items: ["reading/books", "reading/calibre", "reading/web-articles", "reading/dictionary"] },
        { label: "Back up and export", items: ["library/backups", "library/exporting"] },
        { label: "Sync (optional)", items: ["sync/overview", "sync/convex", "sync/postgresql", "sync/google-sheets"] },
        { label: "AI (optional)", items: ["ai/assistant", "ai/mcp"] },
        { label: "Web app (optional)", items: ["web/overview", "web/convex", "web/postgresql", "web/sharing"] },
        { label: "Customise", items: ["customise/appearance", "customise/widgets", "customise/widget-gallery"] },
        { label: "Help", items: ["help/troubleshooting", "help/privacy", "help/files", "help/release-notes", "help/managed-updates"] },
      ],
    }),
  ],
});
