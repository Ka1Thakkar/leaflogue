import { addToLibrary, startImport } from "../palette/actions";
import { href, navigate } from "../router";
import { closeTopmostPopup } from "./close";
import { LAYER, useShortcut } from "./ShortcutProvider";

/** The search field of the page on screen; pages mark theirs with `data-page-search`. */
export function focusPageSearch(root: ParentNode = document): boolean {
  const field = Array.from(root.querySelectorAll<HTMLInputElement>("#content [data-page-search]"))
    .find((input) => !input.disabled && input.getClientRects().length > 0 && !input.closest("[hidden]"));
  if (!field) return false;
  field.focus();
  field.select();
  return true;
}

/**
 * The shortcuts the window itself answers, whatever page is open. Panels,
 * the palette, Capture and the reader register their own beside the part of
 * the window that owns them.
 */
export function useAppShortcuts({ toggleSidebar, syncOn, toggleHelp }: {
  readonly toggleSidebar: () => void;
  readonly syncOn: boolean;
  readonly toggleHelp: () => void;
}): void {
  useShortcut("sidebar.toggle", toggleSidebar);
  useShortcut("go.library", () => navigate(href.library()));
  useShortcut("go.writing", () => navigate(href.highlights()));
  useShortcut("go.threads", () => navigate(href.threads()));
  useShortcut("go.statistics", () => navigate(href.statistics()));
  useShortcut("go.settings", () => navigate(href.settings()));
  useShortcut("history.back", () => window.history.back());
  useShortcut("history.forward", () => window.history.forward());
  useShortcut("search.page", () => focusPageSearch(), LAYER.page);
  useShortcut("add.library", addToLibrary);
  useShortcut("import.file", () => startImport({ kind: "file" }));
  useShortcut("sync.now", syncOn ? () => { void window.leaflogue.sync.run().catch(() => undefined); } : undefined);
  useShortcut("help.shortcuts", toggleHelp);
  // ⌘W closes what is on top: a dialog or popover first, then (registered
  // by the side panel) the panel, and only then the window itself.
  useShortcut("close", () => closeTopmostPopup(), LAYER.overlay);
  useShortcut("close", () => {
    const closeWindow = window.leaflogue.system.closeWindow;
    if (!closeWindow) return false;
    void closeWindow().catch(() => undefined);
  });
}
