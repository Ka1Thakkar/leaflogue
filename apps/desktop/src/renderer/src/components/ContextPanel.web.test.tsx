/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ChatFrame } from "./ChatFrame";
import { panelTabs } from "./ContextPanel";

afterEach(() => vi.unstubAllGlobals());

it("offers the Reader only where the host can open books", () => {
  vi.stubGlobal("leaflogue", { system: {}, reader: {} });
  expect(panelTabs(undefined, true).map(({ id }) => id)).toEqual(["reader", "assistant"]);
  vi.stubGlobal("leaflogue", { system: {} });
  expect(panelTabs(undefined, true).map(({ id }) => id)).toEqual(["assistant"]);
  expect(panelTabs(undefined, false).map(({ id }) => id)).toEqual(["assistant"]);
});

it("draws no composer box when a chat has no controls", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ChatFrame revision="a" controls={null}><p>Intro</p></ChatFrame>));
  expect(host.querySelector("[data-chat-controls]")).toBeNull();
  await act(async () => root.render(<ChatFrame revision="a" controls={<textarea />}><p>Intro</p></ChatFrame>));
  expect(host.querySelector("[data-chat-controls] textarea")).not.toBeNull();
  await act(async () => root.unmount());
});
