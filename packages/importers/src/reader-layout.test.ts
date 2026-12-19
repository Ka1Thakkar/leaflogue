import { describe, expect, it } from "vitest";
import { koboSerial } from "./reader-layout";

describe("reader layout", () => {
  it("reads a Kobo's serial from the start of its version file", () => {
    expect(koboSerial("N418100000001,4.1.15,4.38.21908,4.1.15,4.1.15,00000000-0000-0000-0000-000000000387\n")).toBe("N418100000001");
    expect(koboSerial("n418abc123\n")).toBe("N418ABC123");
  });

  it("ignores a version file that does not start with a serial", () => {
    expect(koboSerial("")).toBeUndefined();
    expect(koboSerial("../../etc,4.1")).toBeUndefined();
    expect(koboSerial("SHORT,4.1")).toBeUndefined();
  });
});
