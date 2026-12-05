/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeTopmostPopup } from "./close";

/** happy-dom lays nothing out; give shown elements a box. */
function showing(element: Element) {
  element.getClientRects = () => [{ width: 10, height: 10 }] as unknown as DOMRectList;
  return element;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("⌘W's first step: whatever is on top", () => {
  it("reports nothing to close when no popup is open", () => {
    document.body.innerHTML = '<dialog></dialog><div role="dialog" hidden></div>';
    expect(closeTopmostPopup()).toBe(false);
  });

  it("cancels an open modal dialog, as Esc would", () => {
    const dialog = showing(document.body.appendChild(document.createElement("dialog"))) as HTMLDialogElement;
    dialog.setAttribute("open", "");
    const cancel = vi.fn();
    dialog.addEventListener("cancel", cancel);
    expect(closeTopmostPopup()).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
  });

  it("leaves a dialog open when it refuses to be dismissed", () => {
    const dialog = showing(document.body.appendChild(document.createElement("dialog"))) as HTMLDialogElement;
    dialog.setAttribute("open", "");
    dialog.addEventListener("cancel", (event) => event.preventDefault());
    expect(closeTopmostPopup()).toBe(true);
    expect(dialog.open).toBe(true);
  });

  it("closes a list or menu before the dialog it opened from, with an Esc where it listens", () => {
    const dialog = showing(document.body.appendChild(document.createElement("dialog"))) as HTMLDialogElement;
    dialog.setAttribute("open", "");
    const list = showing(document.body.appendChild(document.createElement("div")));
    list.setAttribute("role", "listbox");
    const keys: string[] = [];
    list.addEventListener("keydown", (event) => keys.push((event as KeyboardEvent).key));
    expect(closeTopmostPopup()).toBe(true);
    expect(keys).toEqual(["Escape"]);
    expect(dialog.open).toBe(true);
  });

  it("closes a modal dialog before a panel's own dialog beneath it", () => {
    const options = showing(document.body.appendChild(document.createElement("div")));
    options.setAttribute("role", "dialog");
    const escapes = vi.fn();
    options.addEventListener("keydown", escapes);
    const dialog = showing(document.body.appendChild(document.createElement("dialog"))) as HTMLDialogElement;
    dialog.setAttribute("open", "");
    closeTopmostPopup();
    expect(dialog.open).toBe(false);
    expect(escapes).not.toHaveBeenCalled();
    closeTopmostPopup();
    expect(escapes).toHaveBeenCalledTimes(1);
  });
});
