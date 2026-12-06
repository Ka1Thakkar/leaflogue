/**
 * What every lookup shares: a bounded query, a bounded and timed request with
 * backoff for busy providers, and careful reading of whatever comes back.
 */

export interface CatalogOptions {
  /** Raises Google Books' anonymous quota; read from the server's environment. */
  readonly googleBooksApiKey?: string;
  readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Waits between retries; tests pass one that does not wait. */
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

export class CatalogUnavailableError extends Error {
  /** The provider's HTTP status, when it answered with a refusal rather than not at all. */
  readonly status: number | undefined;
  constructor(message = "Book lookup is unavailable right now. Try again shortly.", status?: number) {
    super(message);
    this.name = "CatalogUnavailableError";
    this.status = status;
  }
}

/** What a request sends besides its URL. Only GET and a JSON POST are needed. */
export interface CatalogRequest {
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: "GET" | "POST";
  readonly body?: string;
}

// Wikimedia and TVmaze ask API clients to say who they are; nothing about the person searching.
export const CATALOG_HEADERS: Readonly<Record<string, string>> = Object.freeze({ "User-Agent": "Leaflogue (desktop reading library; https://github.com/Ka1Thakkar/leaflogue)" });

const MAX_QUERY_BYTES = 200;
const MAX_RESPONSE_BYTES = 2_000_000;
const REQUEST_TIMEOUT_MS = 10_000;
const RETRY_ATTEMPTS = 3;

/** Collapse and bound a reader's search, or refuse it. */
export function normalizeCatalogQuery(query: string): string {
  if (new TextEncoder().encode(query).byteLength > MAX_QUERY_BYTES) throw new Error("Search must be at most 200 bytes");
  const normalized = query.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!normalized) throw new Error("Enter a title, author, or ISBN");
  return normalized;
}

export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function text(value: unknown, maxBytes: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.normalize("NFC").trim();
  return trimmed && new TextEncoder().encode(trimmed).byteLength <= maxBytes ? trimmed : undefined;
}

export function texts(value: unknown, maxItems: number, maxBytes: number): string[] {
  return Array.isArray(value) ? value.slice(0, maxItems).map((item) => text(item, maxBytes)).filter((item): item is string => Boolean(item)) : [];
}

/**
 * The response body as text, refused once it passes `maxBytes`. The body is
 * read in chunks and dropped as soon as it is too long, so an oversized or
 * endless response is never held in memory whole; a declared length that is
 * already too long is refused before reading.
 */
async function cappedText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new CatalogUnavailableError();
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new CatalogUnavailableError();
    }
    chunks.push(value);
  }
  const body = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

export async function requestJson(url: URL, options: CatalogOptions, headers?: Readonly<Record<string, string>>): Promise<unknown> {
  const body = await requestText(url, options, headers ? { headers } : {});
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new CatalogUnavailableError();
  }
}

/**
 * One bounded, timed request, retried with backoff while the provider is
 * busy. Anything else that isn't a success is final, and keeps its status so
 * a caller can tell a refused key from an outage.
 */
export async function requestText(url: URL, options: CatalogOptions, init: CatalogRequest = {}): Promise<string> {
  const fetchImplementation = options.fetch ?? ((input: string, request?: RequestInit) => fetch(input, request));
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImplementation(url.toString(), {
        signal: controller.signal, redirect: "error",
        ...(init.headers ? { headers: init.headers } : {}), ...(init.method ? { method: init.method } : {}), ...(init.body !== undefined ? { body: init.body } : {}),
      });
      // A busy provider is retried with backoff; anything else is final.
      if ((response.status === 429 || response.status >= 500) && attempt < RETRY_ATTEMPTS - 1) {
        await response.body?.cancel();
      } else {
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new CatalogUnavailableError(undefined, response.status);
        }
        return await cappedText(response, MAX_RESPONSE_BYTES);
      }
    } catch (error) {
      if (error instanceof CatalogUnavailableError) throw error;
      throw new CatalogUnavailableError();
    } finally {
      clearTimeout(timer);
    }
    await sleep(250 * 2 ** attempt);
  }
}
