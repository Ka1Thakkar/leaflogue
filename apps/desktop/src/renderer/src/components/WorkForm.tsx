import { useEffect, useId, useRef, useState } from "react";
import type { NewWork, Work, WorkCredit, WorkMedium } from "@leaflogue/contracts";
import { getWorkAdapter, normalizeWorkMetadata, workLabel } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { Plus, Trash2 } from "./icons";
import { InlineError } from "./shared";
import { useAction } from "./useAction";
import styles from "./knowledge.module.css";
import sheet from "./work-form.module.css";

/** Every medium but books: books keep their catalogue-backed form. */
export type EditableMedium = Exclude<WorkMedium, "book">;

/** Cast and voice roles name who each person played. */
const playsSomeone = (role: string) => /cast/iu.test(role);

/** Songs run minutes and seconds; films and episodes run minutes or hours. */
export function formatDuration(seconds: number | undefined, medium: WorkMedium): string {
  if (seconds === undefined) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  if (medium === "recording") return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
  if (seconds % 60 === 0) return String(seconds / 60);
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

/** "124" minutes; "2:04" as h:mm (m:ss for a song); "2:04:30" always h:mm:ss. Undefined when empty, NaN when unreadable. */
export function parseDuration(text: string, medium: WorkMedium): number | undefined {
  const value = text.trim();
  if (!value) return undefined;
  if (/^\d{1,5}$/u.test(value)) return Number(value) * 60;
  const parts = /^(\d{1,4}):([0-5]\d)(?::([0-5]\d))?$/u.exec(value);
  if (!parts) return Number.NaN;
  const [first, second, third] = [Number(parts[1]), Number(parts[2]), parts[3] === undefined ? undefined : Number(parts[3])];
  if (third !== undefined) return first * 3600 + second * 60 + third;
  return medium === "recording" ? first * 60 + second : first * 3600 + second * 60;
}

const DURATION_HINTS: Partial<Record<WorkMedium, string>> = {
  recording: "Minutes and seconds, like 3:45.",
};

type CreditRow = WorkCredit & { readonly key: number };

/** Validation errors a reader can act on, in the words of the field they typed. */
function saveError(error: unknown): string {
  const messages: Readonly<Record<string, string>> = {
    "changed elsewhere or no longer exists": "This changed while the editor was open. Your edits are still here; close the editor to see the latest details, then edit again.",
    "title is required": "Enter a title.",
    "title is too long": "The title must be no longer than 1,000 characters.",
    "creators are invalid": "Enter up to 50 names, separated by a new line or semicolon.",
    "authors are invalid": "Enter up to 50 names, separated by a new line or semicolon.",
    "author is too long": "Each name must be no longer than 500 characters.",
    "Release year": "Enter a release year between 1 and 9999.",
    "Duration": "Enter the running time in minutes, like 124, or as h:mm, like 2:04.",
    "cover URL": "Use an HTTPS cover image URL without a username or password, up to 2,048 characters.",
    "description is too long": "The description must be no longer than 20,000 characters.",
    "Credits are invalid": "Keep to 200 credits or fewer.",
    "Credit name is too long": "Each credit's name must be no longer than 300 characters.",
    "Credit character is too long": "Each character name must be no longer than 300 characters.",
    "Platform": "Enter up to 50 platforms, separated by commas.",
    "Version is too long": "The version must be no longer than 500 characters.",
  };
  if (error instanceof Error) for (const [fragment, message] of Object.entries(messages)) if (error.message.includes(fragment)) return message;
  return "This couldn't be saved. Your edits are still here. Try again.";
}

/** What the editor compares before retrying: a save never overwrites metadata changed elsewhere. */
function metadataKey(work: Work): string {
  const { title, authors, description, coverUrl, language, releaseYear, details } = work;
  return JSON.stringify([title, authors, description, coverUrl, language, releaseYear, details]);
}

/**
 * The shared editor for a film, show, episode, album, song or game: create one
 * when `work` is absent, or edit `work`. Fields follow the medium's adapter.
 */
/** What a new work's form can start from: a lookup's findings, for the reader to check. */
export type WorkSeed = Pick<Work, "title" | "authors"> & Partial<Pick<Work, "releaseYear" | "coverUrl" | "details">>;

export function WorkForm({ medium, work: shownWork, seed, onClose, onSaved, onBusyChange }: {
  readonly medium: EditableMedium;
  readonly work?: Work;
  /** Starting values for a new work; ignored when editing. */
  readonly seed?: WorkSeed;
  readonly onClose: () => void;
  readonly onSaved: (work: Work) => void;
  readonly onBusyChange?: (busy: boolean) => void;
}) {
  // The work as the form opened on it. Another window may change it while the form is open; the save then
  // carries this revision, so a change made elsewhere is refused rather than silently overwritten.
  const [work] = useState(shownWork);
  const adapter = getWorkAdapter(medium);
  const id = useId();
  const { pending, setPending, error, setError } = useAction();
  useEffect(() => { onBusyChange?.(pending); }, [pending, onBusyChange]);
  const initial: WorkSeed | undefined = work ?? seed;
  const details = (initial?.details ?? {}) as { format?: string; version?: string; durationSeconds?: number; platforms?: readonly string[]; credits?: readonly WorkCredit[] };
  // Rows keep their keys while others are removed; new rows count on from the saved ones.
  const [credits, setCredits] = useState<readonly CreditRow[]>(() => (details.credits ?? []).map((credit, key) => ({ ...credit, key })));
  const nextKey = useRef(details.credits?.length ?? 0);
  const fields = new Set(adapter.detailFields.map(({ key }) => key));
  const choices = adapter.detailFields.filter((field) => field.kind === "choice");
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(choices.map(({ key }) => [key, String((details as Record<string, unknown>)[key] ?? "")])));
  // "Add anime" rather than "Add show" once the form says what it is.
  const noun = workLabel({ medium, details: Object.fromEntries(Object.entries(chosen).filter(([, value]) => value)) }).toLocaleLowerCase();
  const defaultRole = adapter.creditRoles.find(playsSomeone) ?? adapter.creditRoles[0] ?? "";
  const editCredit = (key: number, change: Partial<WorkCredit>) =>
    setCredits((rows) => rows.map((row) => row.key === key ? { ...row, ...change } : row));

  async function save(form: FormData) {
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const year = text("releaseYear");
    const duration = fields.has("durationSeconds") ? parseDuration(text("durationSeconds"), medium) : undefined;
    const platforms = text("platforms").split(",").map((platform) => platform.trim()).filter(Boolean);
    const kept = credits
      .filter((row) => row.name.trim())
      .map(({ role, name, character }): WorkCredit => ({ role, name: name.trim(), ...(playsSomeone(role) && character?.trim() ? { character: character.trim() } : {}) }));
    const input = {
      medium,
      title: text("title"),
      authors: text("authors").split(/[;\n]/u).map((name) => name.trim()).filter(Boolean),
      ...(year ? { releaseYear: /^\d+$/u.test(year) ? Number(year) : Number.NaN } : {}),
      ...(text("coverUrl") ? { coverUrl: text("coverUrl") } : {}),
      ...(text("description") ? { description: text("description") } : {}),
      ...(work?.language ? { language: work.language } : {}),
      details: {
        ...Object.fromEntries(Object.entries(chosen).filter(([, value]) => value)),
        ...(text("version") ? { version: text("version") } : {}),
        ...(duration !== undefined ? { durationSeconds: duration } : {}),
        ...(platforms.length > 0 ? { platforms } : {}),
        ...(kept.length > 0 ? { credits: kept } : {}),
      },
    } as NewWork;
    setPending(true);
    setError("");
    try {
      // Check here first so a mistake is named next to the form, not by the main process.
      normalizeWorkMetadata(input);
      let saved: Work;
      if (!work) {
        saved = await window.leaflogue.works.create(input);
      } else {
        try {
          saved = await window.leaflogue.works.updateMetadata({ ...input, id: work.id, expectedRevision: work.revision });
        } catch (failure) {
          if (!(failure instanceof Error) || !failure.message.includes("changed elsewhere")) throw failure;
          // A new quote or a status change moves the revision without touching
          // these fields. Retry only then; never overwrite fields changed elsewhere.
          const latest = await window.leaflogue.works.get(work.id);
          if (!latest || latest.medium !== work.medium || metadataKey(latest) !== metadataKey(work)) throw failure;
          saved = await window.leaflogue.works.updateMetadata({ ...input, id: work.id, expectedRevision: latest.revision });
        }
      }
      onClose();
      onSaved(saved);
    } catch (failure) {
      setError(saveError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className={styles.form}
      aria-label={work ? `Edit ${noun} details` : `${noun.charAt(0).toLocaleUpperCase()}${noun.slice(1)} details`}
      onSubmit={(event) => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}
    >
      <fieldset disabled={pending} className={styles.fields}>
        <label className="ll-label">Title<input autoFocus required name="title" className="ll-field" maxLength={1000} defaultValue={initial?.title} autoComplete="off" /></label>
        <label className="ll-label">
          {adapter.creatorLabel}
          <textarea name="authors" className="ll-field" rows={2} defaultValue={initial?.authors.join("\n")} />
          <span className="ll-muted">Separate names with a new line or semicolon.</span>
        </label>
        <div className={`${styles.formColumns} ${sheet.facts}`}>
          <label className="ll-label">
            Release year
            <input name="releaseYear" className="ll-field" inputMode="numeric" pattern="[0-9]{1,4}" maxLength={4} autoComplete="off" defaultValue={initial?.releaseYear} placeholder="2023…" />
          </label>
          {choices.map((field) => (
            <label key={field.key} className="ll-label">
              {field.label}
              <Select className="ll-field" aria-label={field.label} value={chosen[field.key] ?? ""} onValueChange={(value) => setChosen((current) => ({ ...current, [field.key]: value }))}>
                <SelectItem value="">{adapter.label}</SelectItem>
                {field.options?.map((option) => <SelectItem key={String(option.value)} value={String(option.value)}>{option.label}</SelectItem>)}
              </Select>
            </label>
          ))}
          {fields.has("durationSeconds") && (
            <label className="ll-label">
              Running time
              <input name="durationSeconds" className="ll-field" inputMode="numeric" maxLength={10} autoComplete="off" defaultValue={formatDuration(details.durationSeconds, medium)} aria-describedby={`${id}-duration`} />
              <span id={`${id}-duration`} className="ll-muted">{DURATION_HINTS[medium] ?? "Minutes, like 124, or h:mm, like 2:04."}</span>
            </label>
          )}
          {fields.has("version") && (
            <label className="ll-label">
              Version
              <input name="version" className="ll-field" maxLength={500} autoComplete="off" defaultValue={details.version} placeholder="Director's cut, remaster…" />
            </label>
          )}
          {fields.has("platforms") && (
            <label className="ll-label">
              Platforms
              <input name="platforms" className="ll-field" maxLength={2000} autoComplete="off" defaultValue={details.platforms?.join(", ")} placeholder="PC, Switch…" />
            </label>
          )}
        </div>
        {fields.has("credits") && (
          <fieldset className={sheet.credits}>
            <legend className="ll-label">Credits</legend>
            {credits.length === 0 && <p className="ll-muted">Who else made it: {adapter.creditRoles.slice(0, 3).join(", ").toLocaleLowerCase()} and more.</p>}
            {credits.length > 0 && (
              <ol className={sheet.creditRows}>
                {credits.map((row, index) => {
                  const label = `Credit ${index + 1}`;
                  return (
                    <li key={row.key}>
                      <Select className="ll-field" aria-label={`${label} role`} value={row.role} onValueChange={(role) => editCredit(row.key, { role })}>
                        {adapter.creditRoles.map((role) => <SelectItem key={role} value={role}>{role}</SelectItem>)}
                      </Select>
                      <input className="ll-field" aria-label={`${label} name`} placeholder="Name…" maxLength={300} autoComplete="off" value={row.name} onChange={(event) => editCredit(row.key, { name: event.target.value })} />
                      {playsSomeone(row.role) && (
                        <input className="ll-field" aria-label={`${label} character`} placeholder="As…" maxLength={300} autoComplete="off" value={row.character ?? ""} onChange={(event) => editCredit(row.key, { character: event.target.value })} />
                      )}
                      <button type="button" className="ll-icon-button" aria-label={`Remove ${label.toLocaleLowerCase()}`} title={`Remove ${label.toLocaleLowerCase()}`} onClick={() => setCredits((rows) => rows.filter(({ key }) => key !== row.key))}>
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
            <button type="button" className="ll-button-secondary" disabled={credits.length >= 200} onClick={() => setCredits((rows) => [...rows, { key: nextKey.current++, role: defaultRole, name: "" }])}>
              <Plus size={16} aria-hidden="true" />Add credit
            </button>
          </fieldset>
        )}
        <label className="ll-label">
          Cover image URL
          <input className="ll-field" name="coverUrl" type="url" inputMode="url" maxLength={2048} autoComplete="off" defaultValue={initial?.coverUrl} placeholder="https://…" />
          <span className="ll-muted">Public HTTPS images are loaded through Leaflogue's private cache.</span>
        </label>
        <label className="ll-label">Description<textarea name="description" className="ll-field" rows={3} maxLength={20_000} defaultValue={work?.description} /></label>
      </fieldset>
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button className="ll-button" disabled={pending}>{pending ? "Saving…" : work ? "Save details" : `Add ${noun}`}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
