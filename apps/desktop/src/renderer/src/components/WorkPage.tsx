import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Highlight, Note, ReadingStatus, ResolvedCoverImage, Work, WorkContents, WorkId, WorkLink, WorkLinkKind } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { href } from "../router";
import { AddHighlight, HighlightBrowser } from "./Highlights";
import { Pencil, Plus, StickyNote } from "./icons";
import { NoteCard, NoteForm } from "./PassageForms";
import { ChangeMedium } from "./ChangeMedium";
import { Episodes } from "./Episodes";
import { WorkForm } from "./WorkForm";
import { PinnedQuote, QuotePinsProvider, useWorkPins } from "./quote-pins";
import { ArtStage, artStyle, authorsLabel, Cover, Dialog, Empty, InlineError, Loading, useCrumb } from "./shared";
import { listAllWorks } from "./works-list";
import styles from "./knowledge.module.css";
import sheet from "./work.module.css";

/** The page of a film, show, album, song or game. Books keep their reader-backed BookPage. */
export function WorkPage({ workId }: { readonly workId: WorkId }) {
  // undefined while loading, null when the work is not in the library.
  const [contents, setContents] = useState<WorkContents | null>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setContents(undefined);
    setLoadFailed(false);
    Promise.resolve().then(() => window.leaflogue.works.getContents(workId)).then(
      (next) => { if (active) setContents(next ?? null); },
      () => { if (active) setLoadFailed(true); },
    );
    // Leaving the page retires the request: no reply may land after that.
    return () => { active = false; };
  }, [workId, attempt]);
  // A new quote or note anywhere re-reads the work, so its counts and notes stay true.
  useEffect(() => {
    let active = true;
    const changed = () => {
      void Promise.resolve().then(() => window.leaflogue.works.getContents(workId)).then((next) => { if (active && next) setContents(next); }, () => undefined);
    };
    window.addEventListener("leaflogue:annotations-changed", changed);
    return () => { active = false; window.removeEventListener("leaflogue:annotations-changed", changed); };
  }, [workId]);
  const work = contents?.work;
  useCrumb(work?.title);

  if (contents === undefined) {
    if (!loadFailed) return <Loading>Opening…</Loading>;
    return (
      <div className="ll-empty">
        <h1 className="ll-title">This couldn't be opened</h1>
        <p className="ll-muted" role="alert">Leaflogue couldn't read it just now. Nothing in your library was changed.</p>
        <div className={styles.actions}>
          <button type="button" className="ll-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
          <a className="ll-button-secondary" href={href.library()}>Back to library</a>
        </div>
      </div>
    );
  }
  if (!work) {
    return (
      <div className="ll-empty">
        <h1 className="ll-title">Not in your library</h1>
        <p className="ll-muted">This is not in your local library, or has been merged into another entry.</p>
        <a className="ll-button-secondary" href={href.library()}>Back to library</a>
      </div>
    );
  }
  const replaceWork = (next: Work) => setContents((current) => current ? { ...current, work: next } : current);
  return <LoadedWork work={work} highlights={contents.highlights} standaloneNotes={contents.standaloneNotes} onWorkChanged={replaceWork} />;
}

