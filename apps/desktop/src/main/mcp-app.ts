import { spawn } from "node:child_process";
import { app } from "electron";
import { desktopPaths } from "./app-environment";
import { mcpAccessFile } from "./mcp-access";
import { serveLocalMcp } from "./mcp-server";
import { openBesideMcp } from "./open-beside-mcp";

/** An agent's connection (`--mcp`): it answers over stdin and stdout, and never opens a window. */

// With nothing to draw and no page to load, graphics and networking need no processes of their own.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("in-process-gpu");
app.commandLine.appendSwitch("enable-features", "NetworkServiceInProcess2");

/** The session folder the app made for one Assistant answer, when a subscription CLI started this server. */
const assistantSession = process.argv.find((arg) => arg.startsWith("--assistant-session="))?.slice("--assistant-session=".length);

void app.whenReady().then(async () => {
  app.dock?.hide();
  if (process.platform === "darwin" && app.isPackaged) {
    const opening = openBesideMcp(process.execPath, process.argv.slice(1));
    if (opening) app.on("activate", () => {
      // macOS gave this server a Dock icon when it woke it.
      app.dock?.hide();
      spawn(opening.command, opening.args, { stdio: "ignore" }).on("error", () => console.error("Leaflogue could not be opened.")).unref();
    });
  }
  try {
    await serveLocalMcp(desktopPaths.libraryFile, mcpAccessFile(desktopPaths.configDirectory), app.getVersion(), () => app.quit(), assistantSession);
  } catch {
    console.error("Leaflogue MCP could not start. Enable MCP in Settings and open the library in the matching desktop app first.");
    app.exit(1);
  }
});
