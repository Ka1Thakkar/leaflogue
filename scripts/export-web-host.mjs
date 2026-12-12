#!/usr/bin/env node
/**
 * Build Leaflogue's web app for one host and copy it into that host's static
 * files, so the host serves Leaflogue's own interface from a folder of its site.
 *
 *   node scripts/export-web-host.mjs <host-project> --convex <url> [--public-links <url>] [--base /app/] [--home /] [--public-dir public]
 *
 * The copy is pinned to the host's Convex deployment (VITE_LEAFLOGUE_CONVEX_URL)
 * and, when the host serves public passage pages, links to them
 * (VITE_LEAFLOGUE_PUBLIC_LINKS). --home names the address the host opens it
 * at, when that isn't the folder (VITE_LEAFLOGUE_HOME): files in /app/, opened at /. It lands in <host>/<public-dir><base>, with a
 * marker file, so a later export replaces only a folder this script wrote.
 */
import { CONVEX_SCHEMA_VERSION, CONVEX_MUTATION_CONTRACT_VERSION } from "../packages/contracts/src/convex-version.ts";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MARKER = "leaflogue-web.json";

/** A folder such as "/app/": one or more plain segments, slashes at both ends. */
export function normalizeBase(raw) {
  if (!/^\/(?:[a-z0-9-]+\/)+$/u.test(raw)) throw new Error(`The base must look like /app/, not ${JSON.stringify(raw)}`);
  return raw;
}

/** Copies a built web app into the host. The build itself is `buildWeb`'s job. */
export function exportWebHost({ hostProject, distDirectory, base = "/app/", home, publicDirectory = "public", convexUrl, publicLinks }) {
  const host = resolve(hostProject);
  if (!existsSync(join(host, "package.json"))) throw new Error(`${host} is not a project (no package.json)`);
  const backendPath = join(host, "convex", "leaflogue-backend.json");
  if (existsSync(backendPath)) {
    const backend = JSON.parse(readFileSync(backendPath, "utf8"));
    if (backend.schemaVersion !== CONVEX_SCHEMA_VERSION || backend.mutationContractVersion !== CONVEX_MUTATION_CONTRACT_VERSION) {
      throw new Error(`Host backend contract ${backend.schemaVersion}/${backend.mutationContractVersion} differs from this renderer's ${CONVEX_SCHEMA_VERSION}/${CONVEX_MUTATION_CONTRACT_VERSION}. Export compatible source; the host was not changed.`);
    }
  }
  const folder = normalizeBase(base);
  const target = resolve(host, publicDirectory, `.${folder}`);
  if (!target.startsWith(resolve(host, publicDirectory) + sep)) throw new Error("The base must stay inside the host's public folder");
  if (existsSync(target)) {
    const marker = join(target, MARKER);
    if (!existsSync(marker) || JSON.parse(readFileSync(marker, "utf8")).format !== "leaflogue-web-host") {
      throw new Error(`${target} already holds the host's own files. Choose another --base or move them first.`);
    }
    rmSync(target, { recursive: true, force: true });
  }
  cpSync(distDirectory, target, { recursive: true });
  const manifest = {
    format: "leaflogue-web-host",
    version: JSON.parse(readFileSync(join(root, "apps/desktop/package.json"), "utf8")).version,
    schemaVersion: CONVEX_SCHEMA_VERSION,
    mutationContractVersion: CONVEX_MUTATION_CONTRACT_VERSION,
    sourceCommit: spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout?.trim() || undefined,
    base: folder,
    ...(home ? { home } : {}),
    convexUrl,
    ...(publicLinks ? { publicLinks } : {}),
  };
  writeFileSync(join(target, MARKER), `${JSON.stringify(manifest, null, 2)}\n`);
  return { target, manifest };
}

/** Builds apps/web pinned to one deployment, served from `base`. */
export function buildWeb({ convexUrl, publicLinks, base, home }) {
  const result = spawnSync("npm", ["run", "build", "--workspace", "@leaflogue/web"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      VITE_LEAFLOGUE_CONVEX_URL: convexUrl,
      LEAFLOGUE_WEB_BASE: base,
      // Empty when not asked for, so an address left in the shell can't switch publishing on.
      VITE_LEAFLOGUE_PUBLIC_LINKS: publicLinks ?? "",
      VITE_LEAFLOGUE_HOME: home ?? "",
    },
  });
  if (result.status !== 0) throw new Error("The web app did not build");
  return join(root, "apps/web/dist");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const hostProject = args.find((arg, index) => !arg.startsWith("--") && !args[index - 1]?.startsWith("--"));
  const convexUrl = option("--convex");
  if (!hostProject || !convexUrl) {
    console.error("Usage: node scripts/export-web-host.mjs <host-project> --convex <url> [--public-links <url>] [--base /app/] [--home /] [--public-dir public]");
    process.exit(2);
  }
  try {
    const base = normalizeBase(option("--base") ?? "/app/");
    const home = option("--home");
    const publicLinks = option("--public-links");
    const distDirectory = buildWeb({ convexUrl, publicLinks, base, home });
    const { target } = exportWebHost({ hostProject, distDirectory, base, home, publicDirectory: option("--public-dir") ?? "public", convexUrl, publicLinks });
    console.log(`Copied Leaflogue's web app to ${target}. Serve ${home ?? base} from ${base}index.html; its routes live after the #.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
