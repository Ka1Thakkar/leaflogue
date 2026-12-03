import { describe, expect, it } from "vitest";
import { MAX_EPISODES_PER_ADD, type EpisodeListing } from "@leaflogue/contracts";
import { planEpisodeAdditions, showStatusAfterEpisode } from "./episodes";

describe("a show follows its episodes", () => {
  it("starts a show you want to watch when you watch an episode of it", () => {
    expect(showStatusAfterEpisode("unread", "finished", ["finished", "unread"])).toBe("reading");
  });

  it("finishes the show with its last episode, from any status but watched", () => {
    for (const show of ["unread", "reading", "paused"] as const) {
      expect(showStatusAfterEpisode(show, "finished", ["finished", "finished"])).toBe("finished");
    }
    expect(showStatusAfterEpisode("finished", "finished", ["finished"])).toBeUndefined();
  });

  it("leaves a show on hold on hold until every episode is watched", () => {
    expect(showStatusAfterEpisode("paused", "finished", ["finished", "unread"])).toBeUndefined();
    expect(showStatusAfterEpisode("reading", "finished", ["finished", "unread"])).toBeUndefined();
  });

  it("never moves a show back when an episode is marked not watched", () => {
    for (const show of ["unread", "reading", "finished", "paused"] as const) {
      expect(showStatusAfterEpisode(show, "unread", ["finished", "unread"])).toBeUndefined();
    }
  });
});

describe("adding listed episodes", () => {
  const listing = (season: number, number: number | undefined, title: string, extra: Partial<EpisodeListing> = {}): EpisodeListing =>
    ({ season, ...(number === undefined ? {} : { number }), title, ...extra });

  it("plans each listed episode as an episode work in its place, with its year and running time", () => {
    expect(planEpisodeAdditions([], [listing(1, 1, " Pilot ", { airdate: "2008-01-20", durationSeconds: 3_600 })])).toEqual({ kept: 0, add: [
      { season: 1, number: 1, work: { medium: "episode", title: "Pilot", authors: [], releaseYear: 2008, details: { durationSeconds: 3_600 } } },
    ] });
  });

  it("adds only what the show lacks, so the same listing twice adds nothing more", () => {
    const listings = [listing(1, 1, "Pilot"), listing(1, 2, "Cat's in the Bag..."), listing(0, undefined, "Minisode")];
    const first = planEpisodeAdditions([{ season: 1, number: 1, title: "My own title for it" }], listings);
    expect(first.kept).toBe(1);
    expect(first.add.map(({ season, number, work }) => [season, number, work.title])).toEqual([[1, 2, "Cat's in the Bag..."], [0, 1, "Minisode"]]);
    const after = [{ season: 1, number: 1, title: "My own title for it" }, ...first.add.map(({ season, number, work }) => ({ season, number, title: work.title }))];
    expect(planEpisodeAdditions(after, listings)).toEqual({ add: [], kept: 3 });
  });

  it("matches specials by title and numbers new ones after those the show has", () => {
    const planned = planEpisodeAdditions([{ season: 0, number: 1, title: "minisode" }, { season: 0, title: "Untitled extra" }], [
      listing(0, undefined, "Minisode"), listing(0, undefined, "Untitled  Extra"), listing(0, undefined, "Behind the scenes"), listing(0, undefined, "Gag reel"),
    ]);
    expect(planned.add.map(({ number, work }) => [number, work.title])).toEqual([[2, "Behind the scenes"], [3, "Gag reel"]]);
    expect(planned.kept).toBe(2);
  });

  it("keeps a numbered episode even when another in its season has the same title", () => {
    expect(planEpisodeAdditions([{ season: 1, number: 1, title: "TBA" }], [listing(1, 2, "TBA")]).add.map(({ number }) => number)).toEqual([2]);
  });

  it("skips listings without a usable title or place, and stops at the limit", () => {
    expect(planEpisodeAdditions([], [listing(1, 1, "   "), listing(-1, 1, "Negative"), listing(1, 1.5, "Half")])).toEqual({ add: [], kept: 0 });
    const many = Array.from({ length: MAX_EPISODES_PER_ADD + 5 }, (_, index) => listing(1, index + 1, `Episode ${index + 1}`));
    expect(planEpisodeAdditions([], many).add).toHaveLength(MAX_EPISODES_PER_ADD);
  });
});
