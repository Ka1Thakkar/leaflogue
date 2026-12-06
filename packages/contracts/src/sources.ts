import type { EntityId } from "./index";
import type { WorkId } from "./works";

/**
 * What the side panel's first tab shows for a work. Each medium's adapter
 * names one, so the panel never switches on the medium itself.
 */
export type WorkSourceView = "reader" | "lyrics" | "tracks" | "transcript" | "episodes" | "references";

/** The views whose source is text the reader imports or pastes: one per work. */
export type TextSourceKind = Extract<WorkSourceView, "lyrics" | "transcript">;

/** File and paste formats a text source can come from. `txt` is untimed. */
export const SOURCE_FORMATS = Object.freeze(["lrc", "srt", "vtt", "txt"] as const);
export type SourceFormat = typeof SOURCE_FORMATS[number];

/** Bounds shared by the parser, the trusted process and storage. */
export const SOURCE_LIMITS = Object.freeze({
  /** A feature film's subtitles run to a few thousand cues. */
  cues: 20_000,
  cueText: 2_000,
  speaker: 200,
  /** Pasted text or a chosen file, before parsing. */
  inputBytes: 5 * 1024 * 1024,
  name: 255,
});

/**
 * One line of lyrics or one subtitle. `start` and `end` are seconds from the
 * beginning; an untimed source (plain text) has neither.
 */
export interface SourceCue {
  readonly start?: number;
  readonly end?: number;
  readonly text: string;
  /** Who says it, from a WebVTT voice tag. */
  readonly speaker?: string;
}

/** The lyrics or transcript kept for one work, on this device only. */
export interface WorkSource {
  readonly workId: WorkId;
  readonly kind: TextSourceKind;
  readonly format: SourceFormat;
  /** The file it came from, when it came from one. */
  readonly name?: string;
  /** True when every cue has a start time, so a quote's timestamp can find its cue. */
  readonly timed: boolean;
  readonly cues: readonly SourceCue[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

/** A parsed source ready to store. `expectedRevision` is null for a work that has none yet. */
export interface SaveWorkSource {
  readonly workId: WorkId;
  readonly format: SourceFormat;
  readonly name?: string;
  readonly cues: readonly SourceCue[];
  readonly expectedRevision: number | null;
}

/** Pasted lyrics or a pasted transcript; the trusted process parses it. */
export interface SaveWorkSourceText {
  readonly workId: WorkId;
  readonly text: string;
  readonly expectedRevision: number | null;
}

export interface RemoveWorkSource {
  readonly workId: WorkId;
  readonly expectedRevision: number;
}

export type WorkReferenceId = EntityId<"work-reference">;

/** A page the reader keeps beside a work, like a game's wiki page or script. */
export interface WorkReference {
  readonly id: WorkReferenceId;
  readonly workId: WorkId;
  readonly title: string;
  /** Always https, so it opens through the same confirmed link flow as every other link. */
  readonly url: string;
  readonly createdAt: number;
}

export interface NewWorkReference {
  readonly workId: WorkId;
  readonly title: string;
  readonly url: string;
}

export interface RemoveWorkReference {
  readonly id: WorkReferenceId;
  readonly workId: WorkId;
}

/** Local-only sources beside a work. Not synced: lyrics and subtitles stay on the device they came from. */
export interface WorkSourceRepository {
  getWorkSource(workId: WorkId): WorkSource | undefined;
  saveWorkSource(input: SaveWorkSource): WorkSource;
  removeWorkSource(input: RemoveWorkSource): void;
  listWorkReferences(workId: WorkId): readonly WorkReference[];
  addWorkReference(input: NewWorkReference): WorkReference;
  removeWorkReference(input: RemoveWorkReference): void;
}