function LoadedWork({ work, highlights, standaloneNotes, onWorkChanged }: {
  readonly work: Work;
  readonly highlights: readonly Highlight[];
  readonly standaloneNotes: readonly Note[];
  readonly onWorkChanged: (work: Work) => void;
}) {
  const adapter = getWorkAdapter(work.medium);
  const noteCount = standaloneNotes.length + highlights.reduce((sum, highlight) => sum + highlight.notes.length, 0);
  const statusWord = adapter.statuses.find(({ value }) => value === work.status)?.label;
  const [quotesVersion, setQuotesVersion] = useState(0);
  const pins = useWorkPins(work, highlights, onWorkChanged);
  const [art, setArt] = useState<ResolvedCoverImage>();
  const showArt = useCallback((next: ResolvedCoverImage | undefined) => setArt(next), []);
  return (
    <QuotePinsProvider value={pins}>
      <div className={`${styles.knowledgePage} ${sheet.page}`} data-work-page="" style={artStyle(art)}>
        <ArtStage />
        <section className={sheet.hero}>
          <div className={sheet.heroCover}><Cover book={work} onArt={showArt} /></div>
          <div className={sheet.heroText}>
            <p className={sheet.eyebrow}>
              {statusWord && <span className={sheet.chip}>{statusWord}</span>}
              <span>{[adapter.label, work.releaseYear].filter(Boolean).join(" · ")}</span>
            </p>
            <h1 className={`font-reader ${sheet.title}`}>{work.title}</h1>
            <Byline work={work} />
            <div className={sheet.actions}>
              <AddHighlight bookId={work.id} medium={work.medium} onSaved={() => setQuotesVersion((value) => value + 1)} />
              <Dialog label="Write reflection" title="Write a reflection" icon={StickyNote} secondary>
                {(close) => <NoteForm bookId={work.id} onClose={close} onSaved={() => undefined} />}
              </Dialog>
            </div>
            <Counts items={[["Quote", "Quotes", highlights.length], ["Reflection", "Reflections", noteCount]]} />
          </div>
          {pins && <PinnedQuote className={sheet.pull} work={work} pins={pins} emptyHint={`Pin one of your quotes and it stays here, at the top of ${work.title}.`} />}
        </section>
        <div className={sheet.body}>
          <div className={sheet.main}>
            <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-quotes-heading">
              <WritingPanel
                headingId="work-quotes-heading"
                quoteCount={highlights.length}
                noteCount={standaloneNotes.length}
                notes={standaloneNotes.map((note) => <NoteCard key={note.id} note={note} readOnly={work.archived} onSaved={() => undefined} />)}
                quotes={(
                  <HighlightBrowser
                    bookId={work.id}
                    version={quotesVersion}
                    empty={(
                      <Empty title="No quotes yet" level="h3">
                        <p className="ll-muted">Keep a line from {work.title} you want to remember. Pin your favourite to the top of this page.</p>
                      </Empty>
                    )}
                  />
                )}
              />
            </section>
            {adapter.childMedium === "episode" && <Episodes show={work} />}
          </div>
          <aside className={sheet.side}>
            <WorkDetails work={work} onWorkChanged={onWorkChanged} />
            <WorkCredits work={work} />
            <RelatedWorks work={work} />
          </aside>
        </div>
      </div>
    </QuotePinsProvider>
  );
}

type WritingTab = "all" | "quotes" | "notes";

/**
 * "Your writing": a work's quotes and its notes on the whole, together or apart.
 * The head carries the tabs; only the chosen part is mounted.
 */
export function WritingPanel({ headingId, quoteCount, noteCount, quotes, notes, label = "Your writing" }: {
  readonly headingId: string;
  readonly quoteCount: number;
  readonly noteCount: number;
  readonly quotes: ReactNode;
  readonly notes: ReactNode;
  readonly label?: string;
}) {
  const [tab, setTab] = useState<WritingTab>("all");
  const tabs: readonly (readonly [WritingTab, string, number])[] = [["all", "All", quoteCount + noteCount], ["quotes", "Quotes", quoteCount], ["notes", "Reflections", noteCount]];
  return (
    <>
      <div className={sheet.panelHead}>
        <h2 id={headingId} className="ui-label">{label}</h2>
        <div className="ui-tabs" role="tablist" aria-label="Your writing">
          {tabs.map(([value, name, count]) => (
            <button key={value} type="button" role="tab" className="ui-tab" aria-selected={tab === value} onClick={() => setTab(value)}>{name} {count}</button>
          ))}
        </div>
      </div>
      {tab !== "quotes" && notes}
      {tab !== "notes" && quotes}
    </>
  );
}

/** Who made the work, in its own words: "Directed by …", "Written by …", "Starring …" (the first two). */
function Byline({ work }: { readonly work: Work }) {
  const credits = "credits" in work.details ? work.details.credits ?? [] : [];
  const named = (roles: RegExp, limit = 3) => credits.filter((credit) => roles.test(credit.role)).slice(0, limit).map((credit) => credit.name);
  const lead = work.medium === "film" || work.medium === "episode" ? "Directed by" : work.medium === "show" ? "Created by" : "by";
  const parts: (readonly [string, readonly string[]])[] = [
    [lead, work.authors],
    ...(work.medium === "film" || work.medium === "episode" ? [["Written by", named(/^writer$/iu)] as const] : []),
    ...(work.medium === "film" || work.medium === "episode" || work.medium === "show" ? [["Starring", named(/cast/iu, 2)] as const] : []),
  ];
  const shown = parts.filter(([, names]) => names.length > 0);
  if (shown.length === 0) return null;
  return (
    <p className={sheet.byline} data-byline>
      {shown.map(([label, names]) => <span key={label}>{label} <b>{authorsLabel(names)}</b></span>)}
    </p>
  );
}

/** A work's few big numbers under its title: "292 passages · 1 reflection". */
export function Counts({ items }: { readonly items: readonly (readonly [one: string, many: string, value: number])[] }) {
  return (
    <dl className={sheet.counts} aria-label="Counts">
      {items.map(([one, many, value]) => (
        <div key={many}><dt>{value === 1 ? one : many}</dt><dd>{value.toLocaleString()}</dd></div>
      ))}
    </dl>
  );
}

