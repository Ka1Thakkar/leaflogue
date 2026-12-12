import type { MenuItemConstructorOptions } from "electron";

/**
 * Linux and Windows show no native menu. macOS always owns a menu bar, and
 * removing it also removes Quit, Hide, and the Copy/Paste shortcuts that the
 * Edit roles provide, so it keeps the standard roles and nothing that could
 * reload the page or open developer tools.
 */
export function applicationMenuTemplate(platform: NodeJS.Platform, actions?: { newWindow(): void; reopen(): void }): MenuItemConstructorOptions[] | undefined {
  if (platform !== "darwin" && !actions) return undefined;
  return [
    ...(platform === "darwin" ? [{ role: "appMenu" as const }] : []),
    { label: "File", submenu: [
      { label: "New Window", accelerator: "CmdOrCtrl+N", click: () => actions?.newWindow() },
      { label: "Reopen Closed Window", accelerator: "CmdOrCtrl+Shift+T", click: () => actions?.reopen() },
      { type: "separator" }, { role: "close" },
    ] },
    { role: "editMenu" }, { role: "windowMenu" },
  ];
}
