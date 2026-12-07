import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

const STORAGE_KEY = "leaflogue:convex-deployment";

/**
 * The reader's Convex deployment, as they typed it: a full https address, or
 * just its name ("quiet-otter-123"), which means Convex Cloud.
 */
export function normalizeDeployment(input: string): string | undefined {
  const text = input.trim().replace(/\/+$/u, "");
  return httpsOrigin(/^[a-z0-9-]+$/u.test(text) ? `https://${text}.convex.cloud` : text);
}

/** The origin of a plain https address (no credentials, path, query or fragment), or nothing. */
export function httpsOrigin(candidate: string): string | undefined {
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/**
 * A copy built for one deployment (VITE_LEAFLOGUE_CONVEX_URL) opens only that
 * one, without asking. Whoever builds and hosts the copy chooses it; a host's
 * config.json still cannot. A bad address stops the copy rather than quietly
 * asking the reader instead.
 */
export function pinnedDeployment(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const url = normalizeDeployment(raw);
  if (!url) throw new Error("This copy of Leaflogue was built for a deployment address that isn't a valid https address.");
  return url;
}

/**
 * Where readers open the copy (VITE_LEAFLOGUE_HOME), when the host shows it at
 * another address than the folder its files are in, such as "/" for files in
 * "/app/". Otherwise the folder itself. Only a path on the same site.
 */
export function homePath(raw: string | undefined, base: string): string {
  if (!raw) return base;
  if (!/^\/(?:[a-z0-9-]+\/)*$/u.test(raw)) throw new Error("This copy of Leaflogue was built with a home address that isn't a plain path such as /.");
  return raw;
}

/** Remembered in this browser only; it is an address, not a secret. */
export const savedDeployment = {
  get(): string | undefined {
    try { return normalizeDeployment(window.localStorage.getItem(STORAGE_KEY) ?? ""); } catch { return undefined; }
  },
  set(url: string): void {
    try { window.localStorage.setItem(STORAGE_KEY, url); } catch { /* Asked for again next visit. */ }
  },
  forget(): void {
    try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* Nothing kept. */ }
  },
};

const status = makeFunctionReference<"query", Record<string, never>, { product?: string }>("setup:status");

/** Ask the deployment whether it runs Leaflogue, before offering to sign in to it. */
export async function checkDeployment(url: string, query: (url: string) => Promise<{ product?: string }> = (address) => new ConvexHttpClient(address).query(status, {})): Promise<void> {
  let answer: { product?: string };
  try {
    answer = await Promise.race([
      query(url),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 15_000)),
    ]);
  } catch {
    throw new Error("Leaflogue could not reach that deployment. Check the address, and that Leaflogue's backend is deployed to it.");
  }
  if (answer.product !== "leaflogue") throw new Error("That deployment does not run Leaflogue's backend.");
}
