/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { appearanceConfiguration, BUILT_IN_THEMES } from "@leaflogue/appearance";
import { STATISTICS_MEDIA } from "@leaflogue/contracts";
import { colourBlindDistance, colourDistance, contrastRatio, MEDIUM_COLOUR_BLIND_DISTANCE, MEDIUM_DISTANCE, MEDIUM_TONES, mediumTones } from "@leaflogue/ui";
import { activateAppearance, activateStoredAppearance, applyAppearance } from "./appearance";

afterEach(() => {
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.appearance;
  vi.restoreAllMocks();
});

/** A media query whose listeners really are added and removed, so a stale one
 *  repaints the page in the test exactly as it would in the window. */
function stubSystemTheme(dark: boolean): (dark: boolean) => void {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  let matches = dark;
  vi.spyOn(window, "matchMedia").mockReturnValue({
    get matches() { return matches; },
    addEventListener: (_name: string, value: EventListenerOrEventListenerObject) => { listeners.add(value as (event: MediaQueryListEvent) => void); },
    removeEventListener: (_name: string, value: EventListenerOrEventListenerObject) => { listeners.delete(value as (event: MediaQueryListEvent) => void); },
  } as unknown as MediaQueryList);
  return (next: boolean) => {
    matches = next;
    for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent);
  };
}

describe("renderer appearance", () => {
  it("applies a complete requested variant without reloading", () => {
    const configuration = appearanceConfiguration({ themeId: "rose-pine", mode: "dark" });
    expect(applyAppearance(configuration, false)).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    expect(document.documentElement.style.getPropertyValue("--paper")).toBe("#191724");
    expect(document.documentElement.style.getPropertyValue("--foreground")).toBe("#e0def4");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("follows system changes only while system mode is active", () => {
    let listener: ((event: MediaQueryListEvent) => void) | undefined;
    const remove = vi.fn();
    vi.spyOn(window, "matchMedia").mockReturnValue({
      matches: false,
      addEventListener: (_name: string, value: EventListenerOrEventListenerObject) => { listener = value as (event: MediaQueryListEvent) => void; },
      removeEventListener: remove,
    } as unknown as MediaQueryList);
    activateAppearance(appearanceConfiguration({ themeId: "tokyo-night", mode: "system" }));
    expect(document.documentElement.dataset.appearance).toBe("light");
    listener?.({ matches: true } as MediaQueryListEvent);
    expect(document.documentElement.dataset.appearance).toBe("dark");
    activateAppearance(appearanceConfiguration({ themeId: "leaflogue", mode: "light" }));
    expect(remove).toHaveBeenCalledOnce();
  });

  it("stops repainting on system changes once a fixed mode is chosen", () => {
    const changeSystemTheme = stubSystemTheme(false);
    activateAppearance(appearanceConfiguration({ themeId: "tokyo-night", mode: "system" }));
    activateAppearance(appearanceConfiguration({ themeId: "tokyo-night", mode: "light" }));
    changeSystemTheme(true);
    expect(document.documentElement.dataset.appearance).toBe("light");
  });

  it("reopens in the stored theme after a restart", async () => {
    stubSystemTheme(false);
    await activateStoredAppearance(async () => appearanceConfiguration({ themeId: "nord", mode: "dark" }));
    expect(document.documentElement.dataset.theme).toBe("nord");
    expect(document.documentElement.dataset.appearance).toBe("dark");
  });

  it("leaves the stylesheet fallback alone when the stored appearance cannot be read", async () => {
    await activateStoredAppearance(async () => { throw new Error("configuration unreadable"); });
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--paper")).toBe("");
  });
});

describe("medium colours", () => {
  it("gives every tab of Statistics a colour", () => {
    expect([...MEDIUM_TONES]).toEqual([...STATISTICS_MEDIA]);
  });

  it("derives them from every built-in theme, readable as marks and plainly apart", () => {
    for (const theme of BUILT_IN_THEMES) {
      for (const mode of ["light", "dark"] as const) {
        const tokens = theme[mode];
        const tones = Object.values(mediumTones(tokens));
        for (const tone of tones) {
          expect(tone, `${theme.id} ${mode}`).not.toBe(tokens.ink);
          expect(contrastRatio(tone, tokens.paper), `${theme.id} ${mode} ${tone} on paper`).toBeGreaterThanOrEqual(3);
          expect(contrastRatio(tone, tokens.ruled), `${theme.id} ${mode} ${tone} on panels`).toBeGreaterThanOrEqual(3);
        }
        for (const [index, tone] of tones.entries()) {
          for (const other of tones.slice(index + 1)) {
            expect(colourDistance(tone, other), `${theme.id} ${mode} ${tone} and ${other}`).toBeGreaterThanOrEqual(MEDIUM_DISTANCE);
            expect(colourBlindDistance(tone, other), `${theme.id} ${mode} ${tone} and ${other}, colour-blind`).toBeGreaterThanOrEqual(MEDIUM_COLOUR_BLIND_DISTANCE);
          }
        }
      }
    }
  });

  it("sets them on the page with the theme", () => {
    applyAppearance(appearanceConfiguration({ themeId: "leaflogue", mode: "light" }), false);
    expect(document.documentElement.style.getPropertyValue("--medium-book")).toBe("#23518c");
    expect(document.documentElement.style.getPropertyValue("--medium-film")).toBe("#a3362c");
  });
});