/** "Koji Yakusho" → "KY": a face for a name until credits carry pictures. */
const initials = (name: string) => name.split(/\s+/u).filter(Boolean).map((part) => [...part][0]).slice(0, 2).join("").toLocaleUpperCase();

/** Who made the work, grouped in the order its medium names roles. */
function WorkCredits({ work }: { readonly work: Work }) {
  const credits = "credits" in work.details ? work.details.credits ?? [] : [];
  const groups = getWorkAdapter(work.medium).creditRoles
    .map((role) => [role, credits.filter((credit) => credit.role === role)] as const)
    .filter(([, people]) => people.length > 0);
  if (groups.length === 0) return null;
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-credits-heading">
      <h2 id="work-credits-heading" className="ui-label">Credits</h2>
      <dl className={sheet.credits}>
        {groups.map(([role, people]) => (
          <div key={role}>
            <dt>{role}</dt>
            {people.map((person, index) => (
              <dd key={`${person.name}-${index}`}>
                <span className={sheet.avatar} aria-hidden="true">{initials(person.name)}</span>
                <span><b>{person.name}</b>{person.character && <small>{person.character}</small>}</span>
              </dd>
            ))}
          </div>
        ))}
      </dl>
    </section>
  );
}

/** How a link reads from each end: "Adaptation of" from the adaptation, "Adapted as" from its source. */
const LINK_WORDS: Readonly<Record<Exclude<WorkLinkKind, "contains">, { readonly from: string; readonly to: string }>> = {
  adaptation: { from: "Adaptation of", to: "Adapted as" },
  "same-story": { from: "Same story as", to: "Same story as" },
  sequel: { from: "Sequel to", to: "Followed by" },
  series: { from: "Same series as", to: "Same series as" },
};

function linkWords(link: WorkLink, fromHere: boolean, other: Work): string {
  if (link.kind === "contains") return fromHere ? getWorkAdapter(other.medium).label : "Part of";
  return LINK_WORDS[link.kind][fromHere ? "from" : "to"];
}

/** The most related works a page lists; linking more is allowed, showing them all is not. */
const RELATED_LIMIT = 50;

