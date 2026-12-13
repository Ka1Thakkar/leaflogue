import { useEffect, useState } from "react";
import type { HighlightListEntry, PassagePublication } from "@leaflogue/contracts";
import { DEFAULT_EMBED_OPTIONS, embedCode, embedColour, embedSource, PassageEmbed, passagePageSource, type EmbedBackground, type EmbedColours, type EmbedOptions, type EmbedSize, type EmbedTheme } from "@leaflogue/ui/passage-embed";
import "@leaflogue/ui/passage-embed.css";
import { useConfirm } from "./Confirm";
import { Copy, Globe } from "./icons";
import { MarkdownText } from "./MarkdownText";
import { InlineError, Loading } from "./shared";
import styles from "./knowledge.module.css";

type Publishing = NonNullable<typeof window.leaflogue.publishing>;

const failure = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;

type Palette = EmbedTheme | "custom";
const THEMES: readonly { readonly value: Palette; readonly label: string }[] = [
  { value: "system", label: "Visitor’s setting" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "custom", label: "Custom" },
];
/** Custom colours start from Leaflogue's light card, for a site to adjust to its own. */
const STARTING_COLOURS: Required<EmbedColours> = { card: "fffdf8", text: "1d1a16", accent: "8a7f70" };
const COLOUR_FIELDS: readonly { readonly key: keyof EmbedColours; readonly label: string }[] = [
  { key: "card", label: "Card" },
  { key: "text", label: "Text" },
  { key: "accent", label: "Accent" },
];
const BACKGROUNDS: readonly { readonly value: EmbedBackground; readonly label: string }[] = [
  { value: "card", label: "Card" },
  { value: "transparent", label: "No background" },
];
const SIZES: readonly { readonly value: EmbedSize; readonly label: string }[] = [
  { value: "small", label: "Small" },
  { value: "regular", label: "Regular" },
  { value: "large", label: "Large" },
];

