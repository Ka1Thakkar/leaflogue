import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject, type SyntheticEvent } from "react";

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

/**
 * Everything a modal `<dialog>` needs: it is shown while `open` is true and
 * hidden otherwise; Escape and a backdrop press call `onClose` (unless
 * `dismissible` is false, as for first-run setup); `focus` takes focus once the
 * dialog is showing, because a closed dialog refuses focus. Spread the result
 * onto the `<dialog>`.
 */
export function useModalDialog(open: boolean, onClose: () => void, options: {
  readonly focus?: RefObject<HTMLElement | null>;
  readonly dismissible?: boolean;
} = {}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { focus, dismissible = true } = options;
  const backdrop = useBackdropDismiss(onClose);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    if (open) focus?.current?.focus();
  }, [open, focus]);
  return {
    ref,
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); if (dismissible) onClose(); },
    ...(dismissible ? backdrop : {}),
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
