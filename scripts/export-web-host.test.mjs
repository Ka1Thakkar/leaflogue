import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exportWebHost, normalizeBase } from "./export-web-host.mjs";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-web-host-test-"));
  const host = join(directory, "host");
  const dist = join(directory, "dist");
  mkdirSync(join(host, "public"), { recursive: true });
  writeFileSync(join(host, "package.json"), "{}\n");
  mkdirSync(join(dist, "assets"), { recursive: true });
  writeFileSync(join(dist, "index.html"), "<!doctype html>\n");
  writeFileSync(join(dist, "assets", "app.js"), "// built\n");
  return { directory, host, dist };
}

test("copies the build into the host's folder with a marker", () => {
  const { directory, host, dist } = fixture();
  try {
    const { manifest } = exportWebHost({ hostProject: host, distDirectory: dist, convexUrl: "https://quiet-otter-123.convex.cloud", publicLinks: "https://reading.example" });
    assert.equal(readFileSync(join(host, "public", "app", "index.html"), "utf8"), "<!doctype html>\n");
    assert.ok(existsSync(join(host, "public", "app", "assets", "app.js")));
    assert.equal(manifest.base, "/app/");
    assert.equal(JSON.parse(readFileSync(join(host, "public", "app", "leaflogue-web.json"), "utf8")).publicLinks, "https://reading.example");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("replaces an earlier export but never the host's own folder", () => {
  const { directory, host, dist } = fixture();
  try {
    exportWebHost({ hostProject: host, distDirectory: dist, convexUrl: "https://a.convex.cloud" });
    writeFileSync(join(host, "public", "app", "stale.js"), "// old build\n");
    exportWebHost({ hostProject: host, distDirectory: dist, convexUrl: "https://a.convex.cloud" });
    assert.ok(!existsSync(join(host, "public", "app", "stale.js")));

    mkdirSync(join(host, "public", "images"));
    writeFileSync(join(host, "public", "images", "logo.png"), "png");
    assert.throws(() => exportWebHost({ hostProject: host, distDirectory: dist, base: "/images/", convexUrl: "https://a.convex.cloud" }), /host's own files/u);
    assert.equal(readFileSync(join(host, "public", "images", "logo.png"), "utf8"), "png");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("accepts only a plain folder as the base", () => {
  assert.equal(normalizeBase("/app/"), "/app/");
  assert.equal(normalizeBase("/reading/app/"), "/reading/app/");
  for (const bad of ["/", "app/", "/app", "/../app/", "/a b/"]) assert.throws(() => normalizeBase(bad));
});

test("refuses a renderer/backend mismatch before replacing host files", () => {
  const { directory, host, dist } = fixture();
  try {
    mkdirSync(join(host, "convex"));
    writeFileSync(join(host, "convex", "leaflogue-backend.json"), JSON.stringify({ schemaVersion: 999, mutationContractVersion: 999 }));
    mkdirSync(join(host, "public", "app"));
    writeFileSync(join(host, "public", "app", "keep.txt"), "host remains intact");
    assert.throws(() => exportWebHost({ hostProject: host, distDirectory: dist }), /differs from this renderer/);
    assert.equal(readFileSync(join(host, "public", "app", "keep.txt"), "utf8"), "host remains intact");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
