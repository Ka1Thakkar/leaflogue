import { useEffect, useState } from "react";
import { WorkSkeleton } from "./skeletons";
import type { BookId, HighlightId, NoteId, WorkMedium } from "@leaflogue/contracts";
import { BookPage } from "./BookPage";
import { WorkPage } from "./WorkPage";

/**
 * One route for every work: `#/library/:id` and `#/works/:id` both open the
 * page its medium has, a book's page or the work page, so a link built
 * either way lands in the right place without a redirect. Where the work
 * can't be read, the link's own kind decides and that page says why.
 */
export function WorkRoute({ id, expected, focusHighlightId, focusNoteId, mergeWith }: {
  readonly id: BookId;
  readonly expected: "book" | "work";
  readonly focusHighlightId?: HighlightId;
  readonly focusNoteId?: NoteId;
  readonly mergeWith?: BookId;
}) {
  // undefined while reading; null when the work can't be read here.
  const [medium, setMedium] = useState<WorkMedium | null>();
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => window.leaflogue.works.get(id)).then(
      (work) => { if (active) setMedium(work?.medium ?? null); },
      () => { if (active) setMedium(null); },
    );
    return () => { active = false; };
  }, [id]);
  if (medium === undefined) return <WorkSkeleton book={expected === "book"} />;
  const book = medium === null ? expected === "book" : medium === "book";
  return book
    ? <BookPage bookId={id} focusHighlightId={focusHighlightId} focusNoteId={focusNoteId} mergeWith={mergeWith} />
    : <WorkPage workId={id} focusHighlightId={focusHighlightId} focusNoteId={focusNoteId} />;
}
