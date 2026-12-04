import { describe, expect, it } from "vitest";
import { readQuoteLocation } from "./quote-location";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe("reading a quote's mark", () => {
  it("keeps whichever parts were filled in, since none is required", () => {
    expect(readQuoteLocation(form({ markKind: "time", at: "", speaker: "Hirayama" }), "film"))
      .toEqual({ location: { version: 1, kind: "time", speaker: "Hirayama" } });
    expect(readQuoteLocation(form({ markKind: "scene", scene: "", character: "Chihiro" }), "film"))
      .toEqual({ location: { version: 1, kind: "scene", character: "Chihiro" } });
    expect(readQuoteLocation(form({ markKind: "time", at: "", speaker: "Nina Simone" }), "recording"))
      .toEqual({ location: { version: 1, kind: "time", speaker: "Nina Simone" } });
  });

  it("marks a show's quote by episode", () => {
    expect(readQuoteLocation(form({ markKind: "scene", episode: "S2E5", character: "Kim" }), "show"))
      .toEqual({ location: { version: 1, kind: "scene", episode: "S2E5", character: "Kim" } });
  });

  it("lets a book quote name who says it", () => {
    expect(readQuoteLocation(form({ markKind: "scene", character: "Elizabeth" }), "book"))
      .toEqual({ location: { version: 1, kind: "scene", character: "Elizabeth" } });
  });

  it("treats a mark left blank as no mark, and still catches a time it cannot read", () => {
    expect(readQuoteLocation(form({ markKind: "scene", scene: " ", character: "" }), "game")).toEqual({});
    expect(readQuoteLocation(form({ markKind: "time", at: "soon", speaker: "" }), "film").error).toMatch(/2:15/u);
  });
});
