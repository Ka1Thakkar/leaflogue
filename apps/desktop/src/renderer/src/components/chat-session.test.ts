import { describe, expect, it } from "vitest";
import { formatTook } from "./chat-session";

describe("how long a reply took", () => {
  it.each([[840, "0.8s"], [9_949, "9.9s"], [12_400, "12s"], [65_000, "1m 05s"], [600_000, "10m 00s"]])("%i ms reads as %s", (ms, text) => {
    expect(formatTook(ms)).toBe(text);
  });
});
