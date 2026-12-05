import { SOURCE_FORMATS, SOURCE_LIMITS, type QuoteLocation, type SourceCue, type SourceFormat, type TextSourceKind, type WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter } from "./works";

/**
 * Lyrics and transcripts: parsing the files people already have (.lrc, .srt,
 * .vtt, plain text), validating what storage keeps, and finding the cue a
 * quote came from. Pure functions, so the trusted process, storage and the
 * renderer all agree on one reading of a file.
 */

/** The text source a medium keeps beside its works (lyrics or a transcript), if its side panel shows one. */
export function textSourceKind(medium: WorkMedium): TextSourceKind | undefined {
  const { view } = getWorkAdapter(medium).source;
  return view === "lyrics" || view === "transcript" ? view : undefined;
}

/** "01:02.50", "1:02:03,500", "00:01:02.500": a clock time in seconds, or undefined. */
function clockSeconds(value: string): number | undefined {
  const match = /^(?:(\d+):)?(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/u.exec(value.trim());
  if (!match) return undefined;
  const [, hours = "0", minutes = "0", seconds = "0", fraction = ""] = match;
  if (Number(seconds) >= 60) return undefined;
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + (fraction ? Number(fraction.padEnd(3, "0")) / 1000 : 0);
  return Number.isFinite(total) ? roundMillis(total) : undefined;
}

/**
 * An LRC stamp, `mm:ss.xx` or `mm:ss:xx`: LRC has no hours, so a second colon
 * starts the fraction, which `clockSeconds` would read as hours instead.
 */
function lrcSeconds(value: string): number | undefined {
  const match = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/u.exec(value.trim());
  if (!match) return undefined;
  const [, minutes = "0", seconds = "0", fraction = ""] = match;
  if (Number(seconds) >= 60) return undefined;
  return roundMillis(Number(minutes) * 60 + Number(seconds) + (fraction ? Number(fraction.padEnd(3, "0")) / 1000 : 0));
}

/** Times are kept to the millisecond, which every format here can express exactly. */
const roundMillis = (seconds: number) => Math.round(seconds * 1000) / 1000;

const ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&quot;": "\"", "&#39;": "'", "&lrm;": "", "&rlm;": "" };

/** Subtitle markup is presentation, not words: drop tags and positioning, decode the common entities. */
function plainCueText(value: string): string {
  return value
    .replace(/\{\\[^}]*\}/gu, "")
    .replace(/<[^>]*>/gu, "")
    .replace(/&(?:amp|lt|gt|nbsp|quot|#39|lrm|rlm);/gu, (entity) => ENTITIES[entity] ?? entity)
    .split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
}

/** Line endings and a byte-order mark differ between editors; parsing sees neither. */
const lines = (text: string) => text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");

/**
 * LRC lyrics: `[mm:ss.xx]` before each line, several stamps for a repeated
 * line, an optional `[offset:±ms]`, and word-by-word `<mm:ss.xx>` stamps that
 * are dropped. Metadata tags (`[ar:…]`) and unstamped lines are skipped.
 */
export function parseLrc(text: string): SourceCue[] {
  let offset = 0;
  const cues: SourceCue[] = [];
  for (const line of lines(text).split("\n")) {
    const offsetTag = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/iu.exec(line);
    if (offsetTag) { offset = Number(offsetTag[1]) / 1000; continue; }
    const stamps: number[] = [];
    let rest = line.trim();
    for (let stamp = /^\[([^\]]+)\]/u.exec(rest); stamp; stamp = /^\[([^\]]+)\]/u.exec(rest)) {
      const at = lrcSeconds(stamp[1]!);
      if (at === undefined) break;
      stamps.push(at);
      rest = rest.slice(stamp[0].length);
    }
    const words = rest.replace(/<\d+:\d+(?:[.:]\d+)?>/gu, "").replace(/\s+/gu, " ").trim();
    if (stamps.length === 0 || !words) continue;
    // A positive offset plays the lyrics earlier, as players apply it.
    for (const at of stamps) cues.push({ start: roundMillis(Math.max(0, at - offset)), text: words });
  }
  return withEnds(cues.sort((left, right) => left.start! - right.start!));
}

/** Each LRC line lasts until the next one starts. */
function withEnds(cues: SourceCue[]): SourceCue[] {
  return cues.map((cue, index) => {
    const next = cues[index + 1]?.start;
    return next !== undefined && next > cue.start! ? { ...cue, end: next } : cue;
  });
}

