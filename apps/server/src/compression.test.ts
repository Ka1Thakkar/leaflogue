import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acceptedEncoding, compressAnswer, CompressedFiles } from "./compression";
import { readConfig } from "./config";
import { createLeaflogueServer } from "./http";

const SCRIPT = `export const words = ${JSON.stringify("the glass orchard ".repeat(400))};`;

let root: string;
let server: Server;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "leaflogue-web-"));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.html"), "<!doctype html><title>Leaflogue</title>");
  await writeFile(join(root, "assets", "index-abc.js"), SCRIPT);
  await writeFile(join(root, "assets", "font.woff2"), Buffer.alloc(4096, 1));
  const config = readConfig({ DATABASE_URL: "pglite://memory", LEAFLOGUE_PUBLIC_URL: "http://localhost:8787", LEAFLOGUE_AUTH: "none", LEAFLOGUE_WEB_ROOT: root });
  server = createLeaflogueServer({ config, database: { withClient: () => Promise.reject(new Error("unused")), close: () => Promise.resolve() } });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});

/** The bytes as sent: `fetch` would decompress them. */
function get(path: string, encoding?: string, method = "GET"): Promise<{ headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path, method, agent: false, headers: encoding ? { "accept-encoding": encoding } : {} }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ headers: response.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject).end();
  });
}

describe("compressed answers", () => {
  it("sends the web client's files in the best encoding the browser takes", async () => {
    const brotli = await get("/assets/index-abc.js", "gzip, deflate, br");
    expect(brotli.headers).toMatchObject({ "content-encoding": "br", vary: "Accept-Encoding", "content-length": String(brotli.body.byteLength), "content-type": "text/javascript; charset=utf-8" });
    expect(brotli.body.byteLength).toBeLessThan(SCRIPT.length / 10);
    expect(brotliDecompressSync(brotli.body).toString()).toBe(SCRIPT);
    const gzip = await get("/assets/index-abc.js", "gzip");
    expect(gzip.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(gzip.body).toString()).toBe(SCRIPT);
    const plain = await get("/assets/index-abc.js");
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.headers.vary).toBe("Accept-Encoding");
    expect(plain.body.toString()).toBe(SCRIPT);
  });

  it("answers HEAD with the headers alone, and leaves fonts as they are", async () => {
    const head = await get("/assets/index-abc.js", "br", "HEAD");
    expect(head.headers["content-encoding"]).toBe("br");
    expect(head.body.byteLength).toBe(0);
    expect((await get("/assets/font.woff2", "br")).headers["content-encoding"]).toBeUndefined();
  });

  it("notices a file that was built again", async () => {
    await get("/assets/index-abc.js", "br");
    const next = `${SCRIPT}\nexport const more = 1;`;
    await writeFile(join(root, "assets", "index-abc.js"), next);
    expect(brotliDecompressSync((await get("/assets/index-abc.js", "br")).body).toString()).toBe(next);
  });

  it("keeps one copy of a file however its name is capitalised", async () => {
    const files = new CompressedFiles();
    const path = join(root, "assets", "index-abc.js");
    const kept = await files.read(path, await stat(path), "br");
    const other = join(root, "assets", "INDEX-ABC.js");
    // Linux tells the two names apart; there a link stands in for the second name.
    if (!await stat(other).catch(() => undefined)) await symlink(path, other);
    expect(await files.read(other, await stat(other), "br")).toBe(kept);
  });

  it("compresses a large API answer and leaves a small one", async () => {
    const large = Buffer.from(JSON.stringify({ value: SCRIPT }));
    const sent = await compressAnswer(large, "gzip");
    expect(sent.encoding).toBe("gzip");
    expect(gunzipSync(sent.body)).toEqual(large);
    expect(await compressAnswer(Buffer.from("{}"), "gzip")).toEqual({ body: Buffer.from("{}") });
    expect(await compressAnswer(large, undefined)).toEqual({ body: large });
  });

  it("reads Accept-Encoding, honouring what is refused", () => {
    expect(acceptedEncoding("gzip, deflate, br")).toBe("br");
    expect(acceptedEncoding("br;q=0, gzip;q=0.5")).toBe("gzip");
    expect(acceptedEncoding("*")).toBe("br");
    expect(acceptedEncoding("identity")).toBeUndefined();
    expect(acceptedEncoding(undefined)).toBeUndefined();
  });
});
