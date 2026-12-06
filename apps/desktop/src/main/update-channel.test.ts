import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BETA_RELEASES_API } from "./update-feed";
import { expectedUpdateName, updateKeyId, updateManifestAssetNames, type TrustedUpdateKey, type UpdateChannel } from "./update-manifest";
import { DesktopUpdater, type DesktopUpdaterOptions, type UpdateTransport } from "./update-service";
import { switchUpdateChannel } from "./update-channel";

const stableKeys = generateKeyPairSync("ed25519");
const betaKeys = generateKeyPairSync("ed25519");
const pem = (keys: typeof stableKeys) => keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const trustedKeys: TrustedUpdateKey[] = [{ channel: "stable", publicKeyPem: pem(stableKeys) }, { channel: "beta", publicKeyPem: pem(betaKeys) }];
const payload = Buffer.from("the other channel's AppImage");

function signed(channel: UpdateChannel, version: string) {
  const keys = channel === "stable" ? stableKeys : betaKeys;
  const manifestBytes = Buffer.from(JSON.stringify({
    format: 2, product: "leaflogue", platform: "linux", channel, version, architecture: "x64", releasedAt: "2026-12-01T00:00:00Z",
    artifact: { name: expectedUpdateName(version, "x64", "linux"), size: payload.length, sha512: createHash("sha512").update(payload).digest("base64") },
  }));
  const signatureBytes = Buffer.from(JSON.stringify({ format: 1, keyId: updateKeyId(keys.publicKey), signature: sign(null, manifestBytes, keys.privateKey).toString("base64") }));
  return { manifestBytes, signatureBytes };
}

/** A GitHub with one stable and one beta release, each with its own signed linux x64 feed. */
function github(stableVersion: string, betaVersion: string) {
  const releases = { stable: signed("stable", stableVersion), beta: signed("beta", betaVersion) };
  const names = updateManifestAssetNames("beta", "x64", "linux");
  const requested: string[] = [];
  const getBytes = vi.fn(async (url: string) => {
    requested.push(url);
    if (url === BETA_RELEASES_API) return Buffer.from(JSON.stringify([{ draft: false, prerelease: true, tag_name: `v${betaVersion}`, assets: [{ name: names.manifest }, { name: names.signature }] }]));
    const files = url.includes("leaflogue-update-beta") ? releases.beta : releases.stable;
    return url.endsWith(".sig") ? files.signatureBytes : files.manifestBytes;
  });
  const download = vi.fn(async (url: string, _max: number, write: (chunk: Uint8Array) => Promise<void>) => { requested.push(url); await write(payload); });
  const transport: UpdateTransport = { getBytes, download };
  return { transport, requested };
}

let directory: string;
let appImagePath: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "leaflogue-channel-"));
  appImagePath = join(directory, "Leaflogue.AppImage");
  writeFileSync(appImagePath, "the running AppImage");
  chmodSync(appImagePath, 0o755);
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function updater(currentVersion: string, channel: UpdateChannel, transport: UpdateTransport, overrides: Partial<DesktopUpdaterOptions> = {}) {
  return new DesktopUpdater({ currentVersion, architecture: "x64", channel, appImagePath, packaged: true, flatpak: false, trustedKeys, transport, relaunch: vi.fn(), ...overrides });
}

