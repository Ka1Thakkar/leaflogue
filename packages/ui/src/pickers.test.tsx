/** @vitest-environment happy-dom */
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ComboBox } from "./pickers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
afterEach(() => container.remove());

function Series() {
  const [value, setValue] = useState("Discworld");
  return <ComboBox label="Series" value={value} onValueChange={setValue} options={["Discworld", "Earthsea"]} />;
}

describe("ComboBox", () => {
  it("keeps the caret where the reader types, not at the end", async () => {
    container = document.body.appendChild(document.createElement("div"));
    await act(async () => createRoot(container).render(<Series />));
    const input = container.querySelector("input")!;
    // As a browser does: the typed letter lands at the caret, which then sits after it.
    // The native setter, so React sees a typed change rather than its own.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "ADiscworld");
      input.setSelectionRange(1, 1);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("ADiscworld");
    expect(input.selectionStart).toBe(1);
  });
});
