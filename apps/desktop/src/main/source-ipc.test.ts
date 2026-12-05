import { describe, expect, it } from "vitest";
import { getWorkAdapter } from "@leaflogue/domain";
import { sourceFromText, validateNewWorkReference, validateRemoveWorkReference, validateRemoveWorkSource, validateSaveWorkSourceText, validateSourceRevision, validateSourceWorkId } from "./source-ipc";

const ID = "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41";

describe("source requests from the renderer", () => {
  it("accepts a work id and a revision, null only for a first source", () => {
    expect(validateSourceWorkId(ID)).toBe(ID);
    expect(validateSourceRevision(null)).toBeNull();
    expect(validateSourceRevision(2)).toBe(2);
    for (const bad of [undefined, 0, -1, 1.5, "1"]) expect(() => validateSourceRevision(bad)).toThrow();
    for (const bad of [undefined, "nope", 7, `${ID}/..`]) expect(() => validateSourceWorkId(bad)).toThrow();
  });

  it("bounds pasted text and refuses unknown fields", () => {
    expect(validateSaveWorkSourceText({ workId: ID, text: "Line", expectedRevision: null })).toEqual({ workId: ID, text: "Line", expectedRevision: null });
    expect(() => validateSaveWorkSourceText({ workId: ID, text: "x".repeat(5 * 1024 * 1024 + 1), expectedRevision: null })).toThrow("too long");
    expect(() => validateSaveWorkSourceText({ workId: ID, text: "Line", expectedRevision: null, path: "/etc/passwd" })).toThrow();
    expect(() => validateSaveWorkSourceText({ workId: ID, text: 3, expectedRevision: null })).toThrow();
    expect(() => validateRemoveWorkSource({ workId: ID, expectedRevision: null })).toThrow();
    expect(validateRemoveWorkSource({ workId: ID, expectedRevision: 4 })).toEqual({ workId: ID, expectedRevision: 4 });
  });

  it("checks reference requests' shape; storage decides what a link may be", () => {
    expect(validateNewWorkReference({ workId: ID, url: "https://example.org" })).toEqual({ workId: ID, title: "", url: "https://example.org" });
    expect(() => validateNewWorkReference({ workId: ID, url: 1 })).toThrow();
    expect(() => validateNewWorkReference({ workId: ID, url: "https://example.org", script: "x" })).toThrow();
    expect(validateRemoveWorkReference({ id: ID, workId: ID })).toEqual({ id: ID, workId: ID });
    expect(() => validateRemoveWorkReference({ id: "x", workId: ID })).toThrow();
  });

  it("reads a file or a paste in the format the medium accepts, keeping times", () => {
    const lyrics = getWorkAdapter("recording").source.formats;
    const film = getWorkAdapter("film").source.formats;
    expect(sourceFromText({ workId: ID as never, text: "[00:12.00]Line", expectedRevision: null }, lyrics))
      .toEqual({ workId: ID, format: "lrc", cues: [{ start: 12, text: "Line" }], expectedRevision: null });
    expect(sourceFromText({ workId: ID as never, text: "WEBVTT\n\n00:01.000 --> 00:02.000\nHi", expectedRevision: 3, fileName: "film.vtt" }, film))
      .toMatchObject({ format: "vtt", name: "film.vtt", cues: [{ start: 1, end: 2, text: "Hi" }] });
    expect(() => sourceFromText({ workId: ID as never, text: "Line", expectedRevision: null }, getWorkAdapter("show").source.formats)).toThrow("no lyrics or transcript");
  });
});
