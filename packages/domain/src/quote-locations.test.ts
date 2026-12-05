import { expect, it } from "vitest";
import type { QuoteLocation, WorkMedium } from "@leaflogue/contracts";
import { describeQuoteLocation, normalizeQuoteLocation } from "./index";

it("canonicalizes zero so JSON round trips retain the same time location", () => {
  const result = normalizeQuoteLocation("film", { version: 1, kind: "time", at: -0 });
  expect(result).toEqual({ version: 1, kind: "time", at: 0 });
});

const examples: readonly { medium: WorkMedium; input: QuoteLocation; expected: QuoteLocation }[] = [
  { medium: "book", input: { version: 1, kind: "page", page: 1 }, expected: { version: 1, kind: "page", page: 1 } },
  { medium: "game", input: { version: 1, kind: "scene", scene: " House ", chapter: " Act 1 ", character: " Zagreus " },
    expected: { version: 1, kind: "scene", scene: "House", chapter: "Act 1", character: "Zagreus" } },
  ...(["film", "episode", "recording"] as const).flatMap((medium) => [0, 0.001, 12.5, 86400, Number.MAX_SAFE_INTEGER].map((at) => ({
    medium, input: { version: 1 as const, kind: "time" as const, at, speaker: " Louise " },
    expected: { version: 1 as const, kind: "time" as const, at, speaker: "Louise" },
  }))),
  // Who said it, without when: every part of a mark is optional, as long as one is there.
  { medium: "recording", input: { version: 1, kind: "time", speaker: " Nina " }, expected: { version: 1, kind: "time", speaker: "Nina" } },
  { medium: "film", input: { version: 1, kind: "scene", character: "Hirayama" }, expected: { version: 1, kind: "scene", character: "Hirayama" } },
  { medium: "book", input: { version: 1, kind: "scene", character: "Elizabeth" }, expected: { version: 1, kind: "scene", character: "Elizabeth" } },
  // A show's quotes come from an episode.
  { medium: "show", input: { version: 1, kind: "scene", episode: " S2E5 ", character: " Kim " }, expected: { version: 1, kind: "scene", episode: "S2E5", character: "Kim" } },
];
it.each(examples)("normalizes and round-trips $medium location $input", ({ medium, input, expected }) => {
  const normalized = normalizeQuoteLocation(medium, input);
  expect(normalized).toEqual(expected);
  expect(normalizeQuoteLocation(medium, normalized)).toEqual(expected);
  expect(normalizeQuoteLocation(medium, JSON.parse(JSON.stringify(normalized)))).toEqual(expected);
});

it.each([
  null, [], "00:12", {}, { version: 2, kind: "time", at: 1 }, { version: 1, kind: "other", at: 1 },
  { version: 1, kind: "time", at: -1 }, { version: 1, kind: "time", at: NaN },
  { version: 1, kind: "time", at: Infinity }, { version: 1, kind: "time", at: "12" },
  { version: 1, kind: "time", at: 1, injected: true }, { version: 1, kind: "time", at: 1, speaker: "X".repeat(1001) },
  { version: 1, kind: "scene", scene: " " }, { version: 1, kind: "scene", scene: "Scene", chapter: 1 },
  // A mark with nothing in it is no mark.
  { version: 1, kind: "time" }, { version: 1, kind: "time", speaker: " " }, { version: 1, kind: "scene" },
])("rejects invalid film locations %j", (input) => {
  expect(() => normalizeQuoteLocation("film", input)).toThrow("location");
});

it.each([0, -1, 1.5, Infinity, NaN, "2", Number.MAX_SAFE_INTEGER + 1])("rejects invalid book page %j", (page) => {
  expect(() => normalizeQuoteLocation("book", { version: 1, kind: "page", page })).toThrow("location");
});

it("describes a mark from whichever parts it has", () => {
  expect(describeQuoteLocation({ version: 1, kind: "time", speaker: "Nina" })).toBe("Nina");
  expect(describeQuoteLocation({ version: 1, kind: "scene", episode: "S2E5", character: "Kim" })).toBe("S2E5 · Kim");
});
