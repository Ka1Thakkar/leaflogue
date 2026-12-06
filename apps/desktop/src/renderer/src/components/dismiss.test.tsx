/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dialog } from "./shared";
import { ImportNotifications } from "./Imports";
import { useModalDialog } from "./dismiss";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const press = (target: Element, at = { clientX: 4000, clientY: 4000 }) => {
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, ...at }));
  target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, ...at }));
};
const click = (target: Element, at = { clientX: 4000, clientY: 4000 }) =>
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, ...at }));

describe("popups close when you click outside them", () => {
  function openDialog() {
    act(() => root.render(<Dialog label="Add quote" title="Add quote">{() => <input aria-label="Quote" />}</Dialog>));
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Add quote"]')!.click());
    const dialog = container.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    return dialog;
  }

  it("closes a dialog when a press starts and ends on its backdrop", () => {
    const dialog = openDialog();
    act(() => { press(dialog); click(dialog); });
    expect(dialog.open).toBe(false);
  });

  it("keeps a dialog open when a text selection inside it ends on the backdrop", () => {
    const dialog = openDialog();
    const input = dialog.querySelector("input")!;
    act(() => {
      input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 1, clientY: 1 }));
      dialog.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 4000, clientY: 4000 }));
      click(dialog);
    });
    expect(dialog.open).toBe(true);
  });

  it("closes a dialog with Escape and gives focus back to what opened it", () => {
    const dialog = openDialog();
    act(() => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(container.querySelector('button[aria-label="Add quote"]'));
  });

  it("never dismisses a dialog marked as not dismissible", () => {
    function Wizard() {
      const modal = useModalDialog(true, () => { throw new Error("must not close"); }, { dismissible: false });
      return <dialog {...modal}><p>Finish setting up first</p></dialog>;
    }
    act(() => root.render(<Wizard />));
    const dialog = container.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    act(() => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); press(dialog); click(dialog); });
    expect(dialog.open).toBe(true);
  });

  it("closes the notifications popover on a click elsewhere, but not inside it", () => {
    act(() => root.render(<><ImportNotifications history={[]} onDismiss={() => undefined} onOpenImport={() => undefined} /><main id="elsewhere">Elsewhere</main></>));
    const details = container.querySelector("details")!;
    const elsewhere = container.querySelector("#elsewhere")!;
    act(() => { details.open = true; });
    act(() => { press(details.querySelector("h2")!); click(details.querySelector("h2")!); });
    expect(details.open).toBe(true);
    act(() => { press(elsewhere); click(elsewhere); });
    expect(details.open).toBe(false);
  });
});
