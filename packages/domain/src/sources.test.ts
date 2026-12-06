import { describe, expect, it } from "vitest";
import type { SourceCue } from "@leaflogue/contracts";
import { detectSourceFormat, findSourceCue, getWorkAdapter, isTimedSource, normalizeSourceCues, normalizeWorkReference, parseLrc, parsePlainText, parseSource, parseSrt, parseVtt, quoteFromCues } from "./index";

describe("LRC lyrics", () => {
  it("reads a colon before the hundredths as the fraction, since LRC has no hours", () => {
    expect(parseLrc("[00:12:34]Hello").map((cue) => cue.start)).toEqual([12.34]);
  });
  it("keeps each stamped line with its time, sorted, ending where the next begins", () => {
    const cues = parseLrc([
      "\uFEFF[ti:Pink + White]",
      "[ar:Frank Ocean]",
      "[00:21.40]That's the way everyday goes",
      "[00:12.00][01:30.5]Every time we're together",
      "",
      "[02:00.00]",
      "an unstamped note",
    ].join("\r\n"));
    expect(cues).toEqual([
      { start: 12, end: 21.4, text: "Every time we're together" },
      { start: 21.4, end: 90.5, text: "That's the way everyday goes" },
      { start: 90.5, text: "Every time we're together" },
    ]);
  });

  it("applies the file's offset and drops word-by-word stamps", () => {
    expect(parseLrc("[offset:+500]\n[00:10.00]<00:10.00>Hello <00:10.50>there")).toEqual([{ start: 9.5, text: "Hello there" }]);
    expect(parseLrc("[offset:-1000]\n[00:00.50]Early")).toEqual([{ start: 1.5, text: "Early" }]);
  });
});

describe("SubRip subtitles", () => {
  it("reads numbered blocks with hours, commas and several lines, stripping markup", () => {
    const cues = parseSrt([
      "1",
      "00:00:01,000 --> 00:00:03,500",
      "<i>Next time is next time.</i>",
      "",
      "2",
      "01:47:12,250 --> 01:47:15,000 X1:0 X2:10",
      "{\\an8}Now is now.",
      "Tom &amp; Jerry",
      "",
      "3",
      "not a timing line",
      "",
    ].join("\r\n"));
    expect(cues).toEqual([
      { start: 1, end: 3.5, text: "Next time is next time." },
      { start: 6432.25, end: 6435, text: "Now is now.\nTom & Jerry" },
    ]);
  });
});

describe("WebVTT subtitles", () => {
  it("skips the header, notes and styles, and keeps who speaks", () => {
    const cues = parseVtt([
      "WEBVTT - Perfect Days",
      "",
      "NOTE made by hand",
      "",
      "STYLE",
      "::cue { color: lime }",
      "",
      "intro",
      "00:01.000 --> 00:04.000 align:start",
      "<v Hirayama>Next time is next time.</v>",
      "",
      "01:00:00.000 --> 01:00:02.000",
      "<c.yellow>Now</c> is now.",
    ].join("\n"));
    expect(cues).toEqual([
      { start: 1, end: 4, text: "Next time is next time.", speaker: "Hirayama" },
      { start: 3600, end: 3602, text: "Now is now." },
    ]);
  });
});

describe("plain text and detection", () => {
  it("keeps every non-empty line, untimed", () => {
    expect(parsePlainText("First line\n\n  Second   line \n")).toEqual([{ text: "First line" }, { text: "Second line" }]);
  });

  it("chooses a format by extension, then by shape, within what the medium accepts", () => {
    const lyrics = getWorkAdapter("recording").source.formats;
    const transcript = getWorkAdapter("film").source.formats;
    expect(detectSourceFormat("anything", lyrics, "Song.LRC")).toBe("lrc");
    expect(detectSourceFormat("anything", transcript, "film.srt")).toBe("srt");
    // A subtitle file is not lyrics: a song falls back to plain text.
    expect(detectSourceFormat("1\n00:00:01,000 --> 00:00:02,000\nHi", lyrics, "film.srt")).toBe("txt");
    expect(detectSourceFormat("[00:12.00]Line", lyrics)).toBe("lrc");
    expect(detectSourceFormat("WEBVTT\n\n00:01.000 --> 00:02.000\nHi", transcript)).toBe("vtt");
    expect(detectSourceFormat("1\n00:00:01,000 --> 00:00:02,000\nHi", transcript)).toBe("srt");
    expect(detectSourceFormat("Just some words", transcript)).toBe("txt");
  });

  it("refuses a file with nothing to keep", () => {
    expect(() => parseSource("[ar:Nobody]\n", "lrc")).toThrow("No timed lines");
    expect(() => parseSource("\n \n", "txt")).toThrow("no text");
  });
});

