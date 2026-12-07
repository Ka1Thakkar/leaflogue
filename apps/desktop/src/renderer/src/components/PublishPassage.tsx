import { useEffect, useState } from "react";
import type { HighlightListEntry, PassagePublication } from "@leaflogue/contracts";
import { useConfirm } from "./Confirm";
import { Copy } from "./icons";
import { InlineError, Loading } from "./shared";
import styles from "./knowledge.module.css";

type Publishing = NonNullable<typeof window.leaflogue.publishing>;

const failure = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;
const attribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** The code a reader pastes into a page to show the passage there. */
export function embedCode(src: string, title: string): string {
  return `<iframe src="${attribute(src)}" title="${attribute(`Shared passage from ${title}`)}" loading="lazy" style="width:100%;border:0;min-height:260px"></iframe>`;
}

/**
 * Publishes a snapshot of one passage, with the reflections the reader picks,
 * at a public link the reader can withdraw. Only copies built with a host for
 * public pages offer this.
 */
export function PublishPassage({ publishing, highlight, onClose }: {
  readonly publishing: Publishing;
  readonly highlight: HighlightListEntry;
  readonly onClose: () => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const [settings, setSettings] = useState<PassagePublication | null>();
  const [noteIds, setNoteIds] = useState<ReadonlySet<string>>(new Set());
  const [rights, setRights] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    let active = true;
    void publishing.settings(highlight.id).then((next) => {
      if (!active) return;
      setSettings(next);
      setNoteIds(new Set(next?.noteIds ?? []));
    }, (cause: unknown) => active && setError(failure(cause, "Sharing details could not be loaded.")));
    return () => { active = false; };
  }, [publishing, highlight.id]);

  if (settings === undefined && error) return <InlineError>{error}</InlineError>;
  if (settings === undefined) return <Loading>Loading sharing details…</Loading>;

  // A passage edited since publishing keeps its link hidden, but can still be withdrawn.
  const published = settings?.active ? settings.publicId : undefined;
  const live = published && !settings?.needsReview ? published : undefined;
  const link = live ? publishing.passageUrl(live) : "";

  async function load() {
    setSettings(await publishing.settings(highlight.id));
  }

  async function publish() {
    setPending(true); setError(""); setCopied("");
    try {
      await publishing.publish({ highlightId: highlight.id, noteIds: highlight.notes.filter((note) => noteIds.has(note.id)).map((note) => note.id), rightsConfirmed: rights });
      await load();
      setRights(false);
    } catch (cause) {
      setError(failure(cause, "This passage could not be published."));
    } finally {
      setPending(false);
    }
  }

  async function withdraw(publicId: string) {
    if (!await confirm({ title: "Withdraw public link?", message: "Anyone who opens the link or an embedded copy will no longer see this passage.", confirmLabel: "Withdraw link", destructive: true })) return;
    setPending(true); setError(""); setCopied("");
    try {
      await publishing.withdraw(publicId);
      await load();
    } catch (cause) {
      setError(failure(cause, "The link could not be withdrawn."));
    } finally {
      setPending(false);
    }
  }

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setError("Leaflogue could not copy to the clipboard.");
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void publish(); }}>
      {confirmDialog}
      <p className="ll-muted">Publish a snapshot of this passage at a link you can withdraw at any time. Your account and the rest of your library stay private.</p>
      {settings?.needsReview && <p role="alert" className="ll-inline-error">This passage changed after you published it, so its link is hidden. Publish again to share the new version.</p>}
      {highlight.notes.length > 0 && (
        <fieldset className={styles.publishNotes}>
          <legend>Reflections to include</legend>
          {highlight.notes.map((note) => (
            <label key={note.id} className={styles.checkRow}>
              <input type="checkbox" checked={noteIds.has(note.id)} onChange={(event) => setNoteIds((current) => {
                const next = new Set(current);
                if (event.target.checked) next.add(note.id); else next.delete(note.id);
                return next;
              })} />
              <span>{note.origin === "ai" ? "AI explanation" : "Reflection"}: {note.markdown.length > 90 ? `${note.markdown.slice(0, 90)}…` : note.markdown}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className={styles.checkRow}>
        <input type="checkbox" required checked={rights} onChange={(event) => setRights(event.target.checked)} />
        <span>I confirm I am allowed to share this excerpt and the chosen reflections.</span>
      </label>
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button className="ll-button" disabled={pending}>{pending ? "Publishing…" : live ? "Update public snapshot" : "Publish passage"}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Done</button>
      </div>
      {published && (
        <section className={styles.publishedLink} aria-label="Public link">
          {live && <a href={link} target="_blank" rel="noopener noreferrer">{link}<span className="sr-only"> (opens in a new tab)</span></a>}
          <div className={styles.actions}>
            {live && <>
              <button type="button" className="ll-button-secondary" onClick={() => void copy("link", link)}><Copy size={16} aria-hidden="true" />Copy link</button>
              <button type="button" className="ll-button-secondary" onClick={() => void copy("embed", embedCode(publishing.embedUrl(live), highlight.bookTitle))}><Copy size={16} aria-hidden="true" />Copy embed code</button>
            </>}
            <button type="button" className={`ll-button-secondary ${styles.danger}`} disabled={pending} onClick={() => void withdraw(published)}>Withdraw link</button>
          </div>
          {copied && <p role="status" className="ll-muted">{copied === "link" ? "Link copied." : "Embed code copied."}</p>}
        </section>
      )}
    </form>
  );
}
