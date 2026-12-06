import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readUpdatePolicy, updatePolicyEffects, updatePolicyPath } from "./update-policy";

let directory: string;
let path: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "leaflogue-policy-"));
  path = join(directory, "policy.json");
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const write = (value: unknown) => writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));

describe("managed update policy", () => {
  it("is absent when there is no policy file", () => {
    expect(readUpdatePolicy(path)).toEqual({ managed: false });
  });

  it("reads the updates mode, a beta block and a custom HTTPS feed", () => {
    write({ version: 1, updates: { mode: "manual", blockBeta: true, feedUrl: "https://mirror.example.org/leaflogue/" } });
    expect(readUpdatePolicy(path)).toEqual({ managed: true, mode: "manual", blockBeta: true, feedUrl: "https://mirror.example.org/leaflogue" });
    write({ version: 1, updates: { mode: "auto" } });
    expect(readUpdatePolicy(path)).toEqual({ managed: true, mode: "auto", blockBeta: false });
    write({ version: 1, updates: {} });
    expect(readUpdatePolicy(path)).toEqual({ managed: true, blockBeta: false });
  });

  it("fails closed: anything unreadable or unexpected turns updates off", () => {
    const off = { managed: true, mode: "off", blockBeta: true, invalid: true };
    for (const value of [
      "{ not json",
      "",
      [],
      { updates: { mode: "manual" } },
      { version: 2, updates: {} },
      { version: 1 },
      { version: 1, updates: { mode: "sometimes" } },
      { version: 1, updates: { blockBeta: "yes" } },
      { version: 1, updates: { channel: "beta" } },
      { version: 1, updates: {}, extra: true },
      { version: 1, updates: { feedUrl: "http://mirror.example.org/leaflogue" } },
      { version: 1, updates: { feedUrl: "https://user:secret@mirror.example.org/leaflogue" } },
      { version: 1, updates: { feedUrl: "https://mirror.example.org/leaflogue?token=1" } },
      { version: 1, updates: { feedUrl: "not a url" } },
    ]) {
      write(value);
      expect(readUpdatePolicy(path), JSON.stringify(value)).toEqual(off);
    }
    write("x".repeat(70 * 1024));
    expect(readUpdatePolicy(path)).toEqual(off);
    rmSync(path);
    // A folder where the file should be can't be read either.
    expect(readUpdatePolicy(directory)).toEqual(off);
  });

  it("turns a policy into what the updater and Settings may do", () => {
    const none = updatePolicyEffects({ managed: false });
    expect(none).toMatchObject({ disabled: false, settings: {} });
    expect(none.allowedChannels).toBeUndefined();
    expect(none.feedUrl).toBeUndefined();
    expect(none.automaticCheck(true)).toBe(true);
    expect(none.automaticCheck(false)).toBe(false);

    const manual = updatePolicyEffects({ managed: true, mode: "manual", blockBeta: true, feedUrl: "https://mirror.example.org/l" });
    expect(manual).toMatchObject({ disabled: false, allowedChannels: ["stable"], feedUrl: "https://mirror.example.org/l", settings: { policy: "managed", channelLocked: "policy", automaticCheckLocked: true } });
    expect(manual.automaticCheck(true)).toBe(false);

    const auto = updatePolicyEffects({ managed: true, mode: "auto", blockBeta: false });
    expect(auto.allowedChannels).toBeUndefined();
    expect(auto.settings).toEqual({ policy: "managed", automaticCheckLocked: true });
    expect(auto.automaticCheck(false)).toBe(true);

    const open = updatePolicyEffects({ managed: true, blockBeta: false });
    expect(open.settings).toEqual({ policy: "managed" });
    expect(open.automaticCheck(true)).toBe(true);

    const broken = updatePolicyEffects({ managed: true, mode: "off", blockBeta: true, invalid: true });
    expect(broken).toMatchObject({ disabled: true, settings: { policy: "invalid", channelLocked: "policy", automaticCheckLocked: true } });
    expect(broken.automaticCheck(true)).toBe(false);
  });

  it("lives where only an administrator can write on each system", () => {
    expect(updatePolicyPath("linux", {})).toBe("/etc/leaflogue/policy.json");
    expect(updatePolicyPath("darwin", {})).toBe("/Library/Application Support/Leaflogue/policy.json");
    expect(updatePolicyPath("win32", { ProgramData: "D:\\ProgramData" })).toBe("D:\\ProgramData\\Leaflogue\\policy.json");
    expect(updatePolicyPath("win32", {})).toBe("C:\\ProgramData\\Leaflogue\\policy.json");
  });
});
