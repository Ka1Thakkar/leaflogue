import { openPopups } from "../components/reader-keys";

/** Which open popup is on top: a list or menu over the dialog that opened it, a modal dialog over the page's own panels. */
function rank(element: Element): number {
  const role = element.getAttribute("role");
  if (role === "listbox" || role === "menu") return 2;
  return element.tagName === "DIALOG" ? 1 : 0;
}

/**
 * Close the dialog, menu or popover on top, as Esc would; false when none is
 * open. A modal `<dialog>` is asked to cancel, so a dialog that refuses to be
 * dismissed (first-run setup) stays open; anything else gets an Esc key press
 * where it listens for one.
 */
export function closeTopmostPopup(root: Document = document): boolean {
  const popups = openPopups(root);
  if (popups.length === 0) return false;
  const top = popups.reduce((best, element) => (rank(element) >= rank(best) ? element : best));
  if (top.tagName === "DIALOG") {
    const dialog = top as HTMLDialogElement;
    if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
    return true;
  }
  const active = root.activeElement;
  const target = active && top.contains(active) ? active : top;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  return true;
}
