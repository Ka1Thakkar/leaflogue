import { useDraftForm } from "../drafts";
import { useEffect, useRef, useState } from "react";
import { Pencil, Trash2 } from "../components/icons";
import type { BookId, HighlightId, HighlightListEntry, Note, QuoteLocation, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { scheduleDelete } from "./undo";
import { startOnFirstQuote } from "./first-quote-status";
import { markKinds, QuoteLocationFields, readQuoteLocation } from "./quote-location";
import { InlineError, PassageText } from "./shared";
import styles from "./knowledge.module.css";
import { announceAnnotationsChanged } from "./annotations-changed";

export function HighlightForm({
  bookId,
  medium = "book",
  highlight,
  draft,
  onClose,
  onSaved,
}: {
  readonly bookId: BookId;
  /** Films, shows, songs and games mark where a quote comes from; books keep their own page text but may name who says it. */
  readonly medium?: WorkMedium;
  readonly highlight?: HighlightListEntry;
  /** A new quote's text and mark, filled in from a selection in lyrics or a transcript. */
  readonly draft?: { readonly text: string; readonly location?: QuoteLocation | undefined };
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void> | void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [committed, setCommitted] = useState(false);
  const [recoveredFields, setRecoveredFields] = useState<Record<string, string>>();
  const { form: draftForm, save: saveDraft, clear: clearDraft, revision: draftRevision, status: draftStatus } = useDraftForm(`highlight:${bookId}:${highlight?.id ?? "new"}`, highlight?.revision, setRecoveredFields);
  // A quote already marked by page keeps that mark: the form has no page field to edit it with.
  const marked = markKinds(medium).length > 0 && highlight?.location?.kind !== "page";
  const noun = getWorkAdapter(medium).quoteLabels.noun;
  return (
    <form
      ref={draftForm}
      onInput={saveDraft}
      className={styles.form}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending || committed) return;
        const form = new FormData(event.currentTarget);
        const text = String(form.get("text") ?? "");
        const note = String(form.get("note") ?? "").trim();
        const mark = marked ? readQuoteLocation(form, medium) : {};
        if (mark.error) {
          setError(mark.error);
          return;
        }
        setPending(true);
        setError("");
        try {
          if (highlight) {
            await window.leaflogue.library.updateHighlight({
              id: highlight.id,
              bookId,
              text,
              ...(highlight.sourceLocation ? { sourceLocation: highlight.sourceLocation } : {}),
              // Null clears a mark the person emptied; a quote that had none and still has none sends nothing.
              ...(marked && (mark.location || highlight.location) ? { location: mark.location ?? null } : {}),
              expectedRevision: draftRevision() ?? highlight.revision,
            });
          } else {
            await window.leaflogue.library.createHighlight({
              bookId,
              text,
              ...(mark.location ? { location: mark.location } : {}),
              ...(note ? { noteMarkdown: note } : {}),
            });
            void startOnFirstQuote(bookId);
          }
        } catch {
          setError(highlight
            ? `This ${noun} changed before it could be saved. Close this form and try again.`
            : `The ${noun} could not be saved. Check its text, then try again.`);
          setPending(false);
          return;
        }
        announceAnnotationsChanged();
        clearDraft();
        setCommitted(true);
        try {
          await onSaved();
          onClose();
        } catch {
          setError(`The ${noun} was saved, but this view could not refresh. Close and reopen it to see the committed change.`);
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset disabled={pending} className={styles.fields}>
        <label className="ll-label">
          Quote
          <textarea autoFocus className="ll-field font-reader" name="text" rows={7} required maxLength={100_000} defaultValue={highlight?.text ?? draft?.text} />
        </label>
        <QuoteLocationFields key={JSON.stringify(recoveredFields)} recovered={recoveredFields} medium={medium} location={highlight ? highlight.location : draft?.location} />
        {!highlight && (
          <label className="ll-label">
            Reflection
            <textarea className="ll-field" name="note" rows={4} maxLength={100_000} placeholder="What would you like to remember?" />
          </label>
        )}
      </fieldset>
      {draftStatus}
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button className="ll-button" disabled={pending || committed}>{pending ? "Saving…" : committed ? "Saved" : highlight ? "Save changes" : "Add quote"}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>{committed ? "Close" : "Cancel"}</button>
      </div>
    </form>
  );
}

export function NoteForm({
  bookId,
  highlightId,
  note,
  onClose,
  onSaved,
}: {
  readonly bookId: BookId;
  readonly highlightId?: HighlightId;
  readonly note?: Note;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void> | void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [committed, setCommitted] = useState(false);
  const { form: draftForm, save: saveDraft, clear: clearDraft, revision: draftRevision, status: draftStatus } = useDraftForm(`note:${bookId}:${note?.id ?? highlightId ?? "new"}`, note?.revision);
  return (
    <form
      ref={draftForm}
      onInput={saveDraft}
      className={styles.form}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending || committed) return;
        const markdown = String(new FormData(event.currentTarget).get("text") ?? "");
        setPending(true);
        setError("");
        try {
          if (note) await window.leaflogue.library.updateNote({ id: note.id, bookId, markdown, expectedRevision: draftRevision() ?? note.revision });
          else await window.leaflogue.library.createNote({ bookId, ...(highlightId ? { highlightId } : {}), markdown });
        } catch {
          setError(note
            ? "This reflection changed before it could be saved. Close this form and try again."
            : "The reflection could not be saved. Check its text, then try again.");
          setPending(false);
          return;
        }
        announceAnnotationsChanged();
        clearDraft();
        setCommitted(true);
        try {
          await onSaved();
          onClose();
        } catch {
          setError("The reflection was saved, but this view could not refresh. Close and reopen it to see the committed change.");
        } finally {
          setPending(false);
        }
      }}
    >
      <label className="ll-label">
        Your reflection
        <textarea autoFocus required className="ll-field" name="text" rows={5} maxLength={100_000} defaultValue={note?.markdown} placeholder="What would you like to remember?" />
      </label>
      {draftStatus}
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button className="ll-button" disabled={pending || committed}>{pending ? "Saving…" : committed ? "Saved" : note ? "Save reflection" : "Add reflection"}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>{committed ? "Close" : "Cancel"}</button>
      </div>
    </form>
  );
}

