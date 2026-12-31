import { compareVersions, updateManifestAssetNames, type UpdateArchitecture, type UpdateChannel, type UpdatePlatform } from "./update-manifest";
import type { UpdateTransport } from "./update-service";

const LISTED_RELEASES = 10;
/** GitHub describes every asset, so one release takes 75 to 100 KB of the listing. */
const MAX_LISTING_BYTES = 4 * 1024 * 1024;
export const BETA_RELEASES_API = `https://api.github.com/repos/Ka1Thakkar/leaflogue/releases?per_page=${LISTED_RELEASES}`;
export const RELEASES_BASE = "https://github.com/Ka1Thakkar/leaflogue/releases";

/** Discovery is untrusted. The caller must verify the signed manifest and its version. */
export async function discoverUpdateFeed(transport: UpdateTransport, channel: UpdateChannel, architecture: UpdateArchitecture, platform: UpdatePlatform, signal?: AbortSignal): Promise<{ base: string; version?: string }> {
  if (channel === "stable") return { base: `${RELEASES_BASE}/latest/download` };
  const bytes = await transport.getBytes(BETA_RELEASES_API, MAX_LISTING_BYTES, signal);
  const releases: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!Array.isArray(releases) || releases.length > LISTED_RELEASES) throw new Error("Invalid release listing");
  const names = updateManifestAssetNames(channel, architecture, platform);
  const versions: string[] = [];
  for (const release of releases as unknown[]) {
    if (!release || typeof release !== "object") continue;
    const value = release as Record<string, unknown>;
    if (value.draft !== false || typeof value.tag_name !== "string" || !Array.isArray(value.assets)) continue;
    const version = value.tag_name.slice(1);
    if (!/^v\d{1,6}\.\d{1,6}\.\d{1,6}(?:-beta\.\d{1,6})?$/.test(value.tag_name)) continue;
    const assets = new Set(value.assets.map((asset: unknown) => asset && typeof asset === "object" ? (asset as Record<string, unknown>).name : undefined));
    if (assets.has(names.manifest) && assets.has(names.signature)) versions.push(version);
  }
  versions.sort((a, b) => compareVersions(b, a));
  if (!versions[0]) throw new Error("No published signed beta feed");
  return { base: `${RELEASES_BASE}/download/v${versions[0]}`, version: versions[0] };
}
