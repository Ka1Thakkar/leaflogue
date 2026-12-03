import { describe, expect, it } from "vitest";
import { md5Hex } from "./md5";
import { searchWorkCatalog, wikimediaImageUrl } from "./works";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noWait = async () => undefined;

const claim = (value: unknown, type = "wikibase-entityid") => ({ mainsnak: { snaktype: "value", datavalue: { type, value } } });
const arrival = {
  id: "Q20022969",
  labels: { en: { value: "Arrival" } },
  claims: {
    P31: [claim({ id: "Q11424" })],
    P577: [claim({ time: "+2016-09-01T00:00:00Z" }, "time")],
    P57: [claim({ id: "Q3166025" })],
    P2047: [claim({ amount: "+116", unit: "http://www.wikidata.org/entity/Q7727" }, "quantity")],
    P161: [claim({ id: "Q229048" }), claim({ id: "Q295964" })],
    P18: [claim("Arrival Poster.jpg", "string")],
  },
};

function wikidata(requests: string[]) {
  return async (input: string) => {
    requests.push(input);
    const url = new URL(input);
    if (url.searchParams.get("list") === "search") return json({ query: { search: [{ title: "Q20022969" }] } });
    const ids = url.searchParams.get("ids") ?? "";
    if (ids === "Q20022969") return json({ entities: { Q20022969: arrival } });
    return json({ entities: {
      Q3166025: { id: "Q3166025", labels: { en: { value: "Denis Villeneuve" } } },
      Q229048: { id: "Q229048", labels: { en: { value: "Amy Adams" } } },
      Q295964: { id: "Q295964", labels: { en: { value: "Jeremy Renner" } } },
    } });
  };
}

describe("work lookup", () => {
  it("finds a film on Wikidata with its director, year, running time, cast and image", async () => {
    const requests: string[] = [];
    const result = await searchWorkCatalog("film", "  arrival ", { fetch: wikidata(requests), sleep: noWait });
    expect(result).toEqual({ source: "wikidata", items: [{
      provider: "wikidata", providerId: "Q20022969", medium: "film", title: "Arrival", authors: ["Denis Villeneuve"],
      releaseYear: 2016, durationSeconds: 6960, cast: ["Amy Adams", "Jeremy Renner"],
      coverUrl: wikimediaImageUrl("Arrival Poster.jpg"),
    }] });
    // Only the typed title goes out, narrowed to films, to Wikidata's own API.
    expect(requests.every((request) => request.startsWith("https://www.wikidata.org/w/api.php?"))).toBe(true);
    expect(new URL(requests[0]!).searchParams.get("srsearch")).toBe("arrival haswbstatement:P31=Q11424|P31=Q24869|P31=Q506240|P31=Q202866|P31=Q29168811");
    // Titles stored once for every language ("mul"), like the Spider-Verse films, resolve as English.
    expect(requests.slice(1).every((request) => new URL(request).searchParams.get("languagefallback") === "1")).toBe(true);
  });

  it("finds a show's TVmaze ID, so its episodes can be listed", async () => {
    const show = { id: "Q1", labels: { en: { value: "Mushishi" } }, claims: { P31: [claim({ id: "Q63952888" })], P8600: [claim("3521", "string")] } };
    const fetch = async (input: string) => new URL(input).searchParams.get("list") === "search"
      ? json({ query: { search: [{ title: "Q1" }] } }) : json({ entities: { Q1: show } });
    expect((await searchWorkCatalog("show", "Mushishi", { fetch, sleep: noWait })).items[0]).toMatchObject({ title: "Mushishi", tvmazeId: 3521 });
    // Films have no TVmaze listing, and a malformed ID is ignored.
    const film = { ...show, claims: { ...show.claims, P8600: [claim("not-a-number", "string")] } };
    const odd = async (input: string) => new URL(input).searchParams.get("list") === "search"
      ? json({ query: { search: [{ title: "Q1" }] } }) : json({ entities: { Q1: film } });
    expect((await searchWorkCatalog("show", "Mushishi", { fetch: odd, sleep: noWait })).items[0]).not.toHaveProperty("tvmazeId");
  });

  it("hashes file names as MD5 does, for Wikimedia's upload paths", () => {
    expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5Hex("The quick brown fox jumps over the lazy dog")).toBe("9e107d9d372bb6826bd81d3542a419d6");
    expect(md5Hex("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).toBe("57edf4a22be3c955ac49da2e2107b67a");
    // Non-ASCII names hash their UTF-8 bytes, across more than one block.
    expect(md5Hex("é".repeat(40))).toBe("639258863c18c505cc2183a5e4b63394");
    expect(md5Hex("Arrival_Poster.jpg")).toBe("1857392ff93d26594c6650293fe522ee");
  });

  it("builds image addresses on Wikimedia's upload host only", () => {
    expect(wikimediaImageUrl("Arrival Poster.jpg")).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/Arrival_Poster\.jpg\/500px-Arrival_Poster\.jpg$/u);
    expect(wikimediaImageUrl("../../etc/passwd")).toBeUndefined();
    expect(wikimediaImageUrl("x".repeat(300))).toBeUndefined();
  });

  it("drops what it can't trust and says when Wikidata is unavailable", async () => {
    const broken = { ...arrival, labels: {}, claims: { ...arrival.claims, P577: [claim({ time: "not a date" }, "time")], P2047: [claim({ amount: "+9", unit: "http://www.wikidata.org/entity/Q1" }, "quantity")] } };
    const odd = async (input: string) => new URL(input).searchParams.get("list") === "search"
      ? json({ query: { search: [{ title: "Q20022969" }, { title: "not-an-id" }] } })
      : json({ entities: { Q20022969: broken } });
    // A record with no title is left out; an unknown unit or a malformed date is simply not used.
    expect(await searchWorkCatalog("film", "arrival", { fetch: odd, sleep: noWait })).toEqual({ source: "wikidata", items: [] });
    await expect(searchWorkCatalog("film", "arrival", { fetch: async () => json({}, 503), sleep: noWait })).rejects.toThrow(/unavailable/u);
    await expect(searchWorkCatalog("book" as "film", "arrival", { fetch: wikidata([]) })).rejects.toThrow();
  });
});
