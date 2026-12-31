import { readFile, realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

export type Encoding = "br" | "gzip";

/** Smaller than this, compressing saves less than the headers around it. */
const MIN_BYTES = 1024;

/** The best encoding a client takes, from its `Accept-Encoding`; undefined to send the bytes as they are. */
export function acceptedEncoding(header: string | string[] | undefined): Encoding | undefined {
  const weights = new Map<string, number>();
  for (const part of String(header ?? "").toLowerCase().split(",")) {
    const [name, ...parameters] = part.split(";").map((piece) => piece.trim());
    if (!name) continue;
    const quality = parameters.find((parameter) => parameter.startsWith("q="));
    weights.set(name, quality === undefined ? 1 : Number(quality.slice(2)) || 0);
  }
  const accepts = (name: Encoding) => (weights.get(name) ?? weights.get("*") ?? 0) > 0;
  return accepts("br") ? "br" : accepts("gzip") ? "gzip" : undefined;
}

/** One API answer, compressed lightly: each is made once, so speed matters more than the last few bytes. */
export async function compressAnswer(body: Buffer, encoding: Encoding | undefined): Promise<{ readonly body: Buffer; readonly encoding?: Encoding }> {
  if (!encoding || body.byteLength < MIN_BYTES) return { body };
  return {
    encoding,
    body: encoding === "br"
      ? await brotliAsync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength } })
      : await gzipAsync(body, { level: 5 }),
  };
}

/**
 * The web client's own files, compressed the first time each is asked for and
 * kept: there are a few dozen, about half a megabyte compressed, and they
 * change only when the client is built again. Each is kept under its name on
 * disk: macOS and Windows also open it under any other capitalisation, and
 * keeping one for each would let requests fill the memory.
 */
export class CompressedFiles {
  readonly #files = new Map<string, { readonly version: string; readonly body: Promise<Buffer> }>();

  async read(path: string, info: { readonly size: number; readonly mtimeMs: number }, encoding: Encoding): Promise<Buffer> {
    const key = `${encoding}\0${await realpath(path)}`;
    const version = `${info.size}:${info.mtimeMs}`;
    const known = this.#files.get(key);
    if (known?.version === version) return known.body;
    const body = readFile(path).then((bytes) => encoding === "br"
      ? brotliAsync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength } })
      : gzipAsync(bytes, { level: 9 }));
    const entry = { version, body };
    this.#files.set(key, entry);
    body.catch(() => { if (this.#files.get(key) === entry) this.#files.delete(key); });
    return body;
  }
}

/** Images and fonts are compressed already. */
export function isCompressible(extension: string, size: number): boolean {
  return size >= MIN_BYTES && [".html", ".js", ".mjs", ".css", ".json", ".svg", ".txt", ".wasm", ".webmanifest"].includes(extension);
}