const TIMING = /^\s*(\S+)\s+-->\s+(\S+)/u;

/** One subtitle block: its timing line, then its words. Identifiers and cue settings are ignored. */
function timedBlock(block: string): SourceCue | undefined {
  const rows = block.split("\n");
  const at = rows.findIndex((row) => TIMING.test(row));
  if (at < 0 || at > 1) return undefined;
  const [, from = "", to = ""] = TIMING.exec(rows[at]!)!;
  const start = clockSeconds(from);
  const end = clockSeconds(to);
  if (start === undefined) return undefined;
  const raw = rows.slice(at + 1).join("\n");
  // A WebVTT voice tag names who speaks: <v Hirayama>…
  const speaker = /<v(?:\.[^\s>]*)?\s+([^>]+)>/u.exec(raw)?.[1]?.trim();
  const words = plainCueText(raw);
  if (!words) return undefined;
  return { start, ...(end !== undefined && end > start ? { end } : {}), text: words, ...(speaker ? { speaker: speaker.slice(0, SOURCE_LIMITS.speaker) } : {}) };
}

const blocks = (text: string) => lines(text).split(/\n[ \t]*\n/u).map((block) => block.trim()).filter(Boolean);

/** SubRip subtitles: numbered blocks with `00:01:02,500 --> 00:01:05,000`. */
export function parseSrt(text: string): SourceCue[] {
  return blocks(text).flatMap((block) => timedBlock(block) ?? []);
}

/** WebVTT subtitles: a `WEBVTT` header, then cues; NOTE, STYLE and REGION blocks are skipped. */
export function parseVtt(text: string): SourceCue[] {
  return blocks(text)
    .filter((block, index) => !(index === 0 && /^WEBVTT/u.test(block)) && !/^(?:NOTE|STYLE|REGION)(?:\s|$)/u.test(block))
    .flatMap((block) => timedBlock(block) ?? []);
}

/** Plain lyrics or a transcript: each non-empty line is a cue, with no times. */
export function parsePlainText(text: string): SourceCue[] {
  return lines(text).split("\n").map((line) => line.replace(/\s+/gu, " ").trim()).filter(Boolean).map((line) => ({ text: line }));
}

const PARSERS: Readonly<Record<SourceFormat, (text: string) => SourceCue[]>> = { lrc: parseLrc, srt: parseSrt, vtt: parseVtt, txt: parsePlainText };

/**
 * The format a file or a paste is in. A file's extension decides when the
 * medium accepts it; otherwise the text's shape does, and plain text is the
 * fallback every medium accepts.
 */
export function detectSourceFormat(text: string, accepted: readonly SourceFormat[], fileName?: string): SourceFormat {
  const extension = fileName?.toLowerCase().match(/\.([a-z0-9]+)$/u)?.[1];
  const byName = SOURCE_FORMATS.find((format) => format === extension);
  if (byName && accepted.includes(byName)) return byName;
  const body = lines(text).trimStart();
  const shaped: readonly [SourceFormat, boolean][] = [
    ["vtt", /^WEBVTT/u.test(body)],
    ["srt", /^\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s+-->/mu.test(body)],
    ["lrc", /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/mu.test(body)],
  ];
  return shaped.find(([format, matches]) => matches && accepted.includes(format))?.[0] ?? "txt";
}

/** Parse text in a known format into cues storage will accept, or say plainly why not. */
export function parseSource(text: string, format: SourceFormat): SourceCue[] {
  const cues = PARSERS[format](text);
  if (cues.length === 0) throw new Error(format === "txt" ? "There's no text to keep" : "No timed lines were found in this file");
  return normalizeSourceCues(cues);
}

