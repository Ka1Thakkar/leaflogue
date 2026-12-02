import { createContext, useContext } from "react";
import type { SystemHost, WorkMedium } from "@leaflogue/contracts";

export const DESKTOP_HOST: SystemHost = { kind: "desktop" };

/** Where this interface runs. The desktop app is the default; the web app says otherwise. */
export const HostContext = createContext<SystemHost>(DESKTOP_HOST);

/** The host the capabilities name, else the one the bridge names, else the desktop app. */
export function hostOf(host: SystemHost | undefined): SystemHost {
  return host ?? window.leaflogue?.host ?? DESKTOP_HOST;
}

export function useHost(): SystemHost {
  return useContext(HostContext);
}

/**
 * Native dialogs, files and folders on this computer, plugged-in e-readers,
 * sync, backups, the themes folder, and updates exist only in the desktop app.
 */
export function useDesktop(): boolean {
  return useHost().kind === "desktop";
}

/**
 * Whether films, shows, music and games can be added, edited, linked and
 * captured into here, and quotes pinned. The desktop app can; the web app
 * reads them (and keeps changing books) until its backend can keep those
 * changes, so its work pages are read-only.
 */
export function canEditEveryMedium(host: SystemHost): boolean {
  return host.kind === "desktop";
}

export function useEditsEveryMedium(): boolean {
  return canEditEveryMedium(useHost());
}

/** Whether this work can be changed here: books always, other media where `canEditEveryMedium`. */
export function useWorkEditable(work: { readonly medium: WorkMedium }): boolean {
  return useEditsEveryMedium() || work.medium === "book";
}

/**
 * Whether readers can build, import, and share their own widgets. The desktop
 * app can; the web app leaves them out unless whoever deploys it says so.
 */
export function hasCustomWidgets(host: SystemHost): boolean {
  return host.kind === "desktop" || host.customWidgets === true;
}

export function useCustomWidgets(): boolean {
  return hasCustomWidgets(useHost());
}
