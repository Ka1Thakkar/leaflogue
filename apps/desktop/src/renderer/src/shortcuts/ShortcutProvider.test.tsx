/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShortcutId, ShortcutOverrides } from "@leaflogue/contracts";
import { isTypingTarget } from "./keys";
import { LAYER, ShortcutProvider, useShortcut, useShortcutKeys, type Layer, type ShortcutHandler } from "./ShortcutProvider";

let root: Root;
let container: HTMLDivElement;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function installBridge(system: Record<string, unknown> = {}) {
  (window as unknown as { leaflogue: unknown }).leaflogue = { system };
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  delete document.documentElement.dataset.platform;
  installBridge();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete document.documentElement.dataset.platform;
});

function Handler({ id, run, layer }: { readonly id: ShortcutId; readonly run: ShortcutHandler | undefined; readonly layer?: Layer }) {
  useShortcut(id, run, layer);
  return null;
}
function Label({ id }: { readonly id: ShortcutId }) {
  const keys = useShortcutKeys(id);
  return <output data-id={id} aria-label={keys?.aria}>{keys?.label ?? "none"}</output>;
}

async function render(children: React.ReactNode) {
  await act(async () => { root.render(<ShortcutProvider>{children}<input aria-label="Field" /><textarea aria-label="Notes" /><button type="button">Plain</button></ShortcutProvider>); await tick(); });
}

function press(init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

describe("the shortcut dispatcher", () => {
  it("runs the action for Ctrl keys on Windows and Linux, and ⌘ keys on a Mac", async () => {
    const run = vi.fn();
    await render(<Handler id="sidebar.toggle" run={run} />);
    expect(press({ key: "b", code: "KeyB", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: "b", code: "KeyB", metaKey: true }).defaultPrevented).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    root = createRoot(container);
    document.documentElement.dataset.platform = "darwin";
    await render(<Handler id="sidebar.toggle" run={run} />);
    press({ key: "b", code: "KeyB", metaKey: true });
    press({ key: "b", code: "KeyB", ctrlKey: true });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("leaves typing alone, except for the shortcuts that make sense in a field", async () => {
    const sidebar = vi.fn();
    const palette = vi.fn();
    await render(<><Handler id="sidebar.toggle" run={sidebar} /><Handler id="palette.toggle" run={palette} /></>);
    const field = container.querySelector("input")!;
    const notes = container.querySelector("textarea")!;
    expect(press({ key: "b", code: "KeyB", ctrlKey: true }, field).defaultPrevented).toBe(false);
    press({ key: "b", code: "KeyB", ctrlKey: true }, notes);
    expect(sidebar).not.toHaveBeenCalled();
    press({ key: "k", code: "KeyK", ctrlKey: true }, field);
    expect(palette).toHaveBeenCalledTimes(1);
    // A button is not a place to type.
    press({ key: "b", code: "KeyB", ctrlKey: true }, container.querySelector("button")!);
    expect(sidebar).toHaveBeenCalledTimes(1);
  });

  it("does nothing during IME composition or for keys another control already used", async () => {
    const run = vi.fn();
    await render(<Handler id="palette.toggle" run={run} />);
    press({ key: "k", code: "KeyK", ctrlKey: true, isComposing: true });
    const used = new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, cancelable: true });
    used.preventDefault();
    act(() => { window.dispatchEvent(used); });
    expect(run).not.toHaveBeenCalled();
  });

  it("asks the highest layer first and passes on when a handler declines", async () => {
    const calls: string[] = [];
    await render(<>
      <Handler id="search.page" run={() => { calls.push("page"); }} layer={LAYER.page} />
      <Handler id="search.page" run={() => { calls.push("reader"); return false; }} layer={LAYER.panel} />
    </>);
    press({ key: "f", code: "KeyF", ctrlKey: true });
    expect(calls).toEqual(["reader", "page"]);
  });

  it("does nothing, and lets the key through, where the action isn't available", async () => {
    await render(<Handler id="reader.bookmark" run={undefined} />);
    expect(press({ key: "d", code: "KeyD", ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it("uses the keys saved in Settings, and shows them where the action is offered", async () => {
    const overrides: ShortcutOverrides = { "panel.toggle": "Mod+Alt+P", "reader.keep": null };
    installBridge({ describeShortcuts: vi.fn(async () => overrides), saveShortcuts: vi.fn() });
    const run = vi.fn();
    await render(<><Handler id="panel.toggle" run={run} /><Label id="panel.toggle" /><Label id="reader.keep" /></>);
    press({ key: "b", code: "KeyB", ctrlKey: true, altKey: true });
    expect(run).not.toHaveBeenCalled();
    press({ key: "p", code: "KeyP", ctrlKey: true, altKey: true });
    expect(run).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-id="panel.toggle"]')?.textContent).toBe("Ctrl+Alt+P");
    expect(container.querySelector('[data-id="panel.toggle"]')?.getAttribute("aria-label")).toBe("Control+Alt+P");
    expect(container.querySelector('[data-id="reader.keep"]')?.textContent).toBe("none");
  });
});

describe("where someone is typing", () => {
  it("counts text fields and editable text, not buttons, checkboxes or read-only fields", () => {
    const make = (html: string) => { const wrapper = document.createElement("div"); wrapper.innerHTML = html; return wrapper.firstElementChild!; };
    expect(isTypingTarget(make('<input type="text">'))).toBe(true);
    expect(isTypingTarget(make('<input type="search">'))).toBe(true);
    expect(isTypingTarget(make("<textarea></textarea>"))).toBe(true);
    expect(isTypingTarget(make('<div contenteditable="true"><p>x</p></div>').firstElementChild)).toBe(true);
    expect(isTypingTarget(make('<input type="checkbox">'))).toBe(false);
    expect(isTypingTarget(make('<input type="search" readonly>'))).toBe(false);
    expect(isTypingTarget(make('<div contenteditable="false"></div>'))).toBe(false);
    expect(isTypingTarget(make("<button></button>"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