/** The bounded, canonical cue list storage keeps. Throws on anything it would not. */
export function normalizeSourceCues(input: unknown): SourceCue[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error("A source needs at least one line");
  if (input.length > SOURCE_LIMITS.cues) throw new Error("This source has too many lines to keep");
  const cues = input.map((value: unknown): SourceCue => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Source line is invalid");
    const cue = value as Record<string, unknown>;
    if (Object.keys(cue).some((key) => !["start", "end", "text", "speaker"].includes(key))) throw new Error("Source line has unsupported fields");
    if (typeof cue.text !== "string") throw new Error("Source line is invalid");
    const text = cue.text.normalize("NFC").trim();
    if (!text || text.length > SOURCE_LIMITS.cueText) throw new Error("Source line is empty or too long");
    const time = (key: "start" | "end") => {
      const raw = cue[key];
      if (raw === undefined) return undefined;
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 7 * 24 * 3600) throw new Error("Source time is invalid");
      return roundMillis(raw);
    };
    const start = time("start");
    const end = time("end");
    if (end !== undefined && (start === undefined || end <= start)) throw new Error("Source time is invalid");
    if (cue.speaker !== undefined && (typeof cue.speaker !== "string" || cue.speaker.length > SOURCE_LIMITS.speaker)) throw new Error("Source speaker is invalid");
    const speaker = typeof cue.speaker === "string" ? cue.speaker.normalize("NFC").trim() : "";
    return { ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}), text, ...(speaker ? { speaker } : {}) };
  });
  const timed = cues.filter((cue) => cue.start !== undefined).length;
  if (timed !== 0 && timed !== cues.length) throw new Error("Every line needs a time, or none do");
  return cues;
}

/** A source is timed when every line has a start: then timestamps can find their line. */
export const isTimedSource = (cues: readonly SourceCue[]) => cues.length > 0 && cues.every((cue) => cue.start !== undefined);

/** Case, punctuation and spacing differ between a kept quote and its source line. */
function comparable(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/gu, " ").trim();
}

/**
 * The cue a quote came from. A timestamp finds the line playing at that
 * moment (quotes keep whole seconds, so a line starting at 107.5s is found
 * at 1:47); otherwise the quote's first line is matched against the words.
 */
export function findSourceCue(cues: readonly SourceCue[], quote: { readonly location?: QuoteLocation | undefined; readonly text?: string }): number | undefined {
  if (quote.location?.kind === "time" && quote.location.at !== undefined && isTimedSource(cues)) {
    const at = quote.location.at;
    let found: number | undefined;
    for (const [index, cue] of cues.entries()) {
      if (Math.floor(cue.start!) <= at) found = index;
      else break;
    }
    if (found !== undefined) return found;
  }
  const first = comparable(quote.text?.split("\n").find((line) => line.trim()) ?? "");
  if (!first) return undefined;
  // Whole words only, so a short cue such as "No." never matches inside "know";
  // a quote may hold a whole cue only when that cue is more than a word or two.
  const padded = ` ${first} `;
  const index = cues.findIndex((cue) => {
    const words = comparable(cue.text);
    if (!words) return false;
    return ` ${words} `.includes(padded) || (words.split(" ").length >= 3 && padded.includes(` ${words} `));
  });
  return index >= 0 ? index : undefined;
}

/**
 * The text and position to keep from a selection across one or more cues:
 * the first cue's start, so the quote opens back at the moment it began.
 */
export function quoteFromCues(cues: readonly SourceCue[], first: number, text: string): { readonly text: string; readonly location?: QuoteLocation } {
  const cue = cues[first];
  const start = cue?.start;
  return {
    text: text.trim(),
    ...(start !== undefined ? { location: { version: 1, kind: "time", at: Math.floor(start), ...(cue?.speaker ? { speaker: cue.speaker } : {}) } } : {}),
  };
}

const MAX_REFERENCE_TITLE = 300;
const MAX_REFERENCE_URL = 2_048;

/**
 * A reference link as storage keeps it: https only (the one kind of link the
 * app opens, after asking), no embedded sign-in, and a title that defaults
 * to the site's name when left blank.
 */
export function normalizeWorkReference(input: { readonly title?: unknown; readonly url?: unknown }): { readonly title: string; readonly url: string } {
  if (typeof input.url !== "string" || !input.url.trim() || input.url.length > MAX_REFERENCE_URL) throw new Error("Add the page's web address");
  let url: URL;
  try { url = new URL(input.url.trim()); } catch { throw new Error("That doesn't look like a web address"); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw new Error("Only https:// links can be kept");
  if (input.title !== undefined && typeof input.title !== "string") throw new Error("Reference title is invalid");
  const title = (input.title ?? "").normalize("NFC").replace(/\s+/gu, " ").trim() || url.hostname.replace(/^www\./u, "");
  if (title.length > MAX_REFERENCE_TITLE) throw new Error("That title is too long");
  return { title, url: url.href };
}
