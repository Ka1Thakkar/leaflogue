import { useLayoutEffect, useRef, useState, type HTMLAttributes } from "react";

/**
 * A long quote scrolls inside a box of a few lines, so the page never moves.
 * Spread the props on the box: only when it overflows does it get
 * `data-scrolls` ("" while more is below, "end" at the bottom, for the fade)
 * and a tab stop, so the keyboard can scroll it too.
 */
export function useScrollFade<T extends HTMLElement>(text: string | undefined) {
  const ref = useRef<T>(null);
  const [scrolls, setScrolls] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    setScrolls(element ? element.scrollHeight > element.clientHeight + 1 : false);
    setAtEnd(false);
    if (element) element.scrollTop = 0;
  }, [text]);
  const onScroll = () => {
    const element = ref.current;
    if (element) setAtEnd(element.scrollTop + element.clientHeight >= element.scrollHeight - 1);
  };
  const props: HTMLAttributes<T> & { "data-scrolls"?: string; "data-focus-region"?: string } = scrolls ? { "data-scrolls": atEnd ? "end" : "", "data-focus-region": "", tabIndex: 0, onScroll } : {};
  return [ref, props] as const;
}
