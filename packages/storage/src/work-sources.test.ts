import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSource } from "@leaflogue/domain";
import type { WorkId, WorkReferenceId } from "@leaflogue/contracts";
import { LocalLibrary } from "./index";

const SRT = "1\n00:00:01,000 --> 00:00:03,500\nNext time is next time.\n\n2\n01:47:12,000 --> 01:47:15,000\n<v Hirayama>Now is now.\n";

describe("work sources", () => {
  it("round-trips a timed transcript through a reopened library file, timestamps intact", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-sources-"));
    try {
      const path = join(directory, "library.sqlite");
      let filmId: WorkId;
      {
        using library = new LocalLibrary(path);
        const film = library.createWork({ medium: "film", title: "Perfect Days" });
        filmId = film.id;
        expect(library.getWorkSource(film.id)).toBeUndefined();
        const saved = library.saveWorkSource({ workId: film.id, format: "srt", name: "/Users/someone/Movies/Perfect Days.srt", cues: parseSource(SRT, "srt"), expectedRevision: null });
        expect(saved).toMatchObject({ workId: film.id, kind: "transcript", format: "srt", name: "Perfect Days.srt", timed: true, revision: 1 });
      }
      using reopened = new LocalLibrary(path);
      expect(reopened.getWorkSource(filmId)?.cues).toEqual([
        { start: 1, end: 3.5, text: "Next time is next time." },
        { start: 6432, end: 6435, text: "Now is now.", speaker: "Hirayama" },
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("replaces and removes a song's lyrics only at the revision it was read", () => {
    using library = new LocalLibrary(":memory:");
    const song = library.createWork({ medium: "recording", title: "Pink + White" });
    const first = library.saveWorkSource({ workId: song.id, format: "txt", cues: parseSource("That's the way everyday goes", "txt"), expectedRevision: null });
    expect(first).toMatchObject({ kind: "lyrics", timed: false, revision: 1 });
    expect(() => library.saveWorkSource({ workId: song.id, format: "txt", cues: [{ text: "again" }], expectedRevision: null })).toThrow("already has one");
    const second = library.saveWorkSource({ workId: song.id, format: "lrc", cues: parseSource("[00:12.00]Every time we're together", "lrc"), expectedRevision: 1 });
    expect(second).toMatchObject({ format: "lrc", timed: true, revision: 2, createdAt: first.createdAt });
    expect(() => library.saveWorkSource({ workId: song.id, format: "lrc", cues: second.cues, expectedRevision: 1 })).toThrow("changed elsewhere");
    expect(() => library.removeWorkSource({ workId: song.id, expectedRevision: 1 })).toThrow("changed elsewhere");
    library.removeWorkSource({ workId: song.id, expectedRevision: 2 });
    expect(library.getWorkSource(song.id)).toBeUndefined();
  });

  it("keeps each medium to its own kind of source and formats", () => {
    using library = new LocalLibrary(":memory:");
    const song = library.createWork({ medium: "recording", title: "Song" });
    const show = library.createWork({ medium: "show", title: "Show" });
    const book = library.createBook({ title: "Book", authors: [] });
    expect(() => library.saveWorkSource({ workId: song.id, format: "srt", cues: [{ start: 1, text: "a" }], expectedRevision: null })).toThrow("file type");
    expect(() => library.saveWorkSource({ workId: show.id, format: "txt", cues: [{ text: "a" }], expectedRevision: null })).toThrow("no lyrics or transcript");
    expect(() => library.saveWorkSource({ workId: book.id, format: "txt", cues: [{ text: "a" }], expectedRevision: null })).toThrow("no lyrics or transcript");
    expect(() => library.saveWorkSource({ workId: song.id, format: "txt", cues: [{ text: "" }], expectedRevision: null })).toThrow();
    expect(() => library.addWorkReference({ workId: song.id, title: "Wiki", url: "https://example.org" })).toThrow("no reference links");
  });

  it("leaves an archived work's sources as they are", () => {
    using library = new LocalLibrary(":memory:");
    const song = library.createWork({ medium: "recording", title: "Song" });
    library.setBookArchived({ id: song.id, archived: true, expectedRevision: song.revision });
    expect(() => library.saveWorkSource({ workId: song.id, format: "txt", cues: [{ text: "a" }], expectedRevision: null })).toThrow("Restore");
  });

  it("keeps a transcript unused while a film is something else, and shows it again when it changes back", () => {
    using library = new LocalLibrary(":memory:");
    const film = library.createWork({ medium: "film", title: "Film" });
    library.saveWorkSource({ workId: film.id, format: "txt", cues: [{ text: "Line" }], expectedRevision: null });
    const change = (medium: "film" | "game") => {
      const preview = library.previewWorkMediumChange(film.id, medium);
      library.changeWorkMedium({ id: film.id, medium, expectedRevision: library.getWork(film.id)!.revision, confirmationToken: preview.confirmationToken });
    };
    change("game");
    expect(library.getWorkSource(film.id)).toBeUndefined();
    change("film");
    expect(library.getWorkSource(film.id)?.cues).toEqual([{ text: "Line" }]);
  });

  it("keeps a game's https reference links in the order they were added, and drops them with the game", () => {
    using library = new LocalLibrary(":memory:");
    const game = library.createWork({ medium: "game", title: "Hades" });
    const wiki = library.addWorkReference({ workId: game.id, title: "", url: "https://hades.fandom.com/wiki/Zagreus" });
    const script = library.addWorkReference({ workId: game.id, title: "Script", url: "https://example.org/script" });
    expect(wiki).toMatchObject({ title: "hades.fandom.com", url: "https://hades.fandom.com/wiki/Zagreus" });
    expect(library.listWorkReferences(game.id).map(({ title }) => title)).toEqual(["hades.fandom.com", "Script"]);
    expect(() => library.addWorkReference({ workId: game.id, title: "Old", url: "http://example.org" })).toThrow("https");
    library.removeWorkReference({ id: script.id, workId: game.id });
    expect(() => library.removeWorkReference({ id: script.id, workId: game.id })).toThrow("already removed");
    expect(() => library.removeWorkReference({ id: "00000000-0000-4000-8000-000000000000" as WorkReferenceId, workId: game.id })).toThrow();
    const archived = library.setBookArchived({ id: game.id, archived: true, expectedRevision: library.getWork(game.id)!.revision });
    library.deleteBook({ id: game.id, expectedRevision: archived.revision });
    expect(library.listWorkReferences(game.id)).toEqual([]);
  });
});
