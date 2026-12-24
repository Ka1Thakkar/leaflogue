/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SlideMarker } from "./slide-marker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let resized: () => void;
let watched: Element[];
/** happy-dom lays nothing out, so each item's width is set here and they sit in a row. */
let widths: Record<string, number>;

beforeEach(() => {
  widths = { One: 40, Two: 60 };
  watched = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resized = callback; }
    observe(element: Element) { watched.push(element); }
    disconnect() { /* nothing held */ }
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return widths[this.textContent] ?? 0; });
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return this.textContent === "Two" ? widths.One! : 0; });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = (chosen?: string) => act(async () => root.render(<div><SlideMarker />{["One", "Two"].map((name) => <button key={name} aria-pressed={name === chosen}>{name}</button>)}</div>));
const marker = () => container.querySelector<HTMLElement>(".ui-slide")!;
const placed = () => [marker().style.transform, marker().style.width];

describe("SlideMarker", () => {
  it("appears on the first choice at once, then slides to the next", async () => {
    await show("One");
    expect(placed()).toEqual(["translate(0px, 0px)", "40px"]);
    expect(marker().hasAttribute("data-instant")).toBe(true);
    await show("Two");
    expect(placed()).toEqual(["translate(40px, 0px)", "60px"]);
    expect(marker().hasAttribute("data-instant")).toBe(false);
    // A render that changes nothing leaves the slide under way alone.
    await show("Two");
    expect(marker().hasAttribute("data-instant")).toBe(false);
  });

  it("follows an item whose size or place changes without a render", async () => {
    await show("Two");
    expect(watched).toEqual([container.firstElementChild, ...container.querySelectorAll("button")]);
    widths = { One: 50, Two: 66 };
    resized();
    expect(placed()).toEqual(["translate(50px, 0px)", "66px"]);
    expect(marker().hasAttribute("data-instant")).toBe(true);
  });

  it("hides while nothing is chosen", async () => {
    await show();
    expect(marker().hasAttribute("data-hidden")).toBe(true);
    await show("One");
    expect(marker().hasAttribute("data-hidden")).toBe(false);
    await show();
    expect(marker().hasAttribute("data-hidden")).toBe(true);
  });
});
