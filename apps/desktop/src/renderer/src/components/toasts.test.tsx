/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearToasts, showToast, Toasts } from "./toasts";

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Toasts />));
});
afterEach(async () => {
  await act(async () => clearToasts());
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const toasts = () => [...host.querySelectorAll("[data-toast]")];
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name)!;
const later = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

it("shows a quick confirmation that goes by itself", async () => {
  await act(async () => { showToast({ message: "Link copied", tone: "done" }); });
  expect(toasts()).toHaveLength(1);
  expect(toasts()[0]!.textContent).toContain("Link copied");
  expect(toasts()[0]!.getAttribute("data-tone")).toBe("done");
  await later(3_000);
  expect(toasts()).toHaveLength(0);
});

it("runs its action once and then goes", async () => {
  const open = vi.fn();
  await act(async () => { showToast({ message: "Added to Breakup", action: { label: "Open", run: open } }); });
  await act(async () => button("Open").click());
  expect(open).toHaveBeenCalledOnce();
  expect(toasts()).toHaveLength(0);
});

it("keeps an error until it is dismissed, and shows the same one once", async () => {
  await act(async () => {
    showToast({ message: "Couldn't save the quote.", tone: "error" });
    showToast({ message: "Couldn't save the quote.", tone: "error" });
  });
  expect(toasts()).toHaveLength(1);
  await later(60_000);
  expect(toasts()).toHaveLength(1);
  await act(async () => button("Dismiss").click());
  expect(toasts()).toHaveLength(0);
});

it("turns progress into its result in place", async () => {
  let handle!: ReturnType<typeof showToast>;
  await act(async () => { handle = showToast({ message: "Importing from Kobo", detail: "0 of 1,903 quotes", progress: 0 }); });
  const bar = () => host.querySelector("[role=progressbar]");
  expect(bar()?.getAttribute("aria-valuenow")).toBe("0");
  await act(async () => handle.update({ detail: "1,204 of 1,903 quotes", progress: 0.63 }));
  expect(bar()?.getAttribute("aria-valuenow")).toBe("63");
  await later(60_000);
  expect(toasts()).toHaveLength(1);
  await act(async () => handle.update({ message: "Imported 42 quotes", tone: "done", progress: undefined, detail: undefined, action: { label: "View", run: () => undefined } }));
  expect(bar()).toBeNull();
  expect(toasts()[0]!.textContent).toContain("Imported 42 quotes");
  await later(10_000);
  expect(toasts()).toHaveLength(0);
});

it("shows the three newest, and a toast pushed out still keeps its promise", async () => {
  const gone = vi.fn();
  await act(async () => {
    showToast({ message: "First", action: { label: "Undo", run: () => undefined }, onExpire: gone });
    for (const message of ["Second", "Third", "Fourth"]) showToast({ message, action: { label: "Undo", run: () => undefined } });
  });
  expect(toasts().map((toast) => toast.textContent)).toEqual([expect.stringContaining("Second"), expect.stringContaining("Third"), expect.stringContaining("Fourth")]);
  await later(10_000);
  expect(gone).toHaveBeenCalledOnce();
});

it("draws the time left as a line when asked", async () => {
  await act(async () => { showToast({ message: "Quote deleted", action: { label: "Undo", run: () => undefined }, showsTime: true }); });
  const line = host.querySelector<HTMLElement>("[data-time-left]");
  expect(line).not.toBeNull();
  expect(line!.style.animationDuration).toBe("6000ms");
});
