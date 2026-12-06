/** @vitest-environment happy-dom */
import { act, memo, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { CommandRegistryProvider, useCommands, usePageCommands } from "./commands";

it("re-renders only the palette's reader when another component registers commands", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let quietRenders = 0;
  let rename!: (title: string) => void;
  let listed: readonly string[] = [];
  const Quiet = memo(function Quiet() { quietRenders++; useCommands([]); return null; });
  function Loud() {
    const [title, setTitle] = useState("First");
    rename = setTitle;
    useCommands([{ id: "loud", title, run: () => undefined }]);
    return null;
  }
  function Palette() { listed = usePageCommands().map(({ title }) => title); return null; }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<CommandRegistryProvider><Quiet /><Loud /><Palette /></CommandRegistryProvider>));
  expect(listed).toEqual(["First"]);
  const before = quietRenders;
  await act(async () => rename("Second"));
  expect(listed).toEqual(["Second"]);
  expect(quietRenders).toBe(before);
  await act(async () => root.unmount());
});
