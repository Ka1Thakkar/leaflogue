import type { ReaderDocument } from "@leaflogue/contracts";
import { parsePdf } from "./pdf";
import { parseArticle } from "./article-document";

/** Parsers adapt source bytes into one document model; storage and UI stay shared. */
const formats: readonly { readonly matches: (bytes: Buffer) => boolean; readonly parse: (bytes: Buffer) => Promise<ReaderDocument> | ReaderDocument }[] = [
  { matches: (bytes) => bytes.subarray(0, 5).toString() === "%PDF-", parse: parsePdf },
  { matches: (bytes) => bytes[0] === 123, parse: parseArticle },
  // Loaded with the first EPUB: its XML, CSS and ZIP parsers are a good part of what the app would load to start.
  { matches: (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b, parse: async (bytes) => (await import("./epub")).parseEpub(bytes) },
];

export async function parseReaderDocument(bytes: Buffer): Promise<ReaderDocument> {
  const adapter = formats.find((format) => format.matches(bytes));
  if (!adapter) throw new Error("Unsupported reader file format.");
  return adapter.parse(bytes);
}
