import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BACKGROUND_ARGUMENT, BackgroundPreferences, launchedInBackground, linuxAutostart, loginStartFor, type LoginStart } from "./background";

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "leaflogue-background-")); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("keeping Leaflogue running in the background", () => {
  it("is off until turned on, and remembers the choice", () => {
    const preferences = new BackgroundPreferences(join(folder, "background.json"));
    expect(preferences.keepRunning).toBe(false);
    preferences.keepRunning = true;
    expect(new BackgroundPreferences(join(folder, "background.json")).keepRunning).toBe(true);
    preferences.keepRunning = false;
    expect(preferences.keepRunning).toBe(false);
  });

  it("treats a damaged or linked file as off", () => {
    writeFileSync(join(folder, "background.json"), "{not json");
    expect(new BackgroundPreferences(join(folder, "background.json")).keepRunning).toBe(false);
    writeFileSync(join(folder, "elsewhere.json"), JSON.stringify({ keepRunning: true }));
    symlinkSync(join(folder, "elsewhere.json"), join(folder, "linked.json"));
    expect(new BackgroundPreferences(join(folder, "linked.json")).keepRunning).toBe(false);
  });
});

describe("opening at login", () => {
  it("adds and removes a Linux autostart entry that starts this copy in the background", () => {
    const start = linuxAutostart(folder, '/opt/Lea"flo$gue/leaflogue');
    expect(start.get()).toBe(false);
    start.set(true);
    const entry = readFileSync(join(folder, "autostart", "dev.leaflogue.desktop.desktop"), "utf8");
    expect(entry).toContain('Exec="/opt/Lea\\"flo\\$gue/leaflogue" --background');
    expect(entry.startsWith("[Desktop Entry]\nType=Application\n")).toBe(true);
    expect(start.get()).toBe(true);
    start.set(false);
    expect(existsSync(join(folder, "autostart", "dev.leaflogue.desktop.desktop"))).toBe(false);
    expect(start.get()).toBe(false);
  });

  it("uses the system's login items on macOS and Windows, and autostart on Linux, only in an installed copy", () => {
    const loginItems: LoginStart = { get: () => true, set: () => undefined };
    const base = { packaged: true, env: {}, executable: "/opt/Leaflogue/leaflogue", home: folder, loginItems };
    expect(loginStartFor({ ...base, platform: "darwin" })).toBe(loginItems);
    expect(loginStartFor({ ...base, platform: "win32" })).toBe(loginItems);
    expect(loginStartFor({ ...base, platform: "darwin", packaged: false })).toBeUndefined();
    // A Flatpak can't write the host's autostart folder.
    expect(loginStartFor({ ...base, platform: "linux", env: { FLATPAK_ID: "dev.leaflogue.Leaflogue" } })).toBeUndefined();

    // An AppImage starts the AppImage itself, from the XDG config folder when one is set.
    loginStartFor({ ...base, platform: "linux", env: { APPIMAGE: "/home/reader/Leaflogue.AppImage", XDG_CONFIG_HOME: join(folder, "xdg") } })!.set(true);
    expect(readFileSync(join(folder, "xdg", "autostart", "dev.leaflogue.desktop.desktop"), "utf8")).toContain('Exec="/home/reader/Leaflogue.AppImage" --background');
    loginStartFor({ ...base, platform: "linux" })!.set(true);
    expect(readFileSync(join(folder, ".config", "autostart", "dev.leaflogue.desktop.desktop"), "utf8")).toContain('Exec="/opt/Leaflogue/leaflogue" --background');
  });

  it("knows a launch at login from its argument or from macOS", () => {
    expect(launchedInBackground(["/opt/Leaflogue/leaflogue", BACKGROUND_ARGUMENT], false)).toBe(true);
    expect(launchedInBackground(["/Applications/Leaflogue.app/Contents/MacOS/Leaflogue"], true)).toBe(true);
    expect(launchedInBackground(["/opt/Leaflogue/leaflogue"], false)).toBe(false);
  });
});
