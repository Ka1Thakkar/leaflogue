import { describe, expect, it, vi } from "vitest";
import { SharedReads } from "./shared-reads";

function library() {
  let version = 0;
  return { changeVersion: () => String(version), change: () => { version += 1; } };
}

describe("SharedReads", () => {
  it("asks once until the library changes", () => {
    const reads = new SharedReads();
    const open = library();
    const ask = vi.fn(() => ({ works: 1 }));
    expect(reads.read(open, "works", ask)).toBe(reads.read(open, "works", ask));
    expect(ask).toHaveBeenCalledTimes(1);
    open.change();
    reads.read(open, "works", ask);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks again for another library, such as a restored one at the same version", () => {
    const reads = new SharedReads();
    reads.read(library(), "works", () => "before");
    expect(reads.read(library(), "works", () => "after")).toBe("after");
  });

  it("keeps an answer of nothing, and lets go of the least recently asked for", () => {
    const reads = new SharedReads();
    const open = library();
    const missing = vi.fn(() => undefined);
    reads.read(open, "missing", missing);
    reads.read(open, "missing", missing);
    expect(missing).toHaveBeenCalledTimes(1);
    for (let index = 0; index < 8; index += 1) reads.read(open, `book ${index}`, () => index);
    reads.read(open, "missing", missing);
    expect(missing).toHaveBeenCalledTimes(2);
  });
});
