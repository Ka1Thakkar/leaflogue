import { describe, expect, it } from "vitest";
import { openBesideMcp } from "./open-beside-mcp";

describe("opening the app beside its MCP server", () => {
  const executable = "/Users/reader/My Apps/Leaflogue.app/Contents/MacOS/Leaflogue";

  it("starts a separate copy of the same app, on the same library and never as another server", () => {
    expect(openBesideMcp(executable, ["--mcp", "--user-data-dir=/Users/reader/My Library", "--assistant-session=session-a1"])).toEqual({
      command: "/usr/bin/open",
      args: ["-n", "/Users/reader/My Apps/Leaflogue.app", "--args", "--user-data-dir=/Users/reader/My Library"],
    });
    expect(openBesideMcp(executable, ["--mcp"])?.args).toEqual(["-n", "/Users/reader/My Apps/Leaflogue.app"]);
  });

  it("does nothing outside an app bundle", () => {
    expect(openBesideMcp("/usr/local/bin/electron", ["--mcp"])).toBeUndefined();
  });
});
