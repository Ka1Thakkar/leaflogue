/** @vitest-environment happy-dom */
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const parsed = vi.hoisted(() => ({ count: 0 }));
vi.mock("react-markdown", () => ({
  default: ({ children }: { children: string }) => { parsed.count++; return <p>{children}</p>; },
  defaultUrlTransform: (url: string) => url,
}));
const { MarkdownText } = await import("./MarkdownText");

it("parses each message once as a conversation grows", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let add!: () => void;
  function Transcript() {
    const [messages, setMessages] = useState(["one", "two", "three"]);
    add = () => setMessages((current) => [...current, `message ${current.length + 1}`]);
    return <>{messages.map((text) => <MarkdownText key={text} text={text} />)}</>;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Transcript />));
  expect(parsed.count).toBe(3);
  await act(async () => add());
  expect(parsed.count).toBe(4);
  await act(async () => root.unmount());
});
