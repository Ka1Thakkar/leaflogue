import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { request } from "node:https";
import { describe, expect, it } from "vitest";
import { BETA_RELEASES_API } from "./update-feed";
import { createUpdateTransport, isAllowedUpdateUrl } from "./update-transport";

/** `accept`, when set, is the only Accept header the route serves; anything else gets GitHub's 415. */
type Route = { status: number; headers?: Record<string, string>; body?: string; accept?: string };

/** A stand-in for https.request that answers from a table of routes. */
function requester(routes: Record<string, Route>, seen: string[] = []) {
  return ((url: string, options: { headers?: Record<string, string> }, callback: (response: unknown) => void) => {
    seen.push(url);
    const outgoing = new EventEmitter() as EventEmitter & { end(): void; destroy(error?: Error): void };
    outgoing.destroy = (error?: Error) => { if (error) outgoing.emit("error", error); };
    outgoing.end = () => {
      const route = routes[url];
      if (!route) return outgoing.emit("error", new Error("no route"));
      const refused = route.accept !== undefined && options.headers?.accept !== route.accept;
      const response = Object.assign(Readable.from(route.body && !refused ? [Buffer.from(route.body)] : []), {
        statusCode: refused ? 415 : route.status,
        headers: route.headers ?? {},
      });
      callback(response);
    };
    return outgoing;
  }) as unknown as typeof request;
}

const MANIFEST = "https://github.com/Ka1Thakkar/leaflogue/releases/latest/download/leaflogue-update-stable-x64.json";
const ASSET = "https://release-assets.githubusercontent.com/github-production-release-asset/1/manifest";

describe("update transport", () => {
  it("only allows HTTPS to GitHub's release hosts", () => {
    expect(isAllowedUpdateUrl(MANIFEST)).toBe(true);
    expect(isAllowedUpdateUrl(ASSET)).toBe(true);
    expect(isAllowedUpdateUrl("http://github.com/x")).toBe(false);
    expect(isAllowedUpdateUrl("https://evil.example/x")).toBe(false);
    expect(isAllowedUpdateUrl("https://user:pass@github.com/x")).toBe(false);
    expect(isAllowedUpdateUrl("https://github.com:8443/x")).toBe(false);
  });

  it("also allows a managed policy's mirror, and only inside its folder", async () => {
    const mirror = "https://mirror.example.org/leaflogue";
    expect(isAllowedUpdateUrl(`${mirror}/leaflogue-update-stable-x64.json`, mirror)).toBe(true);
    expect(isAllowedUpdateUrl("https://mirror.example.org/elsewhere/file", mirror)).toBe(false);
    expect(isAllowedUpdateUrl("https://mirror.example.org/leaflogue-other/file", mirror)).toBe(false);
    expect(isAllowedUpdateUrl("https://evil.example/leaflogue/file", mirror)).toBe(false);
    const seen: string[] = [];
    const transport = createUpdateTransport("1.0.0", requester({ [`${mirror}/a.json`]: { status: 200, body: "{}" } }, seen), mirror);
    expect(Buffer.from(await transport.getBytes(`${mirror}/a.json`, 100)).toString()).toBe("{}");
    await expect(createUpdateTransport("1.0.0", requester({}, seen)).getBytes(`${mirror}/a.json`, 100)).rejects.toThrow(/not allowed/);
  });

  it("follows GitHub's redirect to the asset host", async () => {
    const seen: string[] = [];
    const transport = createUpdateTransport("0.1.0", requester({
      [MANIFEST]: { status: 302, headers: { location: ASSET } },
      [ASSET]: { status: 200, body: "{}" },
    }, seen));
    await expect(transport.getBytes(MANIFEST, 100)).resolves.toEqual(Buffer.from("{}"));
    expect(seen).toEqual([MANIFEST, ASSET]);
  });

  it("refuses a redirect to any other host", async () => {
    const transport = createUpdateTransport("0.1.0", requester({
      [MANIFEST]: { status: 302, headers: { location: "https://evil.example/manifest" } },
    }));
    await expect(transport.getBytes(MANIFEST, 100)).rejects.toThrow(/not allowed/);
  });

  it("refuses responses over the byte limit, declared or streamed", async () => {
    const declared = createUpdateTransport("0.1.0", requester({ [MANIFEST]: { status: 200, headers: { "content-length": "500" }, body: "x" } }));
    await expect(declared.getBytes(MANIFEST, 100)).rejects.toThrow(/larger/);
    const streamed = createUpdateTransport("0.1.0", requester({ [MANIFEST]: { status: 200, body: "x".repeat(101) } }));
    await expect(streamed.getBytes(MANIFEST, 100)).rejects.toThrow(/larger/);
  });

  // GitHub's API answers 415 to the octet-stream Accept that release assets need.
  it("asks GitHub's API for JSON and release assets for raw bytes", async () => {
    const transport = createUpdateTransport("1.0.0-beta.1", requester({
      [BETA_RELEASES_API]: { status: 200, body: "[]", accept: "application/vnd.github+json" },
      [MANIFEST]: { status: 302, headers: { location: ASSET }, accept: "application/octet-stream" },
      [ASSET]: { status: 200, body: "{}", accept: "application/octet-stream" },
    }));
    await expect(transport.getBytes(BETA_RELEASES_API, 100)).resolves.toEqual(Buffer.from("[]"));
    await expect(transport.getBytes(MANIFEST, 100)).resolves.toEqual(Buffer.from("{}"));
  });

  it("treats a missing release as a failed request", async () => {
    const transport = createUpdateTransport("0.1.0", requester({ [MANIFEST]: { status: 404 } }));
    await expect(transport.getBytes(MANIFEST, 100)).rejects.toThrow(/404/);
  });
});