/** Works linked to this one. Each keeps its own writing; the list only points across. */
export function RelatedWorks({ work }: { readonly work: Work }) {
  const [related, setRelated] = useState<readonly { readonly link: WorkLink; readonly words: string; readonly other: Work }[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    // A bonus beside the writing: if the links cannot be read, the page still shows.
    void Promise.resolve().then(async () => {
      const { items } = await window.leaflogue.works.listLinks(work.id, { limit: RELATED_LIMIT });
      // A show's own episodes have their own panel; from an episode, its show still reads "Part of".
      const rows = await Promise.all(items.filter((link) => !(link.kind === "contains" && link.fromWorkId === work.id)).map(async (link) => {
        const fromHere = link.fromWorkId === work.id;
        const other = await window.leaflogue.works.get(fromHere ? link.toWorkId : link.fromWorkId);
        return other ? [{ link, words: linkWords(link, fromHere, other), other }] : [];
      }));
      if (active) setRelated(rows.flat());
    }).catch(() => undefined);
    return () => { active = false; };
  }, [work.id, version]);
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-related-heading">
      <div className={sheet.panelHead}>
        <h2 id="work-related-heading" className="ui-label">Related works</h2>
        <Dialog label="Link a work" title={`Link ${work.title} to another work`} icon={Plus} iconOnly>
          {(close) => <LinkWorkForm work={work} onClose={close} onLinked={() => { setVersion((value) => value + 1); close(); }} />}
        </Dialog>
      </div>
      {related.length === 0 && <p className="ll-muted">Link a book and its film, a sequel, or another telling of the same story.</p>}
      <ul className={sheet.related}>
        {related.map(({ link, words, other }) => (
          <li key={link.id}>
            <a href={href.page(other)}>
              <Cover book={other} />
              <span>
                <small>{words}</small>
                <b>{other.title}</b>
                <span>{[getWorkAdapter(other.medium).label, other.authors.length > 0 ? authorsLabel(other.authors) : undefined].filter(Boolean).join(" · ")}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Each relation as this work's sentence, and which end of the stored link this work takes. */
const RELATIONS = [
  { value: "adaptation:from", label: "is an adaptation of" },
  { value: "adaptation:to", label: "was adapted as" },
  { value: "same-story:from", label: "tells the same story as" },
  { value: "sequel:from", label: "is a sequel to" },
  { value: "sequel:to", label: "is followed by" },
  { value: "series:from", label: "is in the same series as" },
] as const;
type Relation = (typeof RELATIONS)[number]["value"];

/** The most matches the picker lists; a few more letters narrow the rest. */
const MATCH_LIMIT = 20;

function LinkWorkForm({ work, onClose, onLinked }: { readonly work: Work; readonly onClose: () => void; readonly onLinked: () => void }) {
  const [relation, setRelation] = useState<Relation>("adaptation:from");
  const [works, setWorks] = useState<readonly Work[]>();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<WorkId>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    listAllWorks().then(
      (all) => { if (active) setWorks(all.filter(({ id }) => id !== work.id)); },
      () => { if (active) setError("Your library couldn't be read just now. Close this and try again."); },
    );
    return () => { active = false; };
  }, [work.id]);
  const needle = query.trim().toLocaleLowerCase();
  const found = needle && works
    ? works.filter((other) => [other.title, ...other.authors].some((text) => text.toLocaleLowerCase().includes(needle)))
    : [];
  const matches = found.slice(0, MATCH_LIMIT);
  async function link() {
    if (!chosen) return;
    const [kind, end] = relation.split(":") as [Exclude<WorkLinkKind, "contains">, "from" | "to"];
    setPending(true);
    setError("");
    try {
      await window.leaflogue.works.createLink(end === "from"
        ? { kind, fromWorkId: work.id, toWorkId: chosen }
        : { kind, fromWorkId: chosen, toWorkId: work.id });
      onLinked();
    } catch {
      setError("These works couldn't be linked. They may already be linked this way, or one was archived.");
      setPending(false);
    }
  }
  return (
    <form className={styles.form} aria-label="Link a work" onSubmit={(event) => { event.preventDefault(); void link(); }}>
      <div className="ll-label">
        <span>{work.title}</span>
        <Select className="ll-field" aria-label="Relation" value={relation} disabled={pending} onValueChange={(value) => setRelation(value as Relation)}>
          {RELATIONS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
        </Select>
      </div>
      <label className="ll-label">
        Find a work
        <input
          className="ll-field"
          type="search"
          placeholder="Title or creator…"
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          value={query}
          disabled={pending}
          onChange={(event) => { setQuery(event.target.value); setChosen(undefined); }}
        />
      </label>
      {works === undefined && !error && <p role="status" className="ll-muted">Reading your library…</p>}
      {needle && works && (
        <fieldset className={sheet.matches} disabled={pending}>
          <legend className="ll-label">Choose the work</legend>
          {matches.map((other) => (
            <label key={other.id}>
              <input type="radio" name="link-work" value={other.id} checked={chosen === other.id} onChange={() => setChosen(other.id)} />
              <span>
                <b>{other.title}</b>
                <small>{[getWorkAdapter(other.medium).label, other.authors.length > 0 ? authorsLabel(other.authors) : undefined].filter(Boolean).join(" · ")}</small>
              </span>
            </label>
          ))}
          {matches.length === 0 && <p className="ll-muted">Nothing in your library matches “{query.trim()}”.</p>}
          {found.length > MATCH_LIMIT && <p className="ll-muted">Showing the first {MATCH_LIMIT} of {found.length.toLocaleString()} matches. Type more of the title to narrow them.</p>}
        </fieldset>
      )}
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <button className="ll-button" disabled={!chosen || pending}>{pending ? "Linking…" : "Link"}</button>
        <button type="button" className="ll-button-secondary" disabled={pending} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function WorkDetails({ work, onWorkChanged }: { readonly work: Work; readonly onWorkChanged: (work: Work) => void }) {
  const adapter = getWorkAdapter(work.medium);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function setStatus(status: ReadingStatus) {
    setPending(true);
    setError("");
    try {
      const change = await window.leaflogue.works.setStatus({ id: work.id, status, expectedRevision: work.revision });
      onWorkChanged(change.work);
    } catch {
      setError("The status changed elsewhere before it could be saved. Reload and try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-details-heading">
      <div className={sheet.panelHead}>
        <h2 id="work-details-heading" className="ui-label">{adapter.label} details</h2>
        {work.medium !== "book" && (
          <Dialog label="Edit details" title={`Edit ${adapter.label.toLocaleLowerCase()} details`} icon={Pencil} iconOnly>
            {(close) => <WorkForm medium={work.medium} work={work} onClose={close} onSaved={onWorkChanged} />}
          </Dialog>
        )}
      </div>
      <dl className={sheet.details}>
        {adapter.statuses.length > 0 && work.status && (
          <>
            <dt>Status</dt>
            <dd>
              <Select className="ll-field" aria-label="Status" value={work.status} disabled={pending} onValueChange={(value) => void setStatus(value as ReadingStatus)}>
                {adapter.statuses.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </Select>
            </dd>
          </>
        )}
      </dl>
      <InlineError>{error}</InlineError>
      <Dialog label="Change medium" title="Change what this is" secondary triggerClassName={`ll-text-button ${sheet.quietAction}`}>
        {(close) => <ChangeMedium work={work} onClose={close} onChanged={onWorkChanged} />}
      </Dialog>
    </section>
  );
}