describe("stored cues", () => {
  it("accept only bounded, consistently timed lines", () => {
    expect(normalizeSourceCues([{ start: 1.00049, end: 2, text: " Hi ", speaker: " Ana " }])).toEqual([{ start: 1, end: 2, text: "Hi", speaker: "Ana" }]);
    for (const bad of [[], [{ text: "" }], [{ text: "a", extra: 1 }], [{ start: -1, text: "a" }], [{ start: 2, end: 1, text: "a" }],
      [{ end: 1, text: "a" }], [{ start: 1, text: "a" }, { text: "b" }], [{ text: "x".repeat(2001) }], "lyrics"]) {
      expect(() => normalizeSourceCues(bad)).toThrow();
    }
    expect(isTimedSource([{ start: 0, text: "a" }])).toBe(true);
    expect(isTimedSource([{ text: "a" }])).toBe(false);
  });
});

describe("finding a quote's cue", () => {
  it("matches whole words, so a short cue never matches inside a longer word", () => {
    const cues: SourceCue[] = [{ text: "No." }, { text: "I know you were there" }];
    expect(findSourceCue(cues, { text: "I know you were there" })).toBe(1);
  });
  const timed: SourceCue[] = [{ start: 1, text: "Next time is next time." }, { start: 6432.5, text: "Now is now." }, { start: 6500, text: "Later." }];

  it("finds the line playing at a timestamp, to the whole second", () => {
    expect(findSourceCue(timed, { location: { version: 1, kind: "time", at: 6432 } })).toBe(1);
    expect(findSourceCue(timed, { location: { version: 1, kind: "time", at: 6499 } })).toBe(1);
    expect(findSourceCue(timed, { location: { version: 1, kind: "time", at: 0 }, text: "Later" })).toBe(2);
  });

  it("matches untimed lines by the quote's words, ignoring case and punctuation", () => {
    const untimed = [{ text: "Is this the real life?" }, { text: "Is this just fantasy?" }];
    expect(findSourceCue(untimed, { text: "is this just FANTASY\nCaught in a landslide" })).toBe(1);
    expect(findSourceCue(untimed, { location: { version: 1, kind: "time", at: 3 }, text: "real life" })).toBe(0);
    expect(findSourceCue(untimed, { text: "Nowhere in the song" })).toBeUndefined();
  });

  it("keeps a selection with its first line's whole-second start and speaker", () => {
    const cues: SourceCue[] = [{ start: 107.5, text: "Now is now.", speaker: "Hirayama" }];
    expect(quoteFromCues(cues, 0, " Now is now. ")).toEqual({ text: "Now is now.", location: { version: 1, kind: "time", at: 107, speaker: "Hirayama" } });
    expect(quoteFromCues([{ text: "Untimed" }], 0, "Untimed")).toEqual({ text: "Untimed" });
    // The kept position finds its way back to the same line.
    expect(findSourceCue(cues, quoteFromCues(cues, 0, "Now is now."))).toBe(0);
  });
});

it("names each medium's side panel view through its adapter", () => {
  expect((["book", "film", "show", "episode", "album", "recording", "game"] as const).map((medium) => getWorkAdapter(medium).source.label))
    .toEqual(["Reader", "Transcript", "Episodes", "Transcript", "Tracks", "Lyrics", "References"]);
});

it("keeps https reference links only, titled by the site when left blank", () => {
  expect(normalizeWorkReference({ url: " https://www.example.org/wiki/Hades " })).toEqual({ title: "example.org", url: "https://www.example.org/wiki/Hades" });
  expect(normalizeWorkReference({ title: "  The  wiki ", url: "https://example.org" })).toEqual({ title: "The wiki", url: "https://example.org/" });
  for (const url of ["", "http://example.org", "javascript:alert(1)", "https://user:pw@example.org", "not a url", 7]) {
    expect(() => normalizeWorkReference({ url })).toThrow();
  }
  expect(() => normalizeWorkReference({ title: "x".repeat(301), url: "https://example.org" })).toThrow();
});
