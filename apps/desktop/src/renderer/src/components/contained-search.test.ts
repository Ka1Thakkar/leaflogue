import { describe, expect, it } from "vitest";
import type { Work, WorkLink } from "@leaflogue/contracts";
import { matchesContained } from "./contained-search";

const entry = (title: string, link: Partial<WorkLink>) => ({ work: { title } as Work, link: link as WorkLink });

describe("matchesContained", () => {
  it("finds an episode or song by its title, or by its place however it is typed", () => {
    const episode = entry("Pilot: Café", { season: 2, number: 5 });
    expect(matchesContained(episode, "cafe")).toBe(true);
    expect(matchesContained(episode, "s2e5")).toBe(true);
    expect(matchesContained(episode, "S2 · E5")).toBe(true);
    expect(matchesContained(episode, "s3")).toBe(false);
    expect(matchesContained(entry("Airbag", { disc: 1, position: 3 }), "track 3")).toBe(true);
    expect(matchesContained(entry("Airbag", {}), "  ")).toBe(true);
  });
});