export function NoteCard({ note, readOnly, onSaved, focused = false }: {
  readonly note: Note;
  readonly readOnly: boolean;
  readonly onSaved: () => Promise<void> | void;
  /** The reflection a link opened: brought into view and lit for a moment. */
  readonly focused?: boolean;
}) {
  const record = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    record.current?.scrollIntoView?.({ block: "center" });
    record.current?.focus({ preventScroll: true });
  }, [focused]);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [deleted, setDeleted] = useState(false);
  if (editing) {
    return (
      <div className={styles.localNoteEditor}>
        <NoteForm bookId={note.bookId} note={note} onClose={() => setEditing(false)} onSaved={onSaved} />
      </div>
    );
  }
  // Waiting out its Undo: off the page until the delete is sent or undone. The
  // mark keeps the quote's card whole meanwhile, or scrolling away and back would show it again.
  if (deleted) return <span hidden data-awaiting-undo="" />;
  return (
    <aside ref={record} id={`note-${note.id}`} className={styles.localNoteRecord} aria-label={note.origin === "import" ? "Imported reflection" : "Your reflection"}
      {...(focused ? { "data-focused": "", "aria-current": "true" as const, tabIndex: -1 } : {})}>
      <PassageText text={note.markdown} note generated={note.origin === "ai"} />
      {!readOnly && !deleted && (
        <div className={styles.localNoteActions}>
          <button className="ll-icon-button" aria-label="Edit reflection" title="Edit reflection" onClick={() => setEditing(true)}>
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button
            className="ll-icon-button ll-danger"
            aria-label="Delete reflection"
            title="Delete reflection"
            onClick={() => {
              setError("");
              scheduleDelete({
                message: "Reflection deleted",
                hide: () => setDeleted(true),
                restore: () => setDeleted(false),
                commit: async () => {
                  await window.leaflogue.library.deleteNote({ id: note.id, bookId: note.bookId, expectedRevision: note.revision });
                  // Like the forms above, a committed change announces itself once.
                  announceAnnotationsChanged();
                  await Promise.resolve(onSaved()).catch(() => undefined);
                },
                failed: "That reflection changed elsewhere, so it wasn't deleted.",
              });
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <InlineError>{error}</InlineError>
    </aside>
  );
}
