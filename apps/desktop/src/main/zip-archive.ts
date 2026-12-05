import { fromBuffer, type Entry, type ZipFile } from "yauzl";

/** Bounds for one archive: its size, what it may inflate to, and how many entries it may list. */
export interface ZipLimits {
  readonly maxFile: number;
  readonly maxExpanded: number;
  readonly maxEntry: number;
  readonly maxEntries: number;
}

/**
 * Read a ZIP held in memory. No entry is extracted to disk, and the limits
 * apply to the bytes actually inflated, so a small archive cannot expand into
 * a huge one. `wanted` skips entries the caller never reads, such as a
 * Letterboxd export's deleted entries. `label` names the file in messages.
 */
export async function readZipEntries(bytes: Buffer, label: string, limits: ZipLimits, wanted: (name: string) => boolean = () => true): Promise<Map<string, Buffer>> {
  if (bytes.length > limits.maxFile) throw new Error(`${label} exceeds the ${Math.round(limits.maxFile / 1024 / 1024)} MB limit.`);
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, value) => {
      if (error || !value) reject(error ?? new Error(`Invalid ${label} archive.`));
      else resolve(value);
    });
  });
  return new Promise((resolve, reject) => {
    const files = new Map<string, Buffer>();
    let total = 0;
    let count = 0;
    const fail = (error: Error) => { zip.close(); reject(error); };
    zip.on("error", fail);
    zip.on("end", () => resolve(files));
    zip.on("entry", (entry: Entry) => {
      if (++count > limits.maxEntries || entry.uncompressedSize > limits.maxEntry || total + entry.uncompressedSize > limits.maxExpanded) {
        fail(new Error(`${label} contains too much expanded content.`)); return;
      }
      if (entry.generalPurposeBitFlag & 1) { fail(new Error(`Encrypted ${label}s are not supported.`)); return; }
      if (entry.fileName.endsWith("/") || !wanted(entry.fileName)) { zip.readEntry(); return; }
      if (files.has(entry.fileName)) { fail(new Error(`${label} contains duplicate paths.`)); return; }
      zip.openReadStream(entry, (error, stream) => {
        if (error || !stream) { fail(error ?? new Error(`Cannot read ${label}.`)); return; }
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("error", fail);
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          total += chunk.length;
          if (size > limits.maxEntry || total > limits.maxExpanded) {
            stream.destroy(new Error(`${label} contains too much expanded content.`)); return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => { files.set(entry.fileName, Buffer.concat(chunks)); zip.readEntry(); });
      });
    });
    zip.readEntry();
  });
}
