import { extractFile, listPackage } from "@electron/asar";
import { statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";

/**
 * `build.files` in package.json leaves out packages that are already bundled
 * into `out/` (the interface's, mostly) or are never loaded. Nothing else
 * would notice one left out by mistake until the feature that loads it is
 * used, so every package is checked before it is signed.
 */

/** The archive was 250 MB with everything in it; well above today's size, and well below that. */
const MAX_ARCHIVE_BYTES = 130 * 1024 * 1024;

const BUILTIN = new Set([...builtinModules, "electron"]);

/** The packages a built main-process file loads when it runs. */
export function importedPackages(source) {
  const names = new Set();
  for (const [, specifier] of source.matchAll(/(?:^import\s(?:[^"'\n]*\sfrom\s*)?|\bimport\(|\brequire\(|\.resolve\()["']([^"'\n]+)["']/gmu)) {
    if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) continue;
    const name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
    if (!BUILTIN.has(name)) names.add(name);
  }
  return names;
}

/** Packages reachable from `roots` that the archive doesn't hold, following only required dependencies. */
export function missingPackages(roots, readManifest) {
  const missing = new Set();
  const seen = new Set();
  const visit = (name, from) => {
    // Node looks beside the package first, then in each folder above it.
    for (let base = from; ; base = base.slice(0, Math.max(0, base.lastIndexOf("/node_modules/")))) {
      const path = `${base}/node_modules/${name}`;
      const manifest = seen.has(path) ? {} : readManifest(path);
      if (manifest) {
        if (seen.has(path)) return;
        seen.add(path);
        const optional = manifest.optionalDependencies ?? {};
        for (const dependency of Object.keys(manifest.dependencies ?? {})) if (!(dependency in optional)) visit(dependency, path);
        return;
      }
      if (!base) break;
    }
    missing.add(name);
  };
  for (const root of roots) visit(root, "");
  return [...missing].sort();
}

/** Files read by path rather than imported, so nothing else names them. */
const REQUIRED_FILES = [
  "out/main/index.js",
  "out/main/app.js",
  "out/main/mcp.js",
  "out/main/article-worker.js",
  "out/main/import-worker.js",
  "out/main/pdf-worker.js",
  "out/renderer/index.html",
  "node_modules/pdfjs-dist/legacy/build/pdf.mjs",
  "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
  ...["noun", "verb", "adj", "adv"].flatMap((part) => [`node_modules/wordnet-db/dict/index.${part}`, `node_modules/wordnet-db/dict/data.${part}`]),
];

export function verifyPackagedModules(resources) {
  const archive = join(resources, "app.asar");
  const members = new Set(listPackage(archive).map((member) => member.replaceAll("\\", "/").replace(/^\//u, "")));
  const read = (path) => extractFile(archive, join(...path.split("/"))).toString("utf8");
  const files = REQUIRED_FILES.filter((file) => !members.has(file));
  const roots = new Set([...members].filter((member) => /^out\/main\/.*\.js$/u.test(member)).flatMap((member) => [...importedPackages(read(member))]));
  const packages = missingPackages(roots, (path) => {
    const manifest = `${path.replace(/^\//u, "")}/package.json`;
    return members.has(manifest) ? JSON.parse(read(manifest)) : undefined;
  });
  if (files.length > 0 || packages.length > 0) {
    throw new Error(`Packaged app is missing ${[...files, ...packages].join(", ")}; check build.files in apps/desktop/package.json`);
  }
  const { size } = statSync(archive);
  if (size > MAX_ARCHIVE_BYTES) {
    throw new Error(`app.asar is ${Math.round(size / 1024 / 1024)} MB; leave packages the app doesn't load out of build.files in apps/desktop/package.json`);
  }
}
