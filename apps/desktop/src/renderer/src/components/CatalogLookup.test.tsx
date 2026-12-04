/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogLookup } from "./CatalogLookup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
const search = vi.fn<(query: string) => Promise<{ items: readonly string[] }>>();

function type(value: string) {
  const input = container.querySelector<HTMLInputElement>("input[name='query']")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  search.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(
    <CatalogLookup<string>
      search={search}
      label="Search online" placeholder="Title" privacy="Only what you type is sent." formLabel="Look up a film"
      resultsLabel="Lookup results" searchLabel="Search" failure="Search is unavailable." empty="Nothing found." choose="Choose one."
      keyOf={(item) => item} onChoose={() => undefined} item={(item) => ({ body: <strong>{item}</strong> })}
    />,
  ));
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

describe("online lookup, for every medium", () => {
  it("searches as you type, after a pause", async () => {
    search.mockResolvedValue({ items: ["Perfect Days"] });
    type("Perf");
    expect(search).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(search).toHaveBeenCalledExactlyOnceWith("Perf");
    expect(container.querySelector("[aria-label='Lookup results']")?.textContent).toBe("Perfect Days");
  });

  it("drops a reply that arrives after the query changed", async () => {
    let answer: (value: { items: readonly string[] }) => void = () => undefined;
    search.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    type("Perf");
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    type("Paterson");
    await act(async () => { answer({ items: ["Perfect Days"] }); await vi.advanceTimersByTimeAsync(0); });
    expect(container.querySelector("[aria-label='Lookup results']")).toBeNull();
  });

  it("waits for at least two letters", async () => {
    type("P");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(search).not.toHaveBeenCalled();
  });
});
