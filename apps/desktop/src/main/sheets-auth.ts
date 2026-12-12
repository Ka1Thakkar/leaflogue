import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SheetsConfig } from "@leaflogue/remote";

interface Client { client_id: string; client_secret: string }
interface Grant extends Client { refresh_token: string; sheetsUrl: string }
interface Vault {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

const scope = "https://www.googleapis.com/auth/spreadsheets";
const random = () => randomBytes(32).toString("base64url");
const sha = (value: string) => createHash("sha256").update(value).digest("base64url");

async function tokens(client: Client, params: Record<string, string>, signal: AbortSignal) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", signal,
    body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, ...params }),
  });
  if (!response.ok) throw new Error("Google authorization failed.");
  return await response.json() as { refresh_token?: string; access_token?: string; expires_in?: number };
}

/** A single-use loopback callback. Never accept a redirect or token URL from the selected file. */
async function authorize(client: Client, open: (url: string) => Promise<void>) {
  const verifier = random();
  const state = random();
  const callback = Promise.withResolvers<string>();
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" || url?.pathname !== "/callback" || url.searchParams.get("state") !== state) {
      res.writeHead(400).end("Invalid request.");
      return;
    }
    res.end("Return to Leaflogue to check the connection.");
    callback.resolve(url.searchParams.get("code") ?? "");
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Cannot start Google sign-in.");
    const redirect_uri = `http://127.0.0.1:${address.port}/callback`;
    const query = new URLSearchParams({
      client_id: client.client_id, redirect_uri, state, scope, response_type: "code",
      access_type: "offline", prompt: "consent", code_challenge: sha(verifier), code_challenge_method: "S256",
    });
    await open(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
    const timer = setTimeout(() => callback.resolve(""), 180_000);
    const code = await callback.promise.finally(() => clearTimeout(timer));
    if (!code) throw new Error("Google sign-in was cancelled.");
    const result = await tokens(client, { code, redirect_uri, grant_type: "authorization_code", code_verifier: verifier }, AbortSignal.timeout(20_000));
    if (!result.refresh_token) throw new Error("No offline access granted.");
    return result.refresh_token;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

/** Authorize a local desktop client without persisting its grant. */
export async function authorizeSheets(json: string, open: (url: string) => Promise<void>) {
  const installed = (JSON.parse(json) as { installed?: Client } | null)?.installed;
  if (!installed || typeof installed.client_id !== "string" || !installed.client_id.endsWith(".apps.googleusercontent.com") ||
      typeof installed.client_secret !== "string" || !installed.client_secret) throw new Error("Choose a Google desktop OAuth client.");
  const client = { client_id: installed.client_id, client_secret: installed.client_secret };
  const refresh_token = await authorize(client, open);
  return { ...client, refresh_token };
}

/** Tokens remain in this closure. Both desktop and terminal tests use it. */
export function sheetsAccessToken(readGrant: () => Client & { refresh_token: string }): NonNullable<SheetsConfig["accessToken"]> {
  let cached: { token: string; until: number } | undefined;
  return async signal => {
    if (cached && cached.until > Date.now()) return cached.token;
    const grant = readGrant();
    const result = await tokens(grant, { grant_type: "refresh_token", refresh_token: grant.refresh_token }, signal);
    if (!result.access_token) throw new Error("Reconnect Google.");
    cached = { token: result.access_token, until: Date.now() + ((result.expires_in ?? 0) - 60) * 1000 };
    return cached.token;
  };
}

export function sheetsCredentials(directory: string, vault: Vault) {
  const path = (url: string) => join(directory, `sheets-${sha(url)}.bin`);
  function requireSecureStorage() {
    if (!vault.isEncryptionAvailable() || (process.platform === "linux" && vault.getSelectedStorageBackend() === "basic_text")) {
      throw new Error("Unlock the system credential store first.");
    }
  }
  return {
    async connect(sheetsUrl: string, json: string, open: (url: string) => Promise<void>) {
      requireSecureStorage();
      const grant = await authorizeSheets(json, open);
      const file = path(sheetsUrl);
      const temp = file + "." + random();
      try {
        writeFileSync(temp, vault.encryptString(JSON.stringify({ ...grant, sheetsUrl })), { mode: 0o600, flag: "wx" });
        renameSync(temp, file);
      } finally { rmSync(temp, { force: true }); }
    },
    disconnect(sheetsUrl: string) { rmSync(path(sheetsUrl), { force: true }); },
    attach(config: SheetsConfig): SheetsConfig {
      const file = path(config.sheetsUrl);
      if (!existsSync(file)) return config;
      return { ...config, accessToken: sheetsAccessToken(() => {
        requireSecureStorage();
        const grant = JSON.parse(vault.decryptString(readFileSync(file))) as Grant;
        if (grant.sheetsUrl !== config.sheetsUrl) throw new Error("Reconnect this spreadsheet.");
        return grant;
      }) };
    },
  };
}
