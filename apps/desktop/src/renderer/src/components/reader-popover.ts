import { useLayoutEffect, type RefObject } from "react";

interface Bounds { left: number; top: number; right: number; bottom: number }
/** Where a popover may open: `top` just below what it acts on, `above` that thing's top edge when it is taller than a point. */
export interface PopoverAnchor { readonly left: number; readonly top: number; readonly above?: number }
const GAP = 8;
/** Prefer below the anchor, flip above what it acts on so it never covers it, then clamp to the visible reader. */
export function readerPopoverPosition(anchor: PopoverAnchor, size: { width: number; height: number }, bounds: Bounds) {
  const left = Math.max(bounds.left, Math.min(anchor.left, bounds.right - size.width));
  const preferred = anchor.top + size.height <= bounds.bottom ? anchor.top : (anchor.above === undefined ? anchor.top - 3 * GAP : anchor.above - GAP) - size.height;
  return { left, top: Math.max(bounds.top, Math.min(preferred, bounds.bottom - size.height)) };
}

/** Measure actual content, including expanded notes, instead of assuming a fixed height. */
export function useReaderPopover(panel: RefObject<HTMLDivElement | null>, frame: RefObject<HTMLIFrameElement | null>, anchor: PopoverAnchor | undefined) {
  // Set up once per anchor, not on every reader render: the observer and listeners re-place it when sizes change.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || !anchor) return;
    const place = () => {
      const reader = frame.current?.getBoundingClientRect();
      const bounds = { left: Math.max(8, (reader?.left ?? 0) + 8), top: Math.max(8, (reader?.top ?? 0) + 8), right: Math.min(innerWidth - 8, (reader?.right ?? innerWidth) - 8), bottom: Math.min(innerHeight - 8, (reader?.bottom ?? innerHeight) - 8) };
      element.style.setProperty("max-width", `${Math.min(340, Math.max(0, bounds.right - bounds.left))}px`);
      element.style.setProperty("max-height", `${Math.max(0, bounds.bottom - bounds.top)}px`);
      element.style.setProperty("overflow-y", "auto");
      const rect = element.getBoundingClientRect();
      const position = readerPopoverPosition(anchor, rect, bounds);
      element.style.setProperty("left", `${position.left}px`); element.style.setProperty("top", `${position.top}px`);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    if (frame.current) observer.observe(frame.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [panel, frame, anchor]);
}
