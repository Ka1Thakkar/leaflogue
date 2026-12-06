import { describe, expect, it } from "vitest";
import { normalizeOrganizationName, organizationName, organizationOptionalText } from "./index";

describe("organisation name normalization", () => {
  it("uses one Unicode-aware key across local and online providers", () => {
    expect(normalizeOrganizationName("  ÉTÉ   Reads  ")).toBe("été reads");
    expect(normalizeOrganizationName("E\u0301te\u0301 Reads")).toBe("été reads");
    expect(normalizeOrganizationName("Ｅｓｓａｙｓ")).toBe("essays");
  });

  it("stores a name with collapsed spaces and rejects blank or oversized names", () => {
    expect(organizationName("  Things   that stayed ", "Thread", 120)).toBe("Things that stayed");
    expect(() => organizationName("   ", "Tag", 120)).toThrow("Tag name is required");
    expect(() => organizationName("x".repeat(121), "Tag", 120)).toThrow("Tag name is too long");
  });

  it("treats a blank description as absent", () => {
    expect(organizationOptionalText("   ", "Description", 10)).toBeUndefined();
    expect(organizationOptionalText(" Moments ", "Description", 10)).toBe("Moments");
    expect(() => organizationOptionalText("x".repeat(11), "Description", 10)).toThrow("Description is too long");
  });
});
