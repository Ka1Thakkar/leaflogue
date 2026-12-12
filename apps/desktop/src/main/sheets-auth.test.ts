import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { sheetsCredentials } from "./sheets-auth";

const files = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("node:fs", () => ({
  existsSync: (path: string) => files.has(path),
  readFileSync: (path: string) => files.get(path),
  writeFileSync: (path: string, data: Buffer) => files.set(path, data),
  renameSync: (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
  rmSync: (path: string) => files.delete(path),
}));

const vault = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "keychain",
  encryptString: (s: string) => Buffer.from(s).reverse(),
  decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
};
const client = JSON.stringify({ installed: {
  client_id: "test.apps.googleusercontent.com", client_secret: "client-secret", token_uri: "https://example.invalid",
} });
afterEach(() => { files.clear(); vi.unstubAllGlobals(); });

it("checks state and PKCE, refreshes privately, scopes the grant to one destination and disconnects", async () => {
  const google = sheetsCredentials("test", vault);
  const loopback = globalThis.fetch;
  let challenge = "";
  let redirect = "";
  const exchange = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(init.redirect).toBe("error");
    const form = init.body as URLSearchParams;
    if (form.get("grant_type") === "authorization_code") {
      expect(form.get("code")).toBe("test-code");
      expect(form.get("redirect_uri")).toBe(redirect);
      expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(challenge);
      return Response.json({ refresh_token: "private-refresh" });
    }
    expect(form.get("refresh_token")).toBe("private-refresh");
    return Response.json({ access_token: "private-access", expires_in: 3600 });
  });
  vi.stubGlobal("fetch", exchange);
  await google.connect("one", client, async url => {
    expect(url).not.toContain("client-secret");
    const consent = new URL(url);
    expect(consent.origin).toBe("https://accounts.google.com");
    const query = consent.searchParams;
    challenge = query.get("code_challenge")!;
    redirect = query.get("redirect_uri")!;
    expect(new URL(redirect).hostname).toBe("127.0.0.1");
    expect((await loopback(redirect + "?state=bad&code=wrong")).status).toBe(400);
    expect((await loopback(redirect + "?state=" + query.get("state") + "&code=test-code")).status).toBe(200);
  });
  expect([...files.values()][0]!.toString()).not.toContain("private-refresh");
  const config = { provider: "sheets", source: "config", sheetsUrl: "one" } as const;
  expect(google.attach({ ...config, sheetsUrl: "two" }).accessToken).toBeUndefined();
  const attached = google.attach(config);
  for (let i = 0; i < 2; i++) expect(await attached.accessToken!(new AbortController().signal)).toBe("private-access");
  expect(exchange).toHaveBeenCalledTimes(2);
  google.disconnect("one");
  expect(google.attach(config).accessToken).toBeUndefined();
});

it("refuses to start without encrypted storage", async () => {
  const open = vi.fn();
  const google = sheetsCredentials("test", { ...vault, isEncryptionAvailable: () => false });
  await expect(google.connect("one", client, open)).rejects.toThrow(/credential store/);
  expect(open).not.toHaveBeenCalled();
});
