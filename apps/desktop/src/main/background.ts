import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Leaflogue in the background: staying in the menu bar (macOS) or tray when
 * its last window closes, and starting there when you log in, so approved
 * readers keep importing. Both are off until you turn them on in Settings.
 */

/** Passed when the operating system starts Leaflogue at login, where it can pass arguments. */
export const BACKGROUND_ARGUMENT = "--background";

/** Whether closing the last window keeps Leaflogue running, kept beside the window workspace. */
export class BackgroundPreferences {
  constructor(private readonly path: string) {}

  get keepRunning(): boolean {
    try {
      if (lstatSync(this.path).isSymbolicLink()) return false;
      const stored = JSON.parse(readFileSync(this.path, "utf8")) as { keepRunning?: unknown };
      return stored.keepRunning === true;
    } catch {
      return false;
    }
  }

  set keepRunning(enabled: boolean) {
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify({ keepRunning: enabled }), { mode: 0o600 });
    renameSync(temporary, this.path);
  }
}

/** Starting at login, as each platform does it. */
export interface LoginStart {
  get(): boolean;
  set(enabled: boolean): void;
}

/** A value for a desktop entry's Exec line, quoted as the Desktop Entry Specification asks. */
function execArgument(value: string): string {
  return `"${value.replace(/[\\"`$]/gu, (character) => `\\${character}`)}"`;
}

/**
 * Linux desktops start what `~/.config/autostart` lists. The entry starts
 * this installation (the AppImage itself, when that is how it runs) in the
 * background.
 */
export function linuxAutostart(configHome: string, executable: string): LoginStart {
  const file = join(configHome, "autostart", "dev.leaflogue.desktop.desktop");
  return {
    get() {
      try {
        return !lstatSync(file).isSymbolicLink() && readFileSync(file, "utf8").includes(BACKGROUND_ARGUMENT);
      } catch {
        return false;
      }
    },
    set(enabled) {
      if (!enabled) {
        rmSync(file, { force: true });
        return;
      }
      mkdirSync(dirname(file), { recursive: true });
      const entry = [
        "[Desktop Entry]",
        "Type=Application",
        "Name=Leaflogue",
        "Comment=Import highlights from approved e-readers",
        `Exec=${execArgument(executable)} ${BACKGROUND_ARGUMENT}`,
        "Terminal=false",
        "X-GNOME-Autostart-enabled=true",
        "",
      ].join("\n");
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, entry, { mode: 0o644 });
      renameSync(temporary, file);
    },
  };
}

/** How this build can start at login, or undefined where it can't (a development build, or a Flatpak sandbox). */
export function loginStartFor(options: {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  readonly env: NodeJS.ProcessEnv;
  readonly executable: string;
  readonly home: string;
  /** Electron's login items, for macOS and Windows. */
  readonly loginItems: LoginStart;
}): LoginStart | undefined {
  if (!options.packaged) return undefined;
  if (options.platform === "darwin" || options.platform === "win32") return options.loginItems;
  if (options.platform !== "linux" || options.env.FLATPAK_ID) return undefined;
  const configHome = options.env.XDG_CONFIG_HOME?.startsWith("/") ? options.env.XDG_CONFIG_HOME : join(options.home, ".config");
  return linuxAutostart(configHome, options.env.APPIMAGE || options.executable);
}

/** Whether this launch is the one the operating system made at login. */
export function launchedInBackground(argv: readonly string[], openedAtLogin: boolean): boolean {
  return openedAtLogin || argv.includes(BACKGROUND_ARGUMENT);
}
