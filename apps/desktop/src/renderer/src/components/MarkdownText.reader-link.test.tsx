/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ContextWorkspaceProvider, useContextWorkspace } from "./ContextPanel";
import { MarkdownText } from "./MarkdownText";

const bookId = "12345678-1234-4234-8234-000000000001";
const highlightId = "12345678-1234-4234-8234-000000000002";
afterEach(() => vi.unstubAllGlobals());

it("opens the side reader at the quote from the Assistant's link", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const open = vi.fn(async () => undefined);
  vi.stubGlobal("leaflogue", {
    reader: { open },
    works: { getMany: vi.fn(async () => [{ id: bookId, title: "Good Material" }]) },
    library: { getBookContents: vi.fn(async () => undefined) },
  });
  let workspace: ReturnType<typeof useContextWorkspace>;
  function Probe() { workspace = useContextWorkspace(); return null; }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ContextWorkspaceProvider>
    <MarkdownText text={`"The further away I get." — [Susanna Clarke, Good Material](leaflogue://read/${bookId}?highlight=${highlightId})`} />
    <MarkdownText text="[Elsewhere](javascript:alert(1))" />
    <Probe />
  </ContextWorkspaceProvider>));
  const link = host.querySelector<HTMLAnchorElement>("a[data-reader-link]")!;
  expect(link.textContent).toBe("Susanna Clarke, Good Material");
  await act(async () => { link.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(open).toHaveBeenCalledWith(bookId);
  expect(workspace!).toMatchObject({ open: true, tab: "reader", book: { id: bookId, title: "Good Material" }, readerTarget: { highlightId } });
  // Any other scheme still goes through the usual filter.
  expect(host.querySelectorAll("a")).toHaveLength(1);
  await act(async () => root.unmount());
});

it("opens the side reader from a quote card's Open", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const open = vi.fn(async () => undefined);
  vi.stubGlobal("leaflogue", {
    reader: { open },
    works: { getMany: vi.fn(async () => [{ id: bookId, title: "Good Material" }]) },
    library: { getBookContents: vi.fn(async () => undefined) },
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ContextWorkspaceProvider>
    <MarkdownText text={`> "The further away I get."\n>\n> — [Good Material · Dolly Alderton](leaflogue://read/${bookId}?highlight=${highlightId})`} />
  </ContextWorkspaceProvider>));
  const link = host.querySelector<HTMLAnchorElement>("blockquote a[data-reader-link]")!;
  expect(link.textContent).toBe("Open Good Material · Dolly Alderton in the reader");
  expect(host.querySelector(".ui-quote-source strong")?.textContent).toBe("Good Material");
  await act(async () => { link.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(open).toHaveBeenCalledWith(bookId);
  await act(async () => root.unmount());
});
