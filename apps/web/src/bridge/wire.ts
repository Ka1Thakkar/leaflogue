import type {
  BookId,
  Collection,
  CollectionId,
  Highlight,
  HighlightId,
  HighlightListEntry,
  Note,
  NoteId,
  Tag,
  TagId,
  WorkMedium,
} from "@leaflogue/contracts";
import { toHighlight, type WireBook, type WireThread } from "@leaflogue/domain";

/**
 * What the backend's `browse:*` and `reading:*` functions return (the same on
 * apps/server and Convex), and how each becomes the shape the interface uses.
 * The rows the whole library is counted from are in `@leaflogue/domain`, which
 * apps/server reads them with too.
 */

export { toBook, toHighlight, toThread, toWork } from "@leaflogue/domain";
export type { WireBook, WireHighlightRow, WireNoteRow, WireThread } from "@leaflogue/domain";

export interface WireShelfBook extends WireBook {
  readonly collectionIds: readonly CollectionId[];
  readonly tagIds: readonly TagId[];
}

export interface WirePassageNote {
  readonly id: NoteId;
  readonly markdown: string;
  readonly origin: Note["origin"];
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** A passage as `browse:highlights`, `browse:highlight`, and `browse:thread` show it. */
export interface WirePassage {
  readonly id: HighlightId;
  readonly bookId: BookId;
  readonly bookTitle: string;
  readonly bookAuthors: readonly string[];
  /** The quote's work when it is not a book. */
  readonly medium?: WorkMedium;
  readonly text: string;
  readonly sourceLocation?: string;
  readonly location?: Highlight["location"];
  readonly colour?: import("@leaflogue/contracts").HighlightColour;
  readonly sourceCreatedAt?: number;
  readonly imported: boolean;
  readonly importedVersion: { readonly edited: boolean; readonly lastImportedAt: number } | null;
  readonly notes: readonly WirePassageNote[];
  readonly tags: readonly { readonly id: TagId; readonly name: string; readonly color?: string }[];
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface WireCollection {
  readonly id: CollectionId;
  readonly name: string;
  readonly description?: string;
  readonly bookCount: number;
  readonly revision: number;
  readonly updatedAt: number;
  readonly createdAt?: number;
}

export interface WireTag {
  readonly id: TagId;
  readonly name: string;
  readonly color?: string;
  readonly bookCount: number;
  readonly highlightCount: number;
  readonly revision: number;
  readonly updatedAt: number;
  readonly createdAt?: number;
}

export interface WireThreadDetails extends WireThread {
  readonly passages: readonly (WirePassage & { readonly addedAt: number })[];
}

export function toNote(note: WirePassageNote, bookId: BookId, highlightId?: HighlightId): Note {
  return {
    id: note.id,
    bookId,
    ...(highlightId ? { highlightId } : {}),
    markdown: note.markdown,
    origin: note.origin,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    revision: note.revision,
  };
}

export function passageNotes(passage: WirePassage): Note[] {
  return passage.notes.map((note) => toNote(note, passage.bookId, passage.id));
}

export function passageHighlight(passage: WirePassage): Highlight {
  return toHighlight(passage, passageNotes(passage));
}

export function toHighlightEntry(passage: WirePassage): HighlightListEntry {
  return {
    ...passageHighlight(passage),
    bookTitle: passage.bookTitle,
    authors: passage.bookAuthors,
    ...(passage.medium !== undefined && passage.medium !== "book" ? { medium: passage.medium } : {}),
    imported: passage.imported,
    tagIds: passage.tags.map(({ id }) => id),
  };
}

// The backend does not keep when a collection or tag was created; its last
// change is the closest it has.

export function toCollection(collection: WireCollection): Collection {
  return {
    id: collection.id,
    name: collection.name,
    ...(collection.description !== undefined ? { description: collection.description } : {}),
    bookCount: collection.bookCount,
    createdAt: collection.createdAt ?? collection.updatedAt,
    updatedAt: collection.updatedAt,
    revision: collection.revision,
  };
}

export function toTag(tag: WireTag): Tag {
  return {
    id: tag.id,
    name: tag.name,
    ...(tag.color !== undefined ? { color: tag.color } : {}),
    bookCount: tag.bookCount,
    highlightCount: tag.highlightCount,
    createdAt: tag.createdAt ?? tag.updatedAt,
    updatedAt: tag.updatedAt,
    revision: tag.revision,
  };
}
