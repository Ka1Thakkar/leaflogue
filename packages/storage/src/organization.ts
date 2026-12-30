import type { BookId, BookOrganization, CollectionId, HighlightId, TagId } from "@leaflogue/contracts";
import { groupBy, type Prepare } from "./sqlite-utils";

const collectionsOf = (work: string) =>
  `SELECT collection_books.book_id, collection_books.collection_id AS id
   FROM collection_books JOIN collections ON collections.id = collection_books.collection_id
   WHERE ${work} collections.deleted_at IS NULL
   ORDER BY collections.normalized_name, collections.id`;
const tagsOf = (work: string) =>
  `SELECT book_tags.book_id, book_tags.tag_id AS id
   FROM book_tags JOIN tags ON tags.id = book_tags.tag_id
   WHERE ${work} tags.deleted_at IS NULL
   ORDER BY tags.normalized_name, tags.id`;
const highlightTagsOf = (work: string) =>
  `SELECT highlights.book_id, highlight_tags.highlight_id, highlight_tags.tag_id
   FROM highlight_tags
   JOIN highlights ON highlights.id = highlight_tags.highlight_id
   JOIN tags ON tags.id = highlight_tags.tag_id
   WHERE ${work} highlights.archived = 0 AND highlights.deleted = 0
     AND tags.deleted_at IS NULL
   ORDER BY highlight_tags.highlight_id, tags.normalized_name, tags.id`;

interface ContainerRow { readonly book_id: string; readonly id: string }
interface HighlightTagRow { readonly book_id: string; readonly highlight_id: string; readonly tag_id: string }

/** One live work's collections and tags, and its quotes' tags. */
export function readOrganization(prepare: Prepare, id: BookId): BookOrganization {
  return organization(
    id,
    prepare(collectionsOf("collection_books.book_id = ? AND")).all(id) as unknown as ContainerRow[],
    prepare(tagsOf("book_tags.book_id = ? AND")).all(id) as unknown as ContainerRow[],
    prepare(highlightTagsOf("highlights.book_id = ? AND")).all(id) as unknown as HighlightTagRow[],
  );
}

/** Every work's organization in three queries, each as `readOrganization` gives it. */
export function readAllOrganizations(prepare: Prepare): (id: BookId) => BookOrganization {
  const collections = groupBy(prepare(collectionsOf("")).iterate() as unknown as Iterable<ContainerRow>, (row) => row.book_id);
  const tags = groupBy(prepare(tagsOf("")).iterate() as unknown as Iterable<ContainerRow>, (row) => row.book_id);
  const highlightTags = groupBy(prepare(highlightTagsOf("")).iterate() as unknown as Iterable<HighlightTagRow>, (row) => row.book_id);
  return (id) => organization(id, collections.get(id) ?? [], tags.get(id) ?? [], highlightTags.get(id) ?? []);
}

function organization(id: BookId, collections: readonly ContainerRow[], tags: readonly ContainerRow[], highlightTags: readonly HighlightTagRow[]): BookOrganization {
  return {
    bookId: id,
    collectionIds: collections.map((row) => row.id as CollectionId),
    tagIds: tags.map((row) => row.id as TagId),
    highlightTags: [...groupBy(highlightTags, (row) => row.highlight_id)]
      .map(([highlightId, rows]) => ({ highlightId: highlightId as HighlightId, tagIds: rows.map((row) => row.tag_id as TagId) })),
  };
}
