import type { BookContents, BookId, HighlightId, Note } from "@leaflogue/contracts";
import { getWorkAdapter, normalizeQuoteLocation } from "@leaflogue/domain";
import type { DatabaseSync } from "node:sqlite";
import { mapNote, type HighlightRow, type NoteRow } from "./rows";

/** One annotation read for book and multimedia pages, preserving note grouping and ordering. */
export function readAnnotations(database: DatabaseSync, id: BookId): Omit<BookContents, "book"> {
  const medium = database.prepare("SELECT medium FROM books WHERE id = ?").get(id) as { medium: string };
  const policy = getWorkAdapter(medium.medium);
  const highlightRows = database.prepare(
    `SELECT id, book_id, text, colour, source_location, source_created_at, location_json,
            created_at, updated_at, revision
     FROM highlights
     WHERE book_id = ? AND archived = 0 AND deleted = 0
     ORDER BY COALESCE(source_created_at, created_at), created_at, id`,
  ).all(id) as unknown as HighlightRow[];
  const notes = (database.prepare(
    `SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision
     FROM notes WHERE book_id = ? AND deleted = 0
     ORDER BY created_at, id`,
  ).all(id) as unknown as NoteRow[]).map(mapNote);
  const notesByHighlight = new Map<string, Note[]>();
  const standaloneNotes: Note[] = [];
  for (const note of notes) {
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
