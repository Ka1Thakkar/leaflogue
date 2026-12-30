/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Notify = (entries: { target: Element; isIntersecting: boolean; boundingClientRect: { height: number } }[]) => void;

let notify: Notify;
let options: IntersectionObserverInit;
let watched: Set<Element>;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  watched = new Set();
  // Each test gets its own shared observer.
  vi.resetModules();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: Notify, given: IntersectionObserverInit) { notify = callback; options = given; }
    observe(element: Element) { watched.add(element); }
    unobserve(element: Element) { watched.delete(element); }
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function card(initial = false) {
  const { useNearScreen } = await import("./near-screen");
  function Card({ keep }: { readonly keep: boolean }) {
    const { near, height, ref } = useNearScreen(keep);
    return near
      ? <article key="whole" ref={ref}>Whole <button>Edit</button></article>
      : <article key="resting" ref={ref} data-resting="" style={{ height }}>Words</article>;
  }
  const keep = (next: boolean) => act(async () => root.render(<Card keep={next} />));
  await keep(initial);
  return { keep };
}

const article = () => host.querySelector("article")!;
const resting = () => article().hasAttribute("data-resting");
const see = (isIntersecting: boolean, height = 240) =>
  act(async () => notify([{ target: article(), isIntersecting, boundingClientRect: { height } }]));

describe("useNearScreen", () => {
  it("rests a card far from the screen at its own height, and brings it back", async () => {
    await card();
    expect(resting()).toBe(false);
    await see(false);
    expect(resting()).toBe(true);
    expect(article().style.height).toBe("240px");
    // The stand-in is watched in the whole card's place, and only it.
    expect([...watched]).toEqual([article()]);
    await see(true);
    expect(resting()).toBe(false);
    expect([...watched]).toEqual([article()]);
  });

  it("leaves a card alone while the reader is using it or its list is hidden", async () => {
    await card();
    host.querySelector("button")!.focus();
    await see(false);
    expect(resting()).toBe(false);
    host.querySelector("button")!.blur();
    await see(false, 0);
    expect(resting()).toBe(false);
  });

  it("measures from what scrolls the list, so the margin reaches past its edge", async () => {
    host.style.overflowY = "auto";
    await card();
    expect(options.root).toBe(host);
  });

  it("keeps a card whole while a reflection deleted from it can be undone", async () => {
    await card();
    article().append(Object.assign(document.createElement("span"), { hidden: true }));
    article().lastElementChild!.setAttribute("data-awaiting-undo", "");
    await see(false);
    expect(resting()).toBe(false);
  });

  it("keeps the card a link opened whole wherever it is", async () => {
    const view = await card(true);
    await see(false);
    expect(resting()).toBe(false);
    await view.keep(false);
    expect(resting()).toBe(true);
    await view.keep(true);
    expect(resting()).toBe(false);
  });
});
