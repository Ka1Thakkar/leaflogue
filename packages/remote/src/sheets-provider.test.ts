import { afterEach, expect, it, vi } from "vitest";
import { parseRemoteConnectionInput, remoteConfigFromFile, remoteConfigReady, remoteSyncSection, summarizeRemoteConfig } from "./remote-providers";
import { sheetsProvider, type SheetsConfig } from "./sheets-provider";

const sheetsUrl = `https://docs.google.com/spreadsheets/d/${"a".repeat(44)}#${"d".repeat(64)}`;
const config: SheetsConfig = { provider: "sheets", sheetsUrl, source: "config", accessToken: async () => "private" };
afterEach(() => vi.unstubAllGlobals());

it("keeps credentials out of config, summaries and provider switches", () => {
  const input = parseRemoteConnectionInput({ provider: "sheets", sheetsUrl, accessToken: "untrusted" }, () => undefined);
  const saved = remoteSyncSection(input, { provider: "convex", syncKey: "private" });
  expect(saved).toEqual({ provider: "sheets", sheetsUrl });
  expect(remoteConfigReady(remoteConfigFromFile({ ...saved, accessToken: "private" }, {}))).toBe(false);
  expect(remoteConfigReady(config)).toBe(true);
  expect(summarizeRemoteConfig(config)).toEqual({
    provider: "sheets", configured: true, source: "config", host: "docs.google.com", database: "a".repeat(44), transport: "tls",
  });
  for (const value of [sheetsUrl.replace("docs.google.com", "example.org"), sheetsUrl + "?token=x", sheetsUrl.split("#")[0]]) {
    expect(() => parseRemoteConnectionInput({ provider: "sheets", sheetsUrl: value }, () => undefined)).toThrow();
  }
});

it("redacts script exceptions and reports revoked authorization", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: { message: "private" } }));
  expect((await sheetsProvider.check(config, {})).problem).toMatch(/deployment/);
  vi.stubGlobal("fetch", async () => new Response("private", { status: 401 }));
  expect((await sheetsProvider.check(config, {})).problem).toMatch(/Reconnect Google/);
});

it("never acknowledges a malformed receipt or reuses a cancelled transport", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ response: { result: {
    initialized: true, root: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  } } })).mockResolvedValueOnce(Response.json({ response: { result: { accepted: ["unexpected"] } } }));
  vi.stubGlobal("fetch", fetch);
  const { transport } = await sheetsProvider.connect(config, {
    deviceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", signal: new AbortController().signal, runOptions: {}, onPrepare: vi.fn(),
  });
  expect(await transport.submit([])).toMatchObject({ operationIds: [], failure: expect.any(Error) });
  await transport.cancel!();
  await expect(transport.pull(await transport.bootstrapCursor(), 1)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
});