describe("switching update channels", () => {
  it("keeps the old channel when the choice can't be saved", async () => {
    const { transport, requested } = github("1.0.0", "1.1.0-beta.1");
    const instance = updater("1.0.0", "stable", transport);
    await expect(switchUpdateChannel(instance, "beta", () => { throw new Error("EACCES"); })).rejects.toThrow("EACCES");
    expect(instance.channel()).toBe("stable");
    expect(requested).toEqual([]);
  });

  it("saves the choice and checks the new channel's release straight away", async () => {
    const { transport, requested } = github("1.0.0", "1.1.0-beta.1");
    const instance = updater("1.0.0", "stable", transport);
    const save = vi.fn();
    const status = await switchUpdateChannel(instance, "beta", save);
    expect(save).toHaveBeenCalledWith("beta");
    expect(status).toMatchObject({ state: "available", version: "1.1.0-beta.1" });
    expect(requested).toContain(BETA_RELEASES_API);
    expect(instance.channel()).toBe("beta");
  });

  it("offers the older stable release only on a deliberate switch, and installs it", async () => {
    const { transport, requested } = github("1.0.0", "1.1.0-beta.1");
    const relaunch = vi.fn();
    const instance = updater("1.1.0-beta.1", "beta", transport, { relaunch });
    const status = await switchUpdateChannel(instance, "stable", vi.fn());
    expect(status).toMatchObject({ state: "available", version: "1.0.0", downgrade: true });
    await instance.install();
    expect(readFileSync(appImagePath)).toEqual(payload);
    expect(requested.at(-1)).toBe("https://github.com/Ka1Thakkar/leaflogue/releases/download/v1.0.0/Leaflogue-1.0.0-x86_64.AppImage");
    expect(relaunch).toHaveBeenCalledOnce();
  });

  it("never downgrades on a routine check: a build ahead of its saved channel is simply up to date", async () => {
    const { transport } = github("1.0.0", "1.1.0-beta.1");
    const instance = updater("1.1.0-beta.1", "stable", transport, { buildChannel: "beta" });
    await expect(instance.check()).resolves.toEqual({ state: "up-to-date", currentVersion: "1.1.0-beta.1" });
    await expect(instance.install()).rejects.toMatchObject({ code: "state" });
  });

  it("still refuses an older release on the build's own channel as a rollback", async () => {
    const { transport } = github("0.9.0", "1.1.0-beta.1");
    await expect(updater("1.0.0", "stable", transport).check()).resolves.toMatchObject({ state: "failed", problem: "verification" });
  });

  it("refuses to switch while a check is running, and forgets the other channel's verified update", async () => {
    const { transport } = github("1.0.0", "1.1.0-beta.1");
    const gate = Promise.withResolvers<void>();
    const slow: UpdateTransport = { ...transport, getBytes: async (url, max, signal) => { await gate.promise; return transport.getBytes(url, max, signal); } };
    const instance = updater("1.0.0", "stable", slow);
    const checking = instance.check();
    expect(instance.busy()).toBe(true);
    const save = vi.fn();
    await expect(switchUpdateChannel(instance, "beta", save)).rejects.toMatchObject({ code: "state" });
    expect(save).not.toHaveBeenCalled();
    gate.resolve();
    await checking;
    expect(instance.busy()).toBe(false);
  });

  it("refuses to switch while an update downloads", async () => {
    const { transport } = github("1.1.0", "1.2.0-beta.1");
    const gate = Promise.withResolvers<void>();
    const slow: UpdateTransport = { ...transport, download: async (url, max, write, signal) => { await gate.promise; return transport.download(url, max, write, signal); } };
    const instance = updater("1.0.0", "stable", slow);
    await instance.check();
    const installing = instance.install();
    await expect(switchUpdateChannel(instance, "beta", vi.fn())).rejects.toMatchObject({ code: "state" });
    gate.resolve();
    await installing;
  });

  it("forgets a verified update when the channel changes", async () => {
    const { transport } = github("1.1.0", "1.2.0-beta.1");
    const instance = updater("1.0.0", "stable", transport);
    await instance.check();
    instance.setChannel("beta");
    await expect(instance.install()).rejects.toMatchObject({ code: "state" });
  });

  it("turns updates off under an 'off' policy without touching the network", async () => {
    const { transport, requested } = github("1.1.0", "1.2.0-beta.1");
    const instance = updater("1.0.0", "stable", transport, { disabledByPolicy: true });
    await expect(instance.check()).resolves.toEqual({ state: "unavailable", reason: "policy", currentVersion: "1.0.0" });
    await expect(switchUpdateChannel(instance, "beta", vi.fn())).rejects.toMatchObject({ code: "state" });
    expect(requested).toEqual([]);
  });

  it("keeps a beta-blocked install on stable, even when it was saved as beta", async () => {
    const { transport } = github("1.1.0", "1.2.0-beta.1");
    const instance = updater("1.0.0", "beta", transport, { allowedChannels: ["stable"] });
    expect(instance.channel()).toBe("stable");
    const save = vi.fn();
    await expect(switchUpdateChannel(instance, "beta", save)).rejects.toMatchObject({ code: "state" });
    expect(save).not.toHaveBeenCalled();
    await expect(instance.check()).resolves.toMatchObject({ state: "available", version: "1.1.0" });
  });

  it("reads a policy's mirror, which must still be signed by a compiled-in key", async () => {
    const { transport, requested } = github("1.1.0", "1.2.0-beta.1");
    const mirror = "https://mirror.example.org/leaflogue";
    const instance = updater("1.0.0", "stable", transport, { feedUrl: mirror });
    await expect(instance.check()).resolves.toMatchObject({ state: "available", version: "1.1.0" });
    await instance.install();
    expect(requested).toEqual([
      `${mirror}/leaflogue-update-stable-x64.json`,
      `${mirror}/leaflogue-update-stable-x64.json.sig`,
      `${mirror}/Leaflogue-1.1.0-x86_64.AppImage`,
    ]);
    const stranger = generateKeyPairSync("ed25519");
    const untrusted = updater("1.0.0", "stable", transport, { feedUrl: mirror, trustedKeys: [{ channel: "stable", publicKeyPem: pem(stranger) }] });
    await expect(untrusted.check()).resolves.toMatchObject({ state: "failed", problem: "verification" });
  });

  it("checks a mirror's beta folder without asking GitHub for its release list", async () => {
    const { transport, requested } = github("1.1.0", "1.2.0-beta.1");
    const instance = updater("1.0.0", "beta", transport, { feedUrl: "https://mirror.example.org/leaflogue" });
    await expect(instance.check()).resolves.toMatchObject({ state: "available", version: "1.2.0-beta.1" });
    expect(requested).not.toContain(BETA_RELEASES_API);
  });

  it("keeps the updater off in Flathub builds, whatever the channel", async () => {
    const { transport, requested } = github("1.0.0", "1.1.0-beta.1");
    const instance = updater("1.0.0", "stable", transport, { flatpak: true });
    await expect(switchUpdateChannel(instance, "beta", vi.fn())).rejects.toMatchObject({ code: "state" });
    expect(requested).toEqual([]);
  });
});
