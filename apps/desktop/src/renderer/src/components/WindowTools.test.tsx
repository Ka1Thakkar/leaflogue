/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { DraftScope } from "../drafts";
import { useRememberDestination } from "./WindowTools";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("keeps a reading place as one when the window records the same address again", async () => {
  let remember: ReturnType<typeof useRememberDestination> | undefined;
  function Probe() { remember = useRememberDestination(); return null; }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<DraftScope.Provider value="library-a"><Probe /></DraftScope.Provider>));
  const route = `#/library/5a540f21-7f61-44d7-89a5-f1b4643ce26c?reader=1&edition=${"a".repeat(64)}&chapter=2&paragraph=4&offset=0`;
  remember!(route, "Quiet Book", true);
  // The app records every page it shows, without knowing it is a reading place.
  remember!(route, "Quiet Book");
  const stored = JSON.parse(localStorage.getItem("leaflogue.recents.v1:library-a")!) as { route: string; read: boolean }[];
  expect(stored).toEqual([{ route, title: "Quiet Book", read: true }]);
  await act(async () => root.unmount());
});
