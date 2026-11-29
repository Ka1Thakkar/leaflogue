import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from "react";

function outside(element: Element, x: number, y: number): boolean {
  const box = element.getBoundingClientRect();
  return x < box.left || x > box.right || y < box.top || y > box.bottom;
}

/**
 * Handlers for a modal `<dialog>`: a press that starts and ends on the backdrop
 * dismisses it. A text selection dragged out of the dialog, or a click on its own
 * padding, does not, so a half-written form is never lost by accident.
 */
export function useBackdropDismiss(onDismiss: () => void) {
  const pressedBackdrop = useRef(false);
  return {
    onPointerDown: (event: PointerEvent<HTMLDialogElement>) => {
      pressedBackdrop.current = event.target === event.currentTarget && outside(event.currentTarget, event.clientX, event.clientY);
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      const dismiss = pressedBackdrop.current && event.target === event.currentTarget
        && outside(event.currentTarget, event.clientX, event.clientY);
      pressedBackdrop.current = false;
      if (dismiss) onDismiss();
    },
  };
}

/** Closes an open `<details>` popover when a press lands anywhere outside it. */
export function useDetailsDismiss(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const onPress = (event: Event) => {
      const details = ref.current;
      if (details?.open && !details.contains(event.target as Node)) details.open = false;
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, [ref]);
}
