/**
 * SQLite's write-ahead log, applied in the browser. A Kobo or PocketBook
 * keeps its newest changes in `<database>-wal` until it next tidies up, and
 * sql.js can't read that file beside the database the way SQLite on the
 * desktop does. So the committed pages in the log are copied over the
 * database's own before it is opened, as SQLite would at a checkpoint.
 *
 * Only frames that belong to this log (matching salts) and whose running
 * checksums hold are used, up to the last committed transaction; anything
 * else in the log is ignored, as SQLite ignores it. See
 * https://www.sqlite.org/fileformat.html#the_write_ahead_log
 */

const HEADER_BYTES = 32;
const FRAME_HEADER_BYTES = 24;
const MAGIC_LITTLE_ENDIAN = 0x377f0682;
const MAGIC_BIG_ENDIAN = 0x377f0683;

type Sums = readonly [number, number];

function checksum(view: DataView, start: number, length: number, littleEndian: boolean, [first, second]: Sums): Sums {
  let s0 = first;
  let s1 = second;
  for (let offset = start; offset < start + length; offset += 8) {
    s0 = (s0 + view.getUint32(offset, littleEndian) + s1) >>> 0;
    s1 = (s1 + view.getUint32(offset + 4, littleEndian) + s0) >>> 0;
  }
  return [s0, s1];
}

const validPageSize = (size: number) => size >= 512 && size <= 65_536 && (size & (size - 1)) === 0;

/**
 * The database with the log's committed pages in place, or the database as
 * it was when the log holds nothing committed (or isn't a log at all).
 */
export function applyWriteAheadLog(database: Uint8Array, log: Uint8Array): Uint8Array {
  if (log.byteLength < HEADER_BYTES) return database;
  const view = new DataView(log.buffer, log.byteOffset, log.byteLength);
  const magic = view.getUint32(0);
  if (magic !== MAGIC_LITTLE_ENDIAN && magic !== MAGIC_BIG_ENDIAN) return database;
  const littleEndian = magic === MAGIC_LITTLE_ENDIAN;
  const pageSize = view.getUint32(8);
  if (!validPageSize(pageSize)) return database;
  const salts = [view.getUint32(16), view.getUint32(20)] as const;
  let sums = checksum(view, 0, 24, littleEndian, [0, 0]);
  if (sums[0] !== view.getUint32(24) || sums[1] !== view.getUint32(28)) return database;

  const committed = new Map<number, number>();
  const pending = new Map<number, number>();
  let pages = 0;
  const frameBytes = FRAME_HEADER_BYTES + pageSize;
  for (let offset = HEADER_BYTES; offset + frameBytes <= log.byteLength; offset += frameBytes) {
    if (view.getUint32(offset + 8) !== salts[0] || view.getUint32(offset + 12) !== salts[1]) break;
    sums = checksum(view, offset, 8, littleEndian, sums);
    sums = checksum(view, offset + FRAME_HEADER_BYTES, pageSize, littleEndian, sums);
    if (sums[0] !== view.getUint32(offset + 16) || sums[1] !== view.getUint32(offset + 20)) break;
    const page = view.getUint32(offset);
    if (page === 0) break;
    pending.set(page, offset + FRAME_HEADER_BYTES);
    const pagesAfterCommit = view.getUint32(offset + 4);
    if (pagesAfterCommit > 0) {
      for (const [number, at] of pending) committed.set(number, at);
      pending.clear();
      pages = pagesAfterCommit;
    }
  }
  if (pages === 0) return database;

  const result = new Uint8Array(pages * pageSize);
  result.set(database.subarray(0, Math.min(database.byteLength, result.byteLength)));
  for (const [page, at] of committed) {
    if (page <= pages) result.set(log.subarray(at, at + pageSize), (page - 1) * pageSize);
  }
  // Now an ordinary database: say so, so nothing looks for a log beside it.
  if (result.byteLength >= 100) {
    result[18] = 1;
    result[19] = 1;
  }
  return result;
}
