// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { onScrollbarLane, revealScrollbarsOnHover, SCROLLBAR_HOVER_ATTRIBUTE } from "./scrollbars";

/** A 300×200 pane at (0, 0) whose content is 288px wide: a 12px bar on the right. */
function pane(scrollHeight = 900): HTMLElement {
  const element = document.createElement("div");
  const geometry = { clientWidth: 288, clientHeight: 200, clientLeft: 0, clientTop: 0, scrollWidth: 288, scrollHeight };
  for (const [key, value] of Object.entries(geometry)) Object.defineProperty(element, key, { value });
  element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, x: 0, y: 0, toJSON: () => ({}) });
  document.body.append(element);
  return element;
}

function pointer(type: string, target: Element, clientX: number, clientY: number): void {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
  target.dispatchEvent(event);
}

afterEach(() => { document.body.replaceChildren(); });

describe("scrollbar lane", () => {
  it("is the strip beside the content, only when the pane scrolls", () => {
    expect(onScrollbarLane(pane(), 294, 100)).toBe(true);
    expect(onScrollbarLane(pane(), 120, 100)).toBe(false);
    expect(onScrollbarLane(pane(200), 294, 100)).toBe(false);
  });
});

describe("revealScrollbarsOnHover", () => {
  it("marks the pane only while the pointer is on its bar", () => {
    const element = pane();
    const stop = revealScrollbarsOnHover(document);
    pointer("pointermove", element, 120, 100);
    expect(element.hasAttribute(SCROLLBAR_HOVER_ATTRIBUTE)).toBe(false);
    pointer("pointermove", element, 294, 150);
    expect(element.hasAttribute(SCROLLBAR_HOVER_ATTRIBUTE)).toBe(true);
    pointer("pointermove", element, 120, 100);
    expect(element.hasAttribute(SCROLLBAR_HOVER_ATTRIBUTE)).toBe(false);
    stop();
  });

  it("keeps the thumb shown while it is dragged off the bar", () => {
    const element = pane();
    const stop = revealScrollbarsOnHover(document);
    pointer("pointermove", element, 294, 20);
    pointer("pointerdown", element, 294, 20);
    pointer("pointermove", document.body, 500, 400);
    expect(element.hasAttribute(SCROLLBAR_HOVER_ATTRIBUTE)).toBe(true);
    pointer("pointerup", document.body, 500, 400);
    expect(element.hasAttribute(SCROLLBAR_HOVER_ATTRIBUTE)).toBe(false);
    stop();
  });

  it("clears the mark when stopped", () => {
    const element = pane();
    const stop = revealScrollbarsOnHover(document);
    pointer("pointermove", element, 294, 150);
    stop();
    expect(element.hasAttribute(SCROLLBAR_HOVER_ATTRIBUTE)).toBe(false);
  });
});
