/**
 * MD5 of a UTF-8 string, as lowercase hex. Only for addressing Wikimedia
 * Commons files, whose upload paths are named by it; never for security.
 * Kept here so lookups need nothing beyond `fetch`.
 */
const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32) >>> 0);

export function md5Hex(input: string): string {
  const message = new TextEncoder().encode(input);
  const length = ((message.length + 8) >>> 6) + 1;
  const words = new Uint32Array(length * 16);
  for (let index = 0; index < message.length; index += 1) words[index >> 2]! |= message[index]! << ((index % 4) * 8);
  words[message.length >> 2]! |= 0x80 << ((message.length % 4) * 8);
  words[length * 16 - 2] = (message.length * 8) >>> 0;
  words[length * 16 - 1] = Math.floor(message.length / 0x20000000);
  let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let block = 0; block < words.length; block += 16) {
    let [a, b, c, d] = [a0, b0, c0, d0];
    for (let step = 0; step < 64; step += 1) {
      const round = step >> 4;
      const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const index = round === 0 ? step : round === 1 ? (5 * step + 1) % 16 : round === 2 ? (3 * step + 5) % 16 : (7 * step) % 16;
      const shift = SHIFTS[round * 4 + (step % 4)]!;
      const sum = (a + f + K[step]! + words[block + index]!) >>> 0;
      [a, d, c] = [d, c, b];
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
    }
    [a0, b0, c0, d0] = [(a0 + a) >>> 0, (b0 + b) >>> 0, (c0 + c) >>> 0, (d0 + d) >>> 0];
  }
  return [a0, b0, c0, d0].map((word) => Array.from({ length: 4 }, (_, byte) => ((word >>> (byte * 8)) & 0xff).toString(16).padStart(2, "0")).join("")).join("");
}
