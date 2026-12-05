import { describe, expect, it } from "vitest";
import { causallySuperseded, isCanonicalUuid, isUuid, optionalText, requiredNote, requiredText, requireRevision } from "./validation";

describe("validation shared by every library adapter", () => {
  const lower = "10000000-0000-4000-8000-00000000abcd";
  const upper = "10000000-0000-4000-8000-00000000ABCD";

  it("accepts a UUID in either case, but only lower case as canonical", () => {
    expect(isUuid(lower)).toBe(true);
    expect(isUuid(upper)).toBe(true);
    expect(isCanonicalUuid(lower)).toBe(true);
    expect(isCanonicalUuid(upper)).toBe(false);
    expect(isUuid("10000000-0000-9000-8000-00000000abcd")).toBe(false);
  });

  it("trims required text and rejects empty or oversized text", () => {
    expect(requiredText("  Piranesi  ", "Title", 10)).toBe("Piranesi");
    expect(() => requiredText("   ", "Title", 10)).toThrow("Title text is required");
    expect(() => requiredText("Eleven char", "Title", 10)).toThrow("Title text is too long");
  });

  it("limits a note by bytes as well as characters", () => {
    expect(requiredNote(" A note ")).toBe("A note");
    expect(() => requiredNote("é".repeat(13_000))).toThrow("Note text is too long");
  });

  it("treats a blank optional location as absent", () => {
    expect(optionalText(undefined, 5)).toBeUndefined();
    expect(optionalText("   ", 5)).toBeUndefined();
    expect(optionalText(" p. 4 ", 5)).toBe("p. 4");
    expect(() => optionalText("page 400", 5)).toThrow("Location is too long");
  });

  it("requires a positive whole revision", () => {
    expect(() => requireRevision(1, "Book")).not.toThrow();
    expect(() => requireRevision(0, "Book")).toThrow("Book revision is invalid");
    expect(() => requireRevision(1.5, "Book")).toThrow("Book revision is invalid");
  });

  it("calls a change superseded only when it is older history from the winner's own device", () => {
    expect(causallySuperseded("laptop", 3, "laptop", 5)).toBe(true);
    expect(causallySuperseded("laptop", 5, "laptop", 5)).toBe(true);
    expect(causallySuperseded("laptop", 6, "laptop", 5)).toBe(false);
    expect(causallySuperseded("laptop", 3, "phone", 5)).toBe(false);
    expect(causallySuperseded(undefined, 3, undefined, 5)).toBe(false);
    expect(causallySuperseded("laptop", undefined, "laptop", 5)).toBe(false);
  });
});
