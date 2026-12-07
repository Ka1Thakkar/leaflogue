/** Set on a scroll container while the pointer is on its scrollbar (track or thumb). */
export const SCROLLBAR_HOVER_ATTRIBUTE = "data-scrollbar-hover";

/** True when (x, y) falls in the element's scrollbar lane rather than its content. */
export function onScrollbarLane(element: Element, x: number, y: number): boolean {
  const scrollsDown = element.scrollHeight > element.clientHeight;
  const scrollsAcross = element.scrollWidth > element.clientWidth;
  if (!scrollsDown && !scrollsAcross) return false;
  // The window's own scrollbar sits outside the root element's box, so the
  // root measures against the viewport instead.
  const view = element.ownerDocument.defaultView;
  const isRoot = element === element.ownerDocument.documentElement && view !== null;
  const box = isRoot ? { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight } : element.getBoundingClientRect();
  if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return false;
  const contentRight = isRoot ? element.clientWidth : box.left + element.clientLeft + element.clientWidth;
  const contentBottom = isRoot ? element.clientHeight : box.top + element.clientTop + element.clientHeight;
  return (scrollsDown && x >= contentRight) || (scrollsAcross && y >= contentBottom);
}

/**
 * Scrollbar thumbs stay hidden until the pointer reaches the bar itself. CSS can
 * only tell when a whole pane is hovered, so this marks the container whose
 * lane is under the pointer, and keeps it marked while its thumb is dragged.
 */
export function revealScrollbarsOnHover(doc: Document): () => void {
  let marked: Element | null = null;
  let dragging = false;
  const mark = (element: Element | null) => {
    if (element === marked) return;
    marked?.removeAttribute(SCROLLBAR_HOVER_ATTRIBUTE);
    element?.setAttribute(SCROLLBAR_HOVER_ATTRIBUTE, "");
    marked = element;
  };
  // The scrollbar belongs to its container, so the event's target is the container.
  const laneUnder = (event: PointerEvent) =>
    event.target instanceof doc.defaultView!.Element && onScrollbarLane(event.target, event.clientX, event.clientY) ? event.target : null;
  const onMove = (event: PointerEvent) => { if (!dragging) mark(laneUnder(event)); };
  const onDown = (event: PointerEvent) => { dragging = laneUnder(event) !== null; };
  const onUp = (event: PointerEvent) => { dragging = false; mark(laneUnder(event)); };
  const onLeave = () => { if (!dragging) mark(null); };
  const options = { passive: true, capture: true } as const;
  doc.addEventListener("pointermove", onMove, options);
  doc.addEventListener("pointerdown", onDown, options);
  doc.addEventListener("pointerup", onUp, options);
  doc.addEventListener("pointercancel", onUp, options);
  doc.documentElement.addEventListener("pointerleave", onLeave, options);
  return () => {
    doc.removeEventListener("pointermove", onMove, options);
    doc.removeEventListener("pointerdown", onDown, options);
    doc.removeEventListener("pointerup", onUp, options);
    doc.removeEventListener("pointercancel", onUp, options);
    doc.documentElement.removeEventListener("pointerleave", onLeave, options);
    mark(null);
  };
}
