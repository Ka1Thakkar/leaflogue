/** @vitest-environment happy-dom */
import { act, memo } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ContextWorkspaceProvider, useContextActions, useContextWorkspace } from "./ContextPanel";

it("keeps the panel's actions stable, so cards that only open it don't re-render as it opens and closes", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let cardRenders = 0;
  const seen = new Set<unknown>();
  let open: boolean | undefined;
  let toggle!: () => void;
  const Card = memo(function Card() { cardRenders++; seen.add(useContextActions()); return null; });
  function Panel() { const workspace = useContextWorkspace()!; open = workspace.open; toggle = workspace.toggle; return null; }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ContextWorkspaceProvider><Card /><Panel /></ContextWorkspaceProvider>));
  await act(async () => toggle());
  expect(open).toBe(true);
  await act(async () => toggle());
  expect(open).toBe(false);
  expect(cardRenders).toBe(1);
  expect(seen.size).toBe(1);
  await act(async () => root.unmount());
});
