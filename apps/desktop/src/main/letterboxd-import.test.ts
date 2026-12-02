import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ImportPreview } from "@leaflogue/contracts";
import { importedDocument } from "@leaflogue/domain";
import { LocalLibrary } from "@leaflogue/storage";
import { parseLetterboxdArchive } from "./letterboxd-archive";
import { zip } from "./zip.test-support";

const FIXTURES = fileURLToPath(new URL("../../../../packages/importers/src/fixtures/letterboxd/", import.meta.url));

/** The synthetic export folder as a ZIP, optionally inside one top folder as a hand-zipped export would be. */
function exportZip(folder = ""): Buffer {
  const files: Record<string, string> = {};
  const walk = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[`${folder}${relative(FIXTURES, path).split("\\").join("/")}`] = readFileSync(path, "utf8");
    }
  };
  walk(FIXTURES);
  return zip(files);
}

function commit(library: LocalLibrary, preview: ImportPreview, sourceId: string, includeOptIn = false) {
  const document = importedDocument(preview.document, includeOptIn);
  const bookSelections = library.reviewImportBooks(document, "letterboxd")
    .filter((match) => match.confident && match.candidates.length === 1)
    .map((match) => ({ providerRecordId: match.providerRecordId, bookId: match.candidates[0]!.bookId }));
  return library.importDocument({ document, warnings: preview.warnings, bookSelections, provider: "letterboxd", source: { id: sourceId, name: "My Letterboxd" }, fileName: "letterboxd.zip" });
}

describe("Letterboxd import", () => {
  it("reads only the export's film lists from the ZIP, at its top level or inside one folder", async () => {
    for (const folder of ["", "letterboxd-someone-2026-12-01-10-00-utc/"]) {
      const preview = await parseLetterboxdArchive(exportZip(folder));
      expect(preview.document.books.map(({ title }) => title).sort()).toEqual(["Glass Orchard", "Northbound", "Paper Harbour", "Saltwater Hymn", "The Lantern Keeper"]);
      expect(preview.warnings[0]?.message).toContain("lists");
    }
  });

  it("writes reviewed films and the watchlist by default, and logged films only when asked", async () => {
    const preview = await parseLetterboxdArchive(exportZip());
    const library = new LocalLibrary(":memory:");
    try {
      expect(commit(library, preview, randomUUID())).toMatchObject({ booksCreated: 2, notesCreated: 2 });
      const films = library.listWorks({ medium: "film" }).items;
      expect(films.map(({ title, status }) => [title, status]).sort()).toEqual([["Saltwater Hymn", "unread"], ["The Lantern Keeper", "finished"]]);
      const keeper = films.find(({ title }) => title === "The Lantern Keeper")!;
      expect(keeper).toMatchObject({ releaseYear: 2019, completedOn: "2024-06-09" });
      expect(library.getWorkContents(keeper.id)!.standaloneNotes.map(({ markdown }) => markdown.split("\n")[0]).sort()).toEqual(["★★★★½", "★★★★★"]);

      const library2 = new LocalLibrary(":memory:");
      try {
        expect(commit(library2, preview, randomUUID(), true)).toMatchObject({ booksCreated: 5, notesCreated: 3 });
        const harbour = library2.listWorks({ medium: "film" }).items.find(({ title }) => title === "Paper Harbour")!;
        expect(library2.getWorkContents(harbour.id)!.standaloneNotes.map(({ markdown }) => markdown)).toEqual(["★★★"]);
      } finally { library2.close(); }
    } finally {
      library.close();
    }
  });

  it("adds nothing when the same export is imported again, and updates an edited review in place", async () => {
    const preview = await parseLetterboxdArchive(exportZip());
    const library = new LocalLibrary(":memory:");
    const sourceId = randomUUID();
    try {
      commit(library, preview, sourceId, true);
      expect(commit(library, preview, sourceId, true)).toMatchObject({ booksCreated: 0, booksReused: 5, notesCreated: 0, annotationsUpdated: 0 });
      // A second source finds the same films by title and year and adopts the same reflections.
      expect(commit(library, preview, randomUUID(), true)).toMatchObject({ booksCreated: 0, notesCreated: 0 });
      const edited = { ...preview, document: { ...preview.document, annotations: preview.document.annotations.map((annotation) =>
        annotation.note?.includes("warmer") ? { ...annotation, note: annotation.note.replace("warmer", "kinder") } : annotation) } };
      expect(commit(library, edited, sourceId, true)).toMatchObject({ booksCreated: 0, annotationsUpdated: 1 });
      expect(library.listWorks({ medium: "film" }).items).toHaveLength(5);
    } finally {
      library.close();
    }
  });

  it("offers a film already in the library by title and year, and only offers a same-titled one from another year", async () => {
    const preview = await parseLetterboxdArchive(exportZip());
    const library = new LocalLibrary(":memory:");
    try {
      const mine = library.createWork({ medium: "film", title: "The Lantern Keeper", releaseYear: 2019 });
      const remake = library.createWork({ medium: "film", title: "Northbound", releaseYear: 2020 });
      const matches = library.reviewImportBooks(importedDocument(preview.document, true), "letterboxd");
      const keeper = matches.find(({ candidates }) => candidates.some(({ bookId }) => bookId === mine.id));
      expect(keeper).toMatchObject({ confident: true });
      expect(matches.some(({ candidates }) => candidates.some(({ bookId }) => bookId === remake.id))).toBe(false);

      commit(library, preview, randomUUID());
      expect(library.listWorks({ medium: "film" }).items.filter(({ title }) => title === "The Lantern Keeper")).toHaveLength(1);
      expect(library.getWorkContents(mine.id)!.standaloneNotes).toHaveLength(2);
    } finally {
      library.close();
    }
  });
});
