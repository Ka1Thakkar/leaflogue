/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ChatSteps } from "./chat-session";

const steps = [
  { tool: "list_works", title: "Searched your books for “the gate of the feral gods”", at: 1 },
  { tool: "search_passages", title: "Searched quotes in The Gate of the Feral Gods", at: 2 },
];

it("folds a finished answer's steps into one line that opens on click", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ChatSteps steps={steps} />));
  const summary = host.querySelector("button")!;
  expect(summary.textContent).toBe("Looked through your library · 2 steps");
  expect(summary.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelectorAll("li")).toHaveLength(0);
  await act(async () => summary.click());
  expect(summary.getAttribute("aria-expanded")).toBe("true");
  expect([...host.querySelectorAll("li")].map((item) => item.textContent)).toEqual(steps.map(({ title }) => title));
  await act(async () => root.render(<ChatSteps steps={steps.slice(0, 1)} />));
  expect(host.querySelector("button")!.textContent).toBe(steps[0]!.title);
  await act(async () => root.unmount());
});

it("lists each step as it arrives while the answer is in progress, the newest marked", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ChatSteps steps={steps} live />));
  expect(host.querySelector("[role=status]")?.getAttribute("aria-label")).toBe("Working");
  expect(host.querySelectorAll("li")).toHaveLength(2);
  expect(host.querySelector("li[data-latest]")?.textContent).toBe(steps[1]!.title);
  await act(async () => root.unmount());
});