/** A small set of mutually exclusive choices, drawn as one segmented control. */
function Choice<T extends string>({ legend, name, value, options, onChange }: {
  readonly legend: string;
  readonly name: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
}) {
  return (
    <fieldset className={styles.embedChoice}>
      <legend>{legend}</legend>
      <div className={styles.segmented}>
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Publishes a snapshot of one passage, with the reflections the reader picks,
 * at a public link the reader can withdraw, and builds the code to embed it on
 * another site, previewed as visitors will see it. Only copies built with a
 * host for public pages offer this.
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
  const [look, setLook] = useState<Omit<EmbedOptions, "theme" | "colours">>(DEFAULT_EMBED_OPTIONS);
  const [palette, setPalette] = useState<Palette>("system");
  const [colours, setColours] = useState<Required<EmbedColours>>(STARTING_COLOURS);
  // What the reader has typed; a colour applies once it is a complete six-digit hex.
  const [drafts, setDrafts] = useState<Record<keyof EmbedColours, string>>(() => ({ card: `#${STARTING_COLOURS.card}`, text: `#${STARTING_COLOURS.text}`, accent: `#${STARTING_COLOURS.accent}` }));
  // Custom colours sit on the light theme, whose scheme suits a card of any colour.
  const embed: EmbedOptions = palette === "custom" ? { ...look, theme: "light", colours } : { ...look, theme: palette };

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
  const code = live ? embedCode(embedSource(publishing.embedUrl(live), embed), highlight.bookTitle) : "";
  // Once live, the preview shows what is published; before, what would be.
  const shownNotes = highlight.notes.filter((note) => (live ? settings?.noteIds ?? [] : [...noteIds]).includes(note.id));
  const previewNotes = !live || embed.notes ? shownNotes : [];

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

  const choose = (next: Partial<typeof look>) => { setLook((current) => ({ ...current, ...next })); setCopied(""); };

  return (
    <form className={styles.publish} onSubmit={(event) => { event.preventDefault(); void publish(); }}>
      {confirmDialog}
      <p className="ll-muted">Publish a snapshot of this passage at a link you can withdraw at any time. Your account and the rest of your library stay private.</p>
      {settings?.needsReview && <p role="alert" className="ll-inline-error">This passage changed after you published it, so its link is hidden. Publish again to share the new version.</p>}

      <section className={styles.embedStage} aria-label="Preview" data-background={live ? embed.background : "card"} data-theme={live ? embed.theme : "system"}>
        <PassageEmbed
          passage={highlight.text}
          title={highlight.bookTitle}
          authors={highlight.authors}
          notes={previewNotes.map((note) => ({ body: <MarkdownText text={note.markdown} />, ai: note.origin === "ai" }))}
          theme={live ? embed.theme : "system"}
          background={live ? embed.background : "card"}
          size={live ? embed.size : "regular"}
          colours={live ? embed.colours : undefined}
          href={live ? passagePageSource(link, embed) : undefined}
        />
      </section>

      {highlight.notes.length > 0 && (
        <fieldset className={styles.publishNotes}>
          <legend>Reflections to publish</legend>
          {highlight.notes.map((note) => (
            <label key={note.id} className={styles.checkRow}>
              <input type="checkbox" checked={noteIds.has(note.id)} onChange={(event) => setNoteIds((current) => {
                const next = new Set(current);
                if (event.target.checked) next.add(note.id); else next.delete(note.id);
                return next;
              })} />
              <span><strong>{note.origin === "ai" ? "AI explanation" : "Reflection"}</strong> {note.markdown.length > 90 ? `${note.markdown.slice(0, 90)}…` : note.markdown}</span>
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
        <section className={styles.share} aria-label="Share">
          {live && <>
            <div className={styles.shareRow}>
              <h3 className={styles.shareHeading}>Link</h3>
              <div className={styles.copyField}>
                <a href={link} target="_blank" rel="noopener noreferrer"><Globe size={15} aria-hidden="true" /><span>{link}</span><span className="sr-only"> (opens in a new tab)</span></a>
                <button type="button" className="ll-button-secondary" onClick={() => void copy("link", link)}><Copy size={16} aria-hidden="true" />Copy link</button>
              </div>
            </div>
            <div className={styles.shareRow}>
              <h3 className={styles.shareHeading}>Embed on a website</h3>
              <div className={styles.embedOptions}>
                <Choice legend="Colours" name="embed-theme" value={palette} options={THEMES} onChange={(next) => { setPalette(next); setCopied(""); }} />
                <Choice legend="Background" name="embed-background" value={embed.background} options={BACKGROUNDS} onChange={(background) => choose({ background })} />
                <Choice legend="Text size" name="embed-size" value={embed.size ?? "regular"} options={SIZES} onChange={(size) => choose({ size })} />
                {palette === "custom" && (
                  <div className={styles.colourFields}>
                    {COLOUR_FIELDS.map((field) => {
                      const valid = embedColour(drafts[field.key]) !== undefined;
                      return (
                        <label key={field.key}>
                          <span>{field.label}</span>
                          <span className={styles.colourInput}>
                            <i style={{ background: `#${colours[field.key]}` }} aria-hidden="true" />
                            <input
                              className="ll-field" spellCheck={false} autoComplete="off" maxLength={7} aria-invalid={!valid}
                              value={drafts[field.key]}
                              onChange={(event) => {
                                const draft = event.target.value;
                                setDrafts((current) => ({ ...current, [field.key]: draft }));
                                const colour = embedColour(draft);
                                if (colour) { setColours((current) => ({ ...current, [field.key]: colour })); setCopied(""); }
                              }}
                            />
                          </span>
                        </label>
                      );
                    })}
                    <p className="ll-muted">Six-digit colours, such as #1a1714. Paste your site’s own to match it.</p>
                  </div>
                )}
                {shownNotes.length > 0 && (
                  <label className={styles.checkRow}>
                    <input type="checkbox" checked={embed.notes} onChange={(event) => choose({ notes: event.target.checked })} />
                    <span>Show published reflections</span>
                  </label>
                )}
              </div>
              <textarea className={`ll-field ${styles.embedCode}`} readOnly value={code} rows={4} aria-label="Embed code" onFocus={(event) => event.currentTarget.select()} />
              <div className={styles.actions}>
                <button type="button" className="ll-button-secondary" onClick={() => void copy("embed", code)}><Copy size={16} aria-hidden="true" />Copy embed code</button>
                <span className="ll-muted">The frame resizes to fit the passage.</span>
              </div>
            </div>
          </>}
          <div className={styles.withdrawRow}>
            <button type="button" className={`ll-button-secondary ${styles.danger}`} disabled={pending} onClick={() => void withdraw(published)}>Withdraw link</button>
            {copied && <p role="status" className="ll-muted">{copied === "link" ? "Link copied." : "Embed code copied."}</p>}
          </div>
        </section>
      )}
    </form>
  );
}
