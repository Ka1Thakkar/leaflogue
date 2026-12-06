import { useState } from "react";
import { WORK_MEDIA, type Work, type WorkMedium, type WorkMediumChangePreview } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { href, navigate } from "../router";
import { InlineError } from "./shared";
import styles from "./knowledge.module.css";

/** The details a medium keeps, in the words a person uses for them. */
const FIELD_WORDS: Readonly<Record<string, string>> = { durationSeconds: "running time", version: "version", platforms: "platforms", credits: "credits", format: "anime label" };

/** What changing to the chosen medium would clear, one plain sentence each. */
function consequences(preview: WorkMediumChangePreview): string[] {
  const target = getWorkAdapter(preview.medium);
  const lines = preview.clearedFields.map((field) => `Its ${FIELD_WORDS[field] ?? field} is cleared.`);
  const marks = preview.clearedQuoteLocations.length;
  if (marks) lines.push(`${marks} ${marks === 1 ? "quote loses its mark" : "quotes lose their marks"} (a ${target.label.toLocaleLowerCase()} has no such place); the quotes stay.`);
  const links = preview.removedLinkIds.length;
  if (links) lines.push(`${links} ${links === 1 ? "link to another work is" : "links to other works are"} removed.`);
  if (preview.resetsStatus) lines.push(target.statuses.length ? `Its status goes back to ${target.statuses[0]!.label}.` : "Its status is cleared.");
  if (preview.requiresReaderDetach) lines.push("Its book file is unlinked from Leaflogue. The file stays where it is.");
  if (preview.detachedImportSourceIds.length) lines.push("Imports from your e-reader stop updating it.");
  return lines;
}

/**
 * Change what a work is: a book entered as a film, an album that is one song.
 * Nothing changes until the reader has seen what the change clears.
 */
export function ChangeMedium({ work, onClose, onChanged }: {
  readonly work: Work;
  readonly onClose: () => void;
  /** The changed work, for a page that stays at the same address (a film that becomes a show). */
  readonly onChanged?: (work: Work) => void;
}) {
  const [medium, setMedium] = useState<WorkMedium>();
  const [preview, setPreview] = useState<WorkMediumChangePreview>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const choose = async (next: WorkMedium) => {
    setMedium(next);
    setPreview(undefined);
    setError("");
    try {
      setPreview(await window.leaflogue.works.previewMediumChange(work.id, next));
    } catch {
      setError("Leaflogue couldn't work out what that change would do. Close this and try again.");
    }
  };
  const confirm = async () => {
    if (!preview || !medium) return;
    setPending(true);
    setError("");
    try {
      const change = await window.leaflogue.works.changeMedium({ id: work.id, medium, expectedRevision: preview.work.revision, confirmationToken: preview.confirmationToken });
      onClose();
      onChanged?.(change.work);
      navigate(href.page(change.work));
    } catch {
      setError("This changed elsewhere before it could be saved. Close this and try again.");
      setPending(false);
    }
  };
  const lines = preview ? consequences(preview) : [];
  const label = medium ? getWorkAdapter(medium).label.toLocaleLowerCase() : "";
  return (
    <div className={styles.form}>
      <p className="ll-muted">Entered as the wrong kind of thing? It keeps its title, creators, quotes and reflections.</p>
      <label className="ll-label">
        New medium
        <Select className="ll-field" aria-label="New medium" value={medium ?? ""} placeholder="Choose…" disabled={pending} onValueChange={(value) => void choose(value as WorkMedium)}>
          {WORK_MEDIA.filter((option) => option !== work.medium).map((option) => <SelectItem key={option} value={option}>{getWorkAdapter(option).label}</SelectItem>)}
        </Select>
      </label>
      {preview && (
        <section aria-label="What changes">
          {lines.length ? <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul> : <p className="ll-muted">Nothing else changes.</p>}
        </section>
      )}
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button type="button" className="ll-button" disabled={!preview || pending} onClick={() => void confirm()}>{pending ? "Changing…" : preview ? `Change to ${label}` : "Change"}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
