import { describe, expect, it } from "vitest";
import { planTrackAdditions } from "./tracks";

describe("planTrackAdditions", () => {
  it("adds the listed songs an album lacks, by place or title, with the album's artist", () => {
    const plan = planTrackAdditions([{ disc: 1, position: 1, title: "Airbag" }, { title: "lull" }], [
      { disc: 1, position: 1, title: "Something else at 1" },
      { disc: 1, position: 2, title: "Paranoid Android", durationSeconds: 383 },
      { disc: 2, position: 1, title: " Lull " },
      { disc: 0, position: 1, title: "Bad disc" },
      { disc: 1, position: 3, title: "   " },
    ], { authors: ["Radiohead"] });
    expect(plan).toEqual({ kept: 2, add: [{ disc: 1, position: 2, work: expect.objectContaining({ medium: "recording", title: "Paranoid Android", authors: ["Radiohead"], details: { durationSeconds: 383 } }) }] });
  });
});
