import { expect, it } from "vitest";
import { ipcErrorMessage } from "./ipc-error";

it("strips Electron's wrapper from channels with colons and keeps plain messages", () => {
  expect(ipcErrorMessage(new Error("Error invoking remote method 'ai:save-connection': Error: Agent executable must be a full path"))).toBe("Agent executable must be a full path");
  expect(ipcErrorMessage(new Error("Offline"))).toBe("Offline");
  expect(ipcErrorMessage(undefined, "Try again.")).toBe("Try again.");
});
