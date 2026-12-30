import type { BookContents, BookId, HighlightId, Note } from "@leaflogue/contracts";
import { getWorkAdapter, normalizeQuoteLocation } from "@leaflogue/domain";
import { mapNote, type HighlightRow, type NoteRow } from "./rows";
import { groupBy, type Prepare } from "./sqlite-utils";

export type Annotations = Omit<BookContents, "book">;

const highlightsOf = (work: string) =>
  `SELECT id, book_id, text, colour, source_location, source_created_at, location_json,
          created_at, updated_at, revision
   FROM highlights
   WHERE ${work} archived = 0 AND deleted = 0
   ORDER BY COALESCE(source_created_at, created_at), created_at, id`;
const notesOf = (work: string) =>
  `SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision
   FROM notes WHERE ${work} deleted = 0
   ORDER BY created_at, id`;

/** One annotation read for book and multimedia pages, preserving note grouping and ordering. */
export function readAnnotations(prepare: Prepare, id: BookId, medium: string): Annotations {
  return annotations(
    medium,
    prepare(highlightsOf("book_id = ? AND")).all(id) as unknown as HighlightRow[],
    prepare(notesOf("book_id = ? AND")).all(id) as unknown as NoteRow[],
  );
}

/** Every work's annotations in two queries, each as `readAnnotations` gives them. */
export function readAllAnnotations(prepare: Prepare): (id: string, medium: string) => Annotations {
  const highlights = groupBy(prepare(highlightsOf("")).iterate() as unknown as Iterable<HighlightRow>, (row) => row.book_id);
  const notes = groupBy(prepare(notesOf("")).iterate() as unknown as Iterable<NoteRow>, (row) => row.book_id);
  return (id, medium) => annotations(medium, highlights.get(id) ?? [], notes.get(id) ?? []);
}

function annotations(medium: string, highlightRows: readonly HighlightRow[], noteRows: readonly NoteRow[]): Annotations {
  const policy = getWorkAdapter(medium);
  const notesByHighlight = new Map<string, Note[]>();
  const standaloneNotes: Note[] = [];
  for (const note of noteRows.map(mapNote)) {
    if (!note.highlightId) {
      standaloneNotes.push(note);
      continue;
    }
    const attached = notesByHighlight.get(note.highlightId) ?? [];
    attached.push(note);
    notesByHighlight.set(note.highlightId, attached);
  }
  return {
    highlights: highlightRows.map((row) => ({
      id: row.id as HighlightId,
      bookId: row.book_id as BookId,
      text: row.text,
      ...(row.location_json ? { location: normalizeQuoteLocation(policy.medium, JSON.parse(row.location_json)) } : {}),
      ...(row.source_location ? { sourceLocation: row.source_location } : {}),
      ...(row.colour ? { colour: row.colour } : {}),
      ...(row.source_created_at !== null ? { sourceCreatedAt: row.source_created_at } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      revision: row.revision,
      notes: notesByHighlight.get(row.id) ?? [],
    })),
    standaloneNotes,
  };
}
