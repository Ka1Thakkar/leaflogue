import { useLayoutEffect, useRef } from "react";

const ON = ["aria-selected", "aria-pressed", "aria-checked"] as const;

function isActive(element: Element): boolean {
  const current = element.getAttribute("aria-current");
  return (current !== null && current !== "false") || ON.some((name) => element.getAttribute(name) === "true");
}

/**
 * The highlight behind the chosen item of a tab row, switch or rail, which
 * slides to the next choice instead of jumping. Put it first inside the
 * container: it finds the chosen sibling by its ARIA state and measures it, so
 * items may be any size. With nothing chosen it fades out. ui.css holds the
 * look; a container sets `--slide-fill` and `--slide-radius` to change it.
 */
export function SlideMarker() {
  const marker = useRef<HTMLSpanElement>(null);
  const last = useRef<{ readonly item: Element; readonly at: string }>(undefined);

  const place = useRef(() => {
    const element = marker.current;
    const parent = element?.parentElement;
    if (!element || !parent) return;
    const item = Array.from(parent.children).find((child): child is HTMLElement => child !== element && isActive(child));
    element.toggleAttribute("data-hidden", !item);
    if (!item) return;
    const at = [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight].join(" ");
    // Unmoved: leave a slide already under way alone.
    if (last.current?.item === item && last.current.at === at) return;
    // Only a new choice slides. The first placement, and an item that itself moved or grew, are followed at once.
    element.toggleAttribute("data-instant", !last.current || last.current.item === item);
    element.style.width = `${item.offsetWidth}px`;
    element.style.height = `${item.offsetHeight}px`;
    element.style.transform = `translate(${item.offsetLeft}px, ${item.offsetTop}px)`;
    last.current = { item, at };
  });

  // Sizes also change without a render: fonts arriving, the window narrowing, a hidden panel opening.
  // Every item is watched, since one that grows moves those after it while the row keeps its size.
  const watch = useRef<{ readonly observer: ResizeObserver; readonly seen: WeakSet<Element> }>(undefined);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => place.current());
    watch.current = { observer, seen: new WeakSet() };
    return () => { observer.disconnect(); watch.current = undefined; };
  }, []);

  // Every render, since the choice lives in the siblings' attributes.
  useLayoutEffect(() => {
    place.current();
    const parent = marker.current?.parentElement;
    if (!parent || !watch.current) return;
    const { observer, seen } = watch.current;
    for (const element of [parent, ...parent.children]) {
      if (element === marker.current || seen.has(element)) continue;
      seen.add(element);
      observer.observe(element);
    }
  });

  return <span ref={marker} className="ui-slide" data-hidden="" aria-hidden="true" />;
}
