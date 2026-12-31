import { app } from "electron";
import { prepareDesktopDirectories, resolveDesktopPaths } from "./desktop-paths";

/**
 * What the app and an agent's connection both set up before Electron is ready:
 * Chromium's own networking off, and where this reader's files are.
 */

// The renderer loads local resources only. Optional network integrations use
// privileged Node transports; Chromium must not discover proxies or phone home.
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");

export const desktopPaths = resolveDesktopPaths({
  platform: process.platform,
  homeDirectory: app.getPath("home"),
  legacyUserDataDirectory: app.getPath("userData"),
});
if (process.platform === "linux") {
  prepareDesktopDirectories(desktopPaths);
  app.setPath("userData", desktopPaths.dataDirectory);
  app.setPath("sessionData", desktopPaths.cacheDirectory);
  app.setPath("crashDumps", desktopPaths.crashDumpsDirectory);
  app.setAppLogsPath(desktopPaths.logsDirectory);
}
if (process.env.LEAFLOGUE_E2E_BACKGROUND === "1" && process.platform === "darwin") app.setActivationPolicy("prohibited");

// Electron creates the Hunspell service as part of Session construction, before
// app readiness. Clear the default language in the synchronous creation event
// so its queued loader cannot reach Chromium's dictionary CDN.
app.on("session-created", (createdSession) => {
  createdSession.setSpellCheckerLanguages([]);
  createdSession.setSpellCheckerEnabled(false);
});
