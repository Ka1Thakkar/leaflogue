/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShortcutOverrides } from "@leaflogue/contracts";
import { ShortcutProvider } from "../shortcuts/ShortcutProvider";
import { ShortcutSettings } from "./ShortcutSettings";

let root: Root;
let container: HTMLDivElement;
let saved: ShortcutOverrides;
let saveShortcuts: ReturnType<typeof vi.fn>;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  saved = {};
  saveShortcuts = vi.fn(async (overrides: ShortcutOverrides) => { saved = overrides; return overrides; });
  (window as unknown as { leaflogue: unknown }).leaflogue = { system: { describeShortcuts: async () => saved, saveShortcuts } };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(initial: ShortcutOverrides = {}) {
  saved = initial;
  await act(async () => { root.render(<ShortcutProvider><ShortcutSettings /></ShortcutProvider>); await tick(); });
}

const row = (id: string) => container.querySelector<HTMLElement>(`[data-shortcut="${id}"]`)!;
const keysButton = (id: string) => row(id).querySelector<HTMLButtonElement>("button")!;
const button = (scope: ParentNode, name: string) => Array.from(scope.querySelectorAll("button")).find((candidate) => candidate.textContent === name);

async function record(id: string, init: KeyboardEventInit) {
  await act(async () => { keysButton(id).click(); await tick(); });
  expect(keysButton(id).textContent).toBe("Press keys…");
  await act(async () => { keysButton(id).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); await tick(); });
}

describe("Settings › Keyboard shortcuts", () => {
  it("lists every action by group with its keys", async () => {
    await render();
    const groups = Array.from(container.querySelectorAll("h3")).map((heading) => heading.textContent);
    expect(groups).toEqual(["Panels", "Going places", "Adding things", "In the reader", "Help", "Closing"]);
    expect(keysButton("panel.toggle").textContent).toBe("Ctrl+Alt+B");
    expect(keysButton("capture.quote").textContent).toBe("Ctrl+Shift+N");
    expect(button(container, "Reset all")?.disabled).toBe(true);
  });

  it("records new keys and saves only the change", async () => {
    await render();
    await record("panel.toggle", { key: "p", code: "KeyP", ctrlKey: true, altKey: true });
    expect(saveShortcuts).toHaveBeenCalledWith({ "panel.toggle": "Mod+Alt+P" });
    expect(keysButton("panel.toggle").textContent).toBe("Ctrl+Alt+P");
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Open or close the side panel is now Ctrl+Alt+P.");
  });

  it("waits past a lone modifier, and Esc stops without changing anything", async () => {
    await render();
    await record("panel.toggle", { key: "Control", code: "ControlLeft", ctrlKey: true });
    expect(keysButton("panel.toggle").textContent).toBe("Press keys…");
    await act(async () => { keysButton("panel.toggle").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })); await tick(); });
    expect(keysButton("panel.toggle").textContent).toBe("Ctrl+Alt+B");
    expect(saveShortcuts).not.toHaveBeenCalled();
  });

  it("keeps the keys it records away from the rest of the app", async () => {
    const elsewhere = vi.fn();
    window.addEventListener("keydown", elsewhere);
    try {
      await render();
      await record("panel.toggle", { key: "p", code: "KeyP", ctrlKey: true, altKey: true });
      expect(elsewhere).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", elsewhere);
    }
  });

  it("refuses reserved keys with a plain explanation", async () => {
    await render();
    await record("panel.toggle", { key: "c", code: "KeyC", ctrlKey: true });
    expect(row("panel.toggle").querySelector('[role="alert"]')?.textContent).toBe("Ctrl+C copies text, so Leaflogue leaves it alone. Try other keys, or press Esc to stop.");
    await act(async () => { keysButton("panel.toggle").dispatchEvent(new KeyboardEvent("keydown", { key: "n", code: "KeyN", bubbles: true, cancelable: true })); await tick(); });
    expect(row("panel.toggle").querySelector('[role="alert"]')?.textContent).toMatch(/^Add Ctrl to N, so typing never sets it off\./u);
    expect(saveShortcuts).not.toHaveBeenCalled();
  });

  it("names the action that already has the keys, and can swap them", async () => {
    await render();
    await record("capture.quote", { key: "a", code: "KeyA", ctrlKey: true, altKey: true });
    const clash = row("capture.quote").querySelector<HTMLElement>('[role="alert"]')!;
    expect(clash.textContent).toMatch(/^Ctrl\+Alt\+A is already used for Add to library\./u);
    expect(saveShortcuts).not.toHaveBeenCalled();
    await act(async () => { button(clash, "Swap them")!.click(); await tick(); });
    expect(saveShortcuts).toHaveBeenCalledWith({ "add.library": "Mod+Shift+N", "capture.quote": "Mod+Alt+A" });
    expect(keysButton("add.library").textContent).toBe("Ctrl+Shift+N");
  });

  it("can move the keys here, leaving the other action without any", async () => {
    await render();
    await record("capture.quote", { key: "a", code: "KeyA", ctrlKey: true, altKey: true });
    await act(async () => { button(row("capture.quote"), "Use it here instead")!.click(); await tick(); });
    expect(saveShortcuts).toHaveBeenCalledWith({ "add.library": null, "capture.quote": "Mod+Alt+A" });
    expect(keysButton("add.library").textContent).toBe("None");
  });

  it("can cancel instead of taking another action's keys", async () => {
    await render();
    await record("capture.quote", { key: "a", code: "KeyA", ctrlKey: true, altKey: true });
    await act(async () => { button(row("capture.quote"), "Cancel")!.click(); await tick(); });
    expect(saveShortcuts).not.toHaveBeenCalled();
    expect(row("capture.quote").querySelector('[role="alert"]')).toBeNull();
  });

  it("removes keys, resets one shortcut, and resets them all", async () => {
    await render({ "panel.toggle": "Mod+Alt+P", "capture.quote": "Mod+Alt+Q" });
    await act(async () => { button(row("reader.keep"), "Remove")!.click(); await tick(); });
    expect(saveShortcuts).toHaveBeenLastCalledWith({ "panel.toggle": "Mod+Alt+P", "capture.quote": "Mod+Alt+Q", "reader.keep": null });
    await act(async () => { button(row("panel.toggle"), "Reset")!.click(); await tick(); });
    expect(saveShortcuts).toHaveBeenLastCalledWith({ "capture.quote": "Mod+Alt+Q", "reader.keep": null });
    await act(async () => { button(container, "Reset all")!.click(); await tick(); });
    expect(saveShortcuts).toHaveBeenLastCalledWith({});
    expect(keysButton("capture.quote").textContent).toBe("Ctrl+Shift+N");
  });

  it("asks before a reset takes keys another action has since been given", async () => {
    await render({ "capture.quote": "Mod+Alt+A", "add.library": null });
    await act(async () => { button(row("add.library"), "Reset")!.click(); await tick(); });
    expect(row("add.library").querySelector('[role="alert"]')?.textContent).toMatch(/^Ctrl\+Alt\+A is already used for Capture a quote\./u);
    expect(saveShortcuts).not.toHaveBeenCalled();
  });

  it("says so when the keys can't be saved", async () => {
    await render();
    saveShortcuts.mockRejectedValueOnce(new Error("disk full"));
    await record("panel.toggle", { key: "p", code: "KeyP", ctrlKey: true, altKey: true });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Your shortcuts couldn't be saved. Nothing was changed; try again.");
    expect(keysButton("panel.toggle").textContent).toBe("Ctrl+Alt+B");
  });
});
