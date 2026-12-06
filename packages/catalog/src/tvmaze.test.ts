import { describe, expect, it } from "vitest";
import { CatalogUnavailableError } from "./http";
import { fetchTvmazeEpisodes, findTvmazeShows, tvmazeEpisodeListings, tvmazeShowListings } from "./tvmaze";

import { TVMAZE_EPISODES, TVMAZE_SEARCH } from "./fixtures/tvmaze";

const fixture = (name: "episodes" | "search"): unknown => (name === "episodes" ? TVMAZE_EPISODES : TVMAZE_SEARCH);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noWait = async () => undefined;

describe("TVmaze episodes", () => {
  it("lists aired episodes in their places, specials under season 0, with air date and running time", () => {
    expect(tvmazeEpisodeListings(fixture("episodes"), "2026-12-03")).toEqual([
      { season: 1, number: 1, title: "The Green Seat", airdate: "2005-10-22", durationSeconds: 1_500 },
      { season: 1, number: 2, title: "The Light of the Eyelid", airdate: "2005-10-29", durationSeconds: 1_500 },
      { season: 0, title: "Drops of Bells", airdate: "2005-12-31", durationSeconds: 2_820 },
      // No running time listed; the blank title, unaired, undated and malformed episodes are left out.
      { season: 2, number: 1, title: "Tender Horns", airdate: "2014-04-05" },
    ]);
  });

  it("waits for an episode to air before listing it", () => {
    expect(tvmazeEpisodeListings(fixture("episodes"), "2005-10-22").map(({ title }) => title)).toEqual(["The Green Seat"]);
  });

  it("refuses a response that is not a list", () => {
    expect(() => tvmazeEpisodeListings({ episodes: [] }, "2026-12-03")).toThrow(CatalogUnavailableError);
  });

  it("asks TVmaze only for the show's episodes, saying who is asking", async () => {
    const requests: { url: string; headers: unknown }[] = [];
    const listings = await fetchTvmazeEpisodes(3521, {
      now: new Date(2026, 11, 3), sleep: noWait,
      fetch: async (input, init) => { requests.push({ url: input, headers: init?.headers }); return json(fixture("episodes")); },
    });
    expect(listings).toHaveLength(4);
    expect(requests).toEqual([{ url: "https://api.tvmaze.com/shows/3521/episodes?specials=1", headers: { "User-Agent": expect.stringContaining("Leaflogue") } }]);
    await expect(fetchTvmazeEpisodes(0)).rejects.toThrow("TVmaze");
    await expect(fetchTvmazeEpisodes(3521, { fetch: async () => json({}, 404), sleep: noWait })).rejects.toThrow("TVmaze is unavailable");
  });
});

describe("TVmaze show search", () => {
  it("offers shows to confirm, with their year and network, skipping unusable ones", () => {
    expect(tvmazeShowListings(fixture("search"))).toEqual([
      { tvmazeId: 3521, title: "Mushishi", premieredYear: 2005, network: "Fuji TV" },
      { tvmazeId: 7001, title: "Mushishi Zoku Shou", premieredYear: 2014, network: "Crunchyroll" },
      { tvmazeId: 7002, title: "Mushishi" },
    ]);
  });

  it("sends only the typed title and lists a show from the given year first", async () => {
    const requests: string[] = [];
    const shows = await findTvmazeShows("  Mushishi ", 2014, { sleep: noWait, fetch: async (input) => { requests.push(input); return json(fixture("search")); } });
    expect(requests).toEqual(["https://api.tvmaze.com/search/shows?q=Mushishi"]);
    expect(shows.map(({ tvmazeId }) => tvmazeId)).toEqual([7001, 3521, 7002]);
  });
});
