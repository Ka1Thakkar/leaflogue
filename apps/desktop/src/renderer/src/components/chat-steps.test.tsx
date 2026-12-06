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

it("shows the model's thoughts between its look-ups, folded under how long it thought", async () => {
  const thinking = [
    { kind: "thought" as const, text: "**Finding the book**\n\nThe reader means the one open.", at: 0 },
    ...steps,
    { kind: "thought" as const, text: "Two quotes fit.", at: 3 },
  ];
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ChatSteps steps={thinking} tookMs={12_400} />));
  const summary = host.querySelector("button")!;
  expect(summary.textContent).toBe("Thought for 12s · 2 lookups");
  await act(async () => summary.click());
  const rows = [...host.querySelectorAll("li")];
  expect(rows.map((row) => row.textContent?.replace(/\s+/gu, " ").trim())).toEqual(["Finding the book The reader means the one open.", steps[0]!.title, steps[1]!.title, "Two quotes fit."]);
  // A thought keeps its own formatting; a look-up stays one line.
  expect(rows[0]!.querySelector("strong")?.textContent).toBe("Finding the book");
  // Thoughts alone still open, even when there is only one.
  await act(async () => root.render(<ChatSteps steps={thinking.slice(-1)} />));
  expect(host.querySelector("button")!.textContent).toBe("Thought it through");
  expect(host.querySelector("button")!.getAttribute("aria-expanded")).not.toBeNull();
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
