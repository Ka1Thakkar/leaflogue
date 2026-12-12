import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultWindowSize, internalWindowRoute, WindowWorkspace } from "./window-workspace";
import { ResumeWrites } from "./resume-writes";

describe("window workspace", () => {
  it("rejects external, malformed and oversized destinations", () => {
    for (const route of ["https://example.com", "javascript:alert(1)", "#/library#https://example.com", "#/unknown", "#/library?x=" + "a".repeat(2100)]) expect(() => internalWindowRoute(route)).toThrow();
    expect(internalWindowRoute("#/library/abc?reader=1")).toBe("#/library/abc?reader=1");
  });
  it("opens a reader pop-out book-shaped and every other window at the usual size", () => {
    expect(defaultWindowSize("#/library/abc?reader=1&window=reader")).toEqual({ width: 760, height: 900 });
    expect(defaultWindowSize("#/library/abc?reader=1")).toEqual({ width: 1180, height: 780 });
    expect(defaultWindowSize("#/library/abc?window=readers")).toEqual({ width: 1180, height: 780 });
  });
  it("persists opt-in restoration separately from reopening closed destinations", () => {
    const root = mkdtempSync(join(tmpdir(), "leaflogue-workspace-"));
    try {
      const path = join(root, "workspace.json");
      const workspace = new WindowWorkspace(path);
      expect(workspace.state.restore).toBe(false);
      const window = { route: "#/threads", width: 1180, height: 780 };
      workspace.state.restore = true; workspace.state.windows = Array.from({ length: 15 }, () => window); workspace.closed(window);
      const restored = new WindowWorkspace(path);
      expect(restored.state.windows).toHaveLength(15);
      expect(restored.state.restore).toBe(true);
      expect(restored.reopen()).toEqual(window);
      expect(restored.reopen()).toBeUndefined();
      expect((JSON.parse(readFileSync(path, "utf8")) as { closed: unknown }).closed).toEqual([]);
      writeFileSync(path, '{"restore":true,"windows":[null,{"route":"https://evil.test"}],"closed":[]}');
      expect(new WindowWorkspace(path).state.windows).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
describe("reading position concurrency", () => {
  it("drops a delayed old-window flush and serializes an in-flight older write", async () => {
    const queue = new ResumeWrites();
    const writes: number[] = [];
    let release!: () => void;
    const first = queue.run("book", 10, async () => { await new Promise<void>((resolve) => { release = resolve; }); writes.push(10); });
    await Promise.resolve(); await Promise.resolve();
    const latest = queue.run("book", 20, async () => { writes.push(20); });
    const newest = queue.run("book", 30, async () => { writes.push(30); });
    await queue.run("book", 5, async () => { writes.push(5); });
    release(); await Promise.all([first, latest, newest]);
    expect(writes).toEqual([10, 30]);
  });
  it("a failed save does not block subsequent reading", async () => {
    const queue = new ResumeWrites();
    await expect(queue.run("book", 1, async () => { throw new Error("disk"); })).rejects.toThrow("disk");
    await expect(queue.run("book", 2, async () => undefined)).resolves.toBeUndefined();
    await expect(queue.run("book", Infinity, async () => undefined)).rejects.toThrow();
  });
});
