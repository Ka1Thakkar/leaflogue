/** @vitest-environment happy-dom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyHints } from "./key-hints";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe() {
  useKeyHints();
  return null;
}

const shown = () => document.documentElement.dataset.keyHints !== undefined;
const key = (type: "keydown" | "keyup", name: string) => window.dispatchEvent(new KeyboardEvent(type, { key: name }));

describe("shortcut hints", () => {
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.dataset.platform = "linux";
    root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    delete document.documentElement.dataset.platform;
  });

  it("show while the modifier is held on its own, and hide when it is let go", () => {
    key("keydown", "Control");
    expect(shown()).toBe(false);
    vi.advanceTimersByTime(400);
    expect(shown()).toBe(true);
    key("keyup", "Control");
    expect(shown()).toBe(false);
  });

  it("never flash during a quick shortcut", () => {
    key("keydown", "Control");
    key("keydown", "k");
    vi.advanceTimersByTime(400);
    expect(shown()).toBe(false);
  });

  it("list every modifier held, whichever order and whichever starts", () => {
    const mode = () => document.documentElement.dataset.keyHints;
    key("keydown", "Control");
    vi.advanceTimersByTime(400);
    expect(mode()).toBe("ctrl");
    key("keydown", "Shift");
    expect(mode()).toBe("ctrl shift");
    key("keydown", "Alt");
    expect(mode()).toBe("alt ctrl shift");
    key("keyup", "Control");
    expect(mode()).toBe("alt shift");
    key("keyup", "Alt");
    key("keyup", "Shift");
    expect(shown()).toBe(false);
    // Shift alone shows the shortcuts with ⇧ too.
    key("keydown", "Shift");
    vi.advanceTimersByTime(400);
    expect(mode()).toBe("shift");
    key("keydown", "Meta");
    expect(mode()).toBe("meta shift");
  });

  it("hide when another key is pressed or the window loses focus", () => {
    key("keydown", "Control");
    vi.advanceTimersByTime(400);
    key("keydown", "1");
    expect(shown()).toBe(false);
    key("keydown", "Control");
    vi.advanceTimersByTime(400);
    window.dispatchEvent(new Event("blur"));
    expect(shown()).toBe(false);
  });
});
