import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadShortcutOverrides, loadUpdatePreferences, writeShortcutOverrides, writeUpdatePreferences } from "./config";

let directory: string;
let path: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "leaflogue-shortcuts-"));
  path = join(directory, "config.json");
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const load = () => loadShortcutOverrides({ defaultConfigPath: path, environment: {}, platform: "linux" });
const saved = () => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

describe("keyboard shortcuts in the config file", () => {
  it("starts with no changes when there is no file", () => {
    expect(load()).toEqual({});
  });

  it("round-trips only the changes, beside the other settings", () => {
    writeUpdatePreferences(path, { automaticCheck: true }, "linux");
    expect(writeShortcutOverrides(path, { "panel.toggle": "Mod+Alt+P", "reader.keep": null, "go.library": "Mod+1" }, "linux"))
      .toEqual({ "panel.toggle": "Mod+Alt+P", "reader.keep": null });
    expect(load()).toEqual({ "panel.toggle": "Mod+Alt+P", "reader.keep": null });
    expect(saved().shortcuts).toEqual({ "panel.toggle": "Mod+Alt+P", "reader.keep": null });
    expect(loadUpdatePreferences({ defaultConfigPath: path, environment: {}, platform: "linux" })).toEqual({ automaticCheck: true });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("removes the section once everything is back to its default", () => {
    writeShortcutOverrides(path, { "panel.toggle": "Mod+Alt+P" }, "linux");
    writeShortcutOverrides(path, {}, "linux");
    expect(saved()).not.toHaveProperty("shortcuts");
    expect(load()).toEqual({});
  });

  it("ignores unknown or invalid entries written by hand", () => {
    writeFileSync(path, JSON.stringify({ version: 1, shortcuts: { "panel.toggle": "mod+alt+p", "made.up": "Mod+J", "go.writing": "Mod+V", "go.threads": 3 } }), { mode: 0o600 });
    expect(load()).toEqual({ "panel.toggle": "Mod+Alt+P" });
  });

  it("falls back to the defaults when the file can't be read", () => {
    writeFileSync(path, "{ not json", { mode: 0o600 });
    expect(load()).toEqual({});
  });

  it("refuses to save shared or reserved keys", () => {
    expect(() => writeShortcutOverrides(path, { "capture.quote": "Mod+Alt+A" }, "linux")).toThrow(/share/u);
    expect(() => writeShortcutOverrides(path, { "go.library": "Mod+C" }, "linux")).toThrow(/invalid/u);
    expect(() => writeShortcutOverrides(path, "everything", "linux")).toThrow(/invalid/u);
  });
});
