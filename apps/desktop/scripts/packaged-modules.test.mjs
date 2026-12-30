import { describe, expect, it } from "vitest";
import { importedPackages, missingPackages } from "./packaged-modules.mjs";

describe("packages the packaged app loads", () => {
  it("reads them from a built file, leaving out Node's, Electron's and its own chunks", () => {
    expect([...importedPackages([
      'import { app } from "electron";', 'import "node:fs";', 'import { join } from "path";', 'import { a } from "./chunks/a.js";',
      'import * as z from "zod";', 'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
      'const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");',
      'const path = createRequire(import.meta.url).resolve("wordnet-db");',
    ].join("\n"))]).toEqual(["zod", "@modelcontextprotocol/sdk", "pdfjs-dist", "wordnet-db"]);
  });

  it("names a needed package that was left out, but not an optional one", () => {
    const manifests = {
      "/node_modules/jsdom": { dependencies: { parse5: "1", undici: "1" }, optionalDependencies: { canvas: "1" } },
      "/node_modules/jsdom/node_modules/parse5": { dependencies: { entities: "1" } },
      "/node_modules/entities": { dependencies: { jsdom: "1" } },
    };
    expect(missingPackages(["jsdom"], (path) => manifests[path])).toEqual(["undici"]);
    expect(missingPackages(["jsdom"], (path) => ({ ...manifests, "/node_modules/undici": {} })[path])).toEqual([]);
  });
});
