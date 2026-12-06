import { describe, expect, it, vi } from "vitest";
import { CatalogUnavailableError } from "./http";
import { bestLyrics, fetchLrclibLyrics } from "./lrclib";
import { fetchMusicBrainzTracks, musicBrainzReleaseListings, musicBrainzTrackListings, validMusicBrainzId } from "./musicbrainz";
import { downloadOpenSubtitles, openSubtitleListings, searchOpenSubtitles } from "./opensubtitles";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noWait = async () => undefined;
const RELEASE = "fba5f8fe-c6c8-4511-8562-c9febf482674";

describe("LRCLIB lyrics", () => {
  const hits = [
    { trackName: "Bohemian Rhapsody", artistName: "Queen", duration: 300, plainLyrics: "Is this the real life?" },
    { trackName: "Bohemian Rhapsody (Live)", artistName: "Queen", duration: 355, syncedLyrics: "[00:00.05] Is this the real life?" },
    { trackName: "Bohemian Rhapsody", artistName: "Someone Else", duration: 355, syncedLyrics: "[00:01.00] A cover" },
    { trackName: "Bohemian Rhapsody", artistName: "Queen", instrumental: true, duration: 355 },
  ];

  it("prefers the song's own length, then timed lyrics, and never another artist's", () => {
    expect(bestLyrics(hits, { title: "Bohemian Rhapsody", artist: "Queen", durationSeconds: 355 })).toEqual({ text: "[00:00.05] Is this the real life?", timed: true, name: "Queen – Bohemian Rhapsody (Live) (LRCLIB)" });
    expect(bestLyrics(hits, { title: "Something", artist: "Queen" })).toBeUndefined();
    expect(() => bestLyrics({}, { title: "x" })).toThrow(CatalogUnavailableError);
  });

  it("sends only the song's title, artist and album, and asks again without an album LRCLIB names differently", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json([])).mockResolvedValueOnce(json(hits));
    await fetchLrclibLyrics({ title: "Bohemian Rhapsody", artist: "Queen", album: "Opera" }, { fetch, sleep: noWait });
    const [first, second] = fetch.mock.calls.map(([url]) => new URL(url as string));
    expect(first!.origin + first!.pathname).toBe("https://lrclib.net/api/search");
    expect(Object.fromEntries(first!.searchParams)).toEqual({ track_name: "Bohemian Rhapsody", artist_name: "Queen", album_name: "Opera" });
    expect(second!.searchParams.has("album_name")).toBe(false);
  });
});

describe("MusicBrainz albums", () => {
  it("lists releases with their editions, and their songs by disc and track", () => {
    expect(musicBrainzReleaseListings({ releases: [
      { id: RELEASE, title: "OK Computer", date: "1997-05-21", country: "GB", "track-count": 12, "artist-credit": [{ name: "Radiohead" }], media: [{ format: "CD" }] },
      { id: "not-an-id", title: "Bad" },
    ] })).toEqual([{ releaseId: RELEASE, title: "OK Computer", artist: "Radiohead", year: 1997, trackCount: 12, edition: "GB · CD" }]);
    expect(musicBrainzTrackListings({ media: [
      { position: 1, tracks: [{ position: 1, title: "Airbag", length: 284_000 }, { position: 0, title: "Bad place" }] },
      { position: 2, tracks: [{ position: 1, recording: { title: "Lull", length: 99_999_999_999 } }] },
    ] })).toEqual([{ disc: 1, position: 1, title: "Airbag", durationSeconds: 284 }, { disc: 2, position: 1, title: "Lull" }]);
  });

  it("asks only for the chosen release, and refuses anything that isn't a MusicBrainz ID", async () => {
    expect(validMusicBrainzId("../release")).toBe(false);
    await expect(fetchMusicBrainzTracks("../release")).rejects.toThrow("isn't one MusicBrainz lists");
    const fetch = vi.fn().mockResolvedValue(json({ media: [] }));
    await fetchMusicBrainzTracks(RELEASE, { fetch, sleep: noWait });
    expect(fetch.mock.calls[0]![0]).toBe(`https://musicbrainz.org/ws/2/release/${RELEASE}?inc=recordings&fmt=json`);
    expect((fetch.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ "User-Agent": expect.stringContaining("Leaflogue") });
  });
});

describe("OpenSubtitles", () => {
  const search = { data: [
    { attributes: { release: "Arrival.2016.1080p", language: "en", download_count: 10, files: [{ file_id: 2 }] } },
    { attributes: { release: "Arrival.2016.BluRay", language: "en", download_count: 900, hearing_impaired: true, files: [{ file_id: 1 }] } },
    { attributes: { release: "No file", files: [] } },
  ] };

  it("lists subtitles most downloaded first", () => {
    expect(openSubtitleListings(search)).toEqual([
      { fileId: 1, release: "Arrival.2016.BluRay", language: "en", downloads: 900, hearingImpaired: true },
      { fileId: 2, release: "Arrival.2016.1080p", language: "en", downloads: 10, hearingImpaired: false },
    ]);
  });

  it("searches an episode by its show, season and number with the reader's key", async () => {
    const fetch = vi.fn().mockResolvedValue(json(search));
    await searchOpenSubtitles("key-123", { title: "Mushishi", season: 1, episode: 2, language: "en" }, { fetch, sleep: noWait });
    const [url, init] = fetch.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://api.opensubtitles.com/api/v1/subtitles?episode_number=2&languages=en&query=mushishi&season_number=1&type=episode");
    expect(init.headers).toMatchObject({ "Api-Key": "key-123" });
  });

  it("says when the key is refused or the day's downloads are used up", async () => {
    await expect(searchOpenSubtitles("bad", { title: "Arrival", language: "en" }, { fetch: vi.fn().mockResolvedValue(json({}, 401)), sleep: noWait })).rejects.toThrow("didn't accept your API key");
    await expect(downloadOpenSubtitles("key", 1, { fetch: vi.fn().mockResolvedValue(json({}, 406)), sleep: noWait })).rejects.toThrow("download limit");
  });

  it("downloads only from OpenSubtitles' own hosts", async () => {
    const elsewhere = vi.fn().mockResolvedValueOnce(json({ link: "https://example.test/file.srt", file_name: "a.srt" }));
    await expect(downloadOpenSubtitles("key", 1, { fetch: elsewhere, sleep: noWait })).rejects.toThrow(CatalogUnavailableError);
    const own = vi.fn()
      .mockResolvedValueOnce(json({ link: "https://www.opensubtitles.com/download/abc/a.srt", file_name: "../a.srt" }))
      .mockResolvedValueOnce(new Response("1\n00:00:01,000 --> 00:00:02,000\nHello\n"));
    await expect(downloadOpenSubtitles("key", 1, { fetch: own, sleep: noWait })).resolves.toEqual({ text: "1\n00:00:01,000 --> 00:00:02,000\nHello\n", fileName: ".._a.srt" });
    expect((own.mock.calls[0]![1] as RequestInit)).toMatchObject({ method: "POST", body: JSON.stringify({ file_id: 1, sub_format: "srt" }) });
  });
});
