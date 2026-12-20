import { LIBRARY_EVENT, useLibraryVersion } from "../library-changes";
import { bookDescriptionText } from "../book-description";
import { MarkdownText } from "./MarkdownText";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BookId, Highlight, HighlightId, Note, NoteId, ReadingStatus, ReflectionListEntry, ResolvedCoverImage, Work, WorkContents, WorkId, WorkLink, WorkLinkKind } from "@leaflogue/contracts";
import { WORK_MEDIA } from "@leaflogue/contracts";
import { containedPlace, getWorkAdapter, statusLabelFor, workLabel } from "@leaflogue/domain";
import { Icon, Select, SelectItem } from "@leaflogue/ui";
import { useWorkEditable } from "../host";
import { href } from "../router";
import { useAppStateContribution } from "../app-state";
import { AddHighlight, HighlightBrowser } from "./Highlights";
import { Pencil, Plus, Shapes, StickyNote } from "./icons";
import { NoteCard, NoteForm } from "./PassageForms";
import { ChangeMedium } from "./ChangeMedium";
import { AlbumTracks } from "./AlbumTracks";
import { Episodes } from "./Episodes";
import { useContainedWorks, type ContainedEntry } from "./contained-works";
import { formatDuration, WorkForm } from "./WorkForm";
import { changeMembership, OrganizationPickers, ShelfMenu, useShelfActions, useWorkOrganization } from "./work-shelf";
import { PinnedQuote, QuotePinsProvider, useWorkPins } from "./quote-pins";
import { ArtStage, artStyle, authorsLabel, countOf, Cover, Dialog, Empty, InlineError, useCrumb } from "./shared";
import { listAllWorks } from "./works-list";
import styles from "./knowledge.module.css";
import { WorkSkeleton } from "./skeletons";
import sheet from "./work.module.css";
import { onAnnotationsChanged } from "./annotations-changed";

/** The page of a film, show, album, song or game. Books keep their reader-backed BookPage. */
export function WorkPage({ workId, focusHighlightId, focusNoteId }: {
  readonly workId: WorkId;
  /** The quote or reflection a link opened, brought into view and lit for a moment. */
  readonly focusHighlightId?: HighlightId;
  readonly focusNoteId?: NoteId;
}) {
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
      // Nothing back means the work was deleted, perhaps in another window: show that rather than what was.
      void Promise.resolve().then(() => window.leaflogue.works.getContents(workId)).then((next) => { if (active) setContents(next ?? null); }, () => undefined);
    };
    const stop = onAnnotationsChanged(changed);
    window.addEventListener(LIBRARY_EVENT, changed);
    return () => { active = false; stop(); window.removeEventListener(LIBRARY_EVENT, changed); };
  }, [workId]);
  const work = contents?.work;
  const holder = useHolder(work);
  useCrumb(work?.title, holder ? { label: holder.title, href: href.page(holder) } : undefined);
  // The Assistant, when the reader lets it, knows which work "this" is.
  useAppStateContribution(work ? { work: { id: work.id, title: work.title, medium: work.medium } } : undefined);

  if (contents === undefined) {
    if (!loadFailed) return <WorkSkeleton />;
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
  return <LoadedWork work={work} highlights={contents.highlights} standaloneNotes={contents.standaloneNotes} onWorkChanged={replaceWork} {...(focusHighlightId ? { focusHighlightId } : {})} {...(focusNoteId ? { focusNoteId } : {})} />;
}

/** The show or album an episode or song is in, read once its page opens; undefined for anything else. */
function useHolder(work: Work | undefined): Work | undefined {
  const [holder, setHolder] = useState<Work>();
  const id = work?.id;
  const contained = work !== undefined && WORK_MEDIA.some((medium) => getWorkAdapter(medium).childMedium === work.medium);
  useEffect(() => {
    setHolder(undefined);
    if (!id || !contained) return;
    let active = true;
    void window.leaflogue.works.listLinks(id, { limit: 200 })
      .then(({ items }) => {
        const link = items.find((item) => item.kind === "contains" && item.toWorkId === id);
        return link ? window.leaflogue.works.get(link.fromWorkId) : undefined;
      })
      .then((parent) => { if (active) setHolder(parent ?? undefined); }, () => undefined);
    return () => { active = false; };
  }, [id, contained]);
  return holder;
}

function LoadedWork({ work, highlights, standaloneNotes, onWorkChanged, focusHighlightId, focusNoteId }: {
  readonly work: Work;
  readonly focusHighlightId?: HighlightId;
  readonly focusNoteId?: NoteId;
  readonly highlights: readonly Highlight[];
  readonly standaloneNotes: readonly Note[];
  readonly onWorkChanged: (work: Work) => void;
}) {
  const adapter = getWorkAdapter(work.medium);
  const statusWord = statusLabelFor(work.medium, work.status);
  const [quotesVersion, setQuotesVersion] = useState(0);
  // A quote kept anywhere (this page's form, or a line chosen in the side panel) refreshes the list once.
  useEffect(() => {
    const changed = () => setQuotesVersion((value) => value + 1);
    return onAnnotationsChanged(changed);
  }, []);
  // An archived work is kept, not worked on: no new writing, pins or edits until it is restored.
  // Where this medium can't be changed (the web app, for now), the page only reads: its
  // pinned quote, episodes, tracks and related works show, without ways to change them.
  const editable = useWorkEditable(work);
  const readOnly = work.archived || !editable;
  const pins = useWorkPins(work.archived ? undefined : work, highlights, onWorkChanged);
  const [shelfError, setShelfError] = useState("");
  const shelf = useShelfActions(work, {
    noun: workLabel(work).toLocaleLowerCase(),
    onRestored: async () => { const latest = await window.leaflogue.works.get(work.id); if (latest) onWorkChanged(latest); },
    onError: setShelfError,
  });
  const [art, setArt] = useState<ResolvedCoverImage>();
  const showArt = useCallback((next: ResolvedCoverImage | undefined) => setArt(next), []);
  // A show's or album's page also gathers its episodes' or songs' writing; only the desktop app keeps the links.
  const contained = useContainedWriting(work, editable && adapter.childMedium !== undefined);
  return (
    <QuotePinsProvider value={readOnly ? undefined : pins}>
      <div className={`${styles.knowledgePage} ${sheet.page}`} data-work-page="" style={artStyle(art)}>
        <ArtStage art={art} />
        <section className={sheet.hero}>
          <div className={sheet.heroCover}><Cover book={work} onArt={showArt} /></div>
          <div className={sheet.heroText}>
            <p className={sheet.eyebrow}>
              {(work.archived || statusWord) && <span className={sheet.chip}>{work.archived ? "Archived" : statusWord}</span>}
              <span>{[workLabel(work), work.releaseYear].filter(Boolean).join(" · ")}</span>
            </p>
            <h1 className={`font-reader ${sheet.title}`}>{work.title}</h1>
            <Byline work={work} />
            <div className={sheet.actions}>
              {!readOnly && <>
                <AddHighlight bookId={work.id} medium={work.medium} onSaved={() => undefined} />
                <Dialog label="Write reflection" title="Write a reflection" icon={StickyNote} triggerClassName="ll-button-secondary ll-button-square" iconOnly>
                  {(close) => <NoteForm bookId={work.id} onClose={close} onSaved={() => undefined} />}
                </Dialog>
              </>}
              {editable && <ShelfMenu archived={work.archived} actions={shelf} />}
            </div>
            <InlineError>{shelfError}</InlineError>
            {shelf.confirmDialog}
          </div>
          {pins && <PinnedQuote className={sheet.pull} pins={pins} />}
        </section>
        <div className={sheet.body}>
          <div className={sheet.main}>
            <section className={sheet.writing} aria-label="Quotes and reflections">
              <WritingPanel
                quoteCount={highlights.length + contained.quoteCount}
                noteCount={standaloneNotes.length + contained.reflections.length}
                notes={<>
                  {standaloneNotes.map((note) => <NoteCard key={note.id} note={note} readOnly={readOnly} onSaved={() => undefined} focused={note.id === focusNoteId} />)}
                  {contained.reflections.map((reflection) => (
                    <div key={reflection.id} className={sheet.containedEntry}>
                      <ContainedPlace label={contained.places.get(reflection.bookId) ?? reflection.bookTitle}
                        href={href.page({ id: reflection.bookId, medium: reflection.medium ?? "book" }, { noteId: reflection.id })} />
                      <NoteCard note={reflection} readOnly={readOnly} onSaved={contained.reload} />
                    </div>
                  ))}
                </>}
                quotes={({ head, before }) => (
                  <HighlightBrowser
                    head={head}
                    before={before}
                    bookId={work.id}
                    {...(contained.enabled ? { contained: contained.places } : {})}
                    version={quotesVersion}
                    readOnly={readOnly}
                    {...(focusHighlightId ? { focusHighlightId } : {})}
                  />
                )}
                empty={(
                  <Empty title="No quotes yet" level="h3">
                    <p className="ll-muted">Keep a line from {work.title} you want to remember. Pin your favourite to the top of this page.</p>
                  </Empty>
                )}
              />
            </section>
            {/* Episodes, tracks and related works are links between works, which only the desktop app changes for now. */}
            {adapter.childMedium === "episode" && <Episodes show={work} readOnly={!editable} onShowChanged={onWorkChanged} />}
            {work.medium === "album" && <AlbumTracks album={work} readOnly={!editable} />}
          </div>
          <aside className={sheet.side}>
            <WorkDetails work={work} editable={editable} onWorkChanged={onWorkChanged} />
            <YourNumbers quotes={highlights.length + contained.quoteCount}
              reflections={standaloneNotes.length + contained.reflections.length + highlights.reduce((sum, highlight) => sum + highlight.notes.length, 0)} />
            <WorkCredits work={work} />
            <RelatedWorks work={work} readOnly={!editable} />
          </aside>
        </div>
      </div>
    </QuotePinsProvider>
  );
}

/** "S1·E2 · The Green Seat": where a contained work sits, then its title. */
function placeLabel({ link, work }: ContainedEntry): string {
  return [containedPlace(link), work.title].filter(Boolean).join(" · ");
}

/** The episode or song a gathered reflection belongs to, linking to it there. */
export function ContainedPlace({ label, href: target }: { readonly label: string; readonly href: string }) {
  return <a className={sheet.containedPlace} href={target}>{label}</a>;
}

/** The most reflections gathered from a parent's episodes or songs. */
const CONTAINED_REFLECTIONS = 500;

/**
 * The writing kept on the works inside this one (a show's episodes, an
 * album's songs): their quote count, their reflections, and each one's place
 * label by work. Every entry still belongs, and is counted, at its own work.
 */
function useContainedWriting(work: Work, enabled: boolean) {
  const { entries } = useContainedWorks(work, enabled);
  const [reflections, setReflections] = useState<readonly ReflectionListEntry[]>([]);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    return onAnnotationsChanged(reload);
  }, [reload]);
  useEffect(() => {
    let active = true;
    const library = window.leaflogue.library;
    if (!enabled || !library.listReflections) { setReflections([]); return; }
    void (async () => {
      const found: ReflectionListEntry[] = [];
      for (let offset = 0; offset < CONTAINED_REFLECTIONS; offset += 100) {
        const page = await library.listReflections!({ bookId: work.id, includeContained: true, offset, limit: 100 });
        found.push(...page.entries.filter(({ bookId }) => bookId !== work.id));
        if (!page.hasMore) break;
      }
      if (active) setReflections(found);
    })().catch(() => undefined);
    return () => { active = false; };
  }, [work.id, enabled, version]);
  const places = useMemo(() => new Map<BookId, string>((entries ?? []).map((entry) => [entry.work.id, placeLabel(entry)])), [entries]);
  return {
    enabled,
    places,
    reflections,
    reload,
    quoteCount: (entries ?? []).reduce((sum, entry) => sum + entry.work.highlightCount, 0),
  };
}

type WritingTab = "all" | "quotes" | "notes";

/**
 * A work's quotes and its notes on the whole, together or apart. The tabs
 * name each part and count it; only the chosen part is mounted. Controls
 * appear only once there is something for them to act on: a work with no
 * writing shows its empty state alone, and an empty part of a work with
 * writing is a quiet line, not a section. Writing a reflection is the hero's
 * action, so nothing here offers it a second time.
 */
export function WritingPanel({ quoteCount, noteCount, quotes, notes, empty }: {
  readonly quoteCount: number;
  readonly noteCount: number;
  /**
   * The quotes' browser, given the tabs to set beside its toolbar in one card
   * and the reflections to show between that card and the quotes.
   */
  readonly quotes: (slots: { readonly head: ReactNode; readonly before: ReactNode }) => ReactNode;
  /** The reflections, shown only while there are some. */
  readonly notes: ReactNode;
  /** What a work with no quotes and no reflections shows instead of the tabs. */
  readonly empty: ReactNode;
  }) {
  const [tab, setTab] = useState<WritingTab>("all");
  if (quoteCount + noteCount === 0) return <>{empty}</>;
  const tabs: readonly (readonly [WritingTab, string, number])[] = [["all", "All", quoteCount + noteCount], ["quotes", "Quotes", quoteCount], ["notes", "Reflections", noteCount]];
  const head = (
    <div className={sheet.panelHead}>
      <div className="ui-tabs" role="tablist" aria-label="Show">
        {tabs.map(([value, name, count]) => (
          <button key={value} type="button" role="tab" className="ui-tab" aria-selected={tab === value} onClick={() => setTab(value)}>{name} {count}</button>
        ))}
      </div>
    </div>
  );
  const reflections = tab !== "quotes" && (noteCount > 0 ? notes : tab === "notes" && <p className={sheet.emptyPart}>No reflections yet.</p>);
  // With quotes on show, the tabs join their toolbar; otherwise the tabs make the card alone.
  if (tab !== "notes" && quoteCount > 0) return <>{quotes({ head, before: reflections })}</>;
  return (
    <>
      <div className={`ui-panel ${sheet.writingHead}`}>{head}</div>
      {reflections}
      {tab !== "notes" && <p className={sheet.emptyPart}>No quotes yet.</p>}
    </>
  );
}

/** Who made the work, in its own words: "Directed by …", "Written by …", "Starring …" (the first two). */
function Byline({ work }: { readonly work: Work }) {
  const credits = "credits" in work.details ? work.details.credits ?? [] : [];
  const { lead, rows } = getWorkAdapter(work.medium).byline;
  const parts: (readonly [string, readonly string[]])[] = [
    [lead, work.authors],
    ...rows.map(({ label, roles, limit = 3 }) => [label, credits.filter((credit) => roles.includes(credit.role)).slice(0, limit).map((credit) => credit.name)] as const),
  ];
  const shown = parts.filter(([, names]) => names.length > 0);
  if (shown.length === 0) return null;
  return (
    <p className={sheet.byline} data-byline>
      {shown.map(([label, names]) => <span key={label}>{label} <b>{authorsLabel(names)}</b></span>)}
    </p>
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
  if (link.kind === "contains") return fromHere ? workLabel(other) : "Part of";
  return LINK_WORDS[link.kind][fromHere ? "from" : "to"];
}

/** The most related works a page lists; linking more is allowed, showing them all is not. */
const RELATED_LIMIT = 50;

/** Works linked to this one. Each keeps its own writing; the list only points across. */
/** Works linked to this one. `readOnly` where links can't be changed here: then only existing links show. */
export function RelatedWorks({ work, readOnly = false }: { readonly work: Work; readonly readOnly?: boolean }) {
  const [related, setRelated] = useState<readonly { readonly link: WorkLink; readonly words: string; readonly other: Work }[]>([]);
  const [localVersion, setVersion] = useState(0);
  const version = localVersion + useLibraryVersion();
  useEffect(() => {
    let active = true;
    // A bonus beside the writing: if the links cannot be read, the page still shows.
    void Promise.resolve().then(async () => {
      const { items } = await window.leaflogue.works.listLinks(work.id, { limit: RELATED_LIMIT });
      // A show's own episodes have their own panel; from an episode, its show still reads "Part of".
      const shown = items.filter((link) => !(link.kind === "contains" && link.fromWorkId === work.id));
      const otherId = (link: WorkLink) => link.fromWorkId === work.id ? link.toWorkId : link.fromWorkId;
      // The other works in one read where the host can, not one per link.
      const bridge = window.leaflogue.works;
      const others = bridge.getMany
        ? await bridge.getMany(shown.map(otherId))
        : (await Promise.all(shown.map((link) => bridge.get(otherId(link))))).filter((other): other is Work => other !== undefined);
      const byId = new Map(others.map((other) => [other.id, other]));
      const rows = shown.flatMap((link) => {
        const other = byId.get(otherId(link));
        return other ? [{ link, words: linkWords(link, link.fromWorkId === work.id, other), other }] : [];
      });
      if (active) setRelated(rows);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [work.id, version]);
  if (readOnly && related.length === 0) return null;
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-related-heading">
      <div className={sheet.panelHead}>
        <h2 id="work-related-heading" className="ui-label">Related works</h2>
        {!readOnly && <Dialog label="Link a work" title={`Link ${work.title} to another work`} icon={Plus} iconOnly>
          {(close) => <LinkWorkForm work={work} onClose={close} onLinked={() => { setVersion((value) => value + 1); close(); }} />}
        </Dialog>}
      </div>
      {related.length === 0 && <p className="ll-muted">None yet.</p>}
      <ul className={sheet.related}>
        {related.map(({ link, words, other }) => (
          <li key={link.id}>
            <a href={href.page(other)}>
              <Cover book={other} />
              <span>
                <small>{words}</small>
                <b>{other.title}</b>
                <span>{[workLabel(other), other.authors.length > 0 ? authorsLabel(other.authors) : undefined].filter(Boolean).join(" · ")}</span>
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
                <small>{[workLabel(other), other.authors.length > 0 ? authorsLabel(other.authors) : undefined].filter(Boolean).join(" · ")}</small>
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

/** How much the reader kept from this work, as the mock's side card shows it: icons and counts, no more. */
export function YourNumbers({ quotes, reflections }: { readonly quotes: number; readonly reflections: number }) {
  if (quotes + reflections === 0) return null;
  return (
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-numbers-heading">
      <h2 id="work-numbers-heading" className="ui-label">Your numbers</h2>
      <p className={sheet.numbers}>
        <span><Icon name="passages" size={14} aria-hidden="true" />{countOf(quotes, "quote")}</span>
        <span><Icon name="note" size={14} aria-hidden="true" />{countOf(reflections, "reflection")}</span>
      </p>
    </section>
  );
}

function WorkDetails({ work, editable, onWorkChanged }: { readonly work: Work; readonly editable: boolean; readonly onWorkChanged: (work: Work) => void }) {
  const adapter = getWorkAdapter(work.medium);
  const organization = useWorkOrganization(work.id);
  // The facts the editor keeps, shown in the medium's own field names.
  const details = work.details as { readonly version?: string; readonly durationSeconds?: number; readonly platforms?: readonly string[] };
  const facts = [
    ["Running time", details.durationSeconds === undefined ? undefined : `${formatDuration(details.durationSeconds, work.medium)}${work.medium === "recording" || details.durationSeconds % 60 !== 0 ? "" : " min"}`],
    ["Version", details.version],
    ["Platforms", details.platforms?.join(", ")],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));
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
    <section className={`ui-panel ${sheet.panel}`} aria-labelledby="work-details-heading" data-details>
      <div className={sheet.panelHead}>
        <h2 id="work-details-heading" className="ui-label">{workLabel(work)} details</h2>
        {work.medium !== "book" && !work.archived && editable && (
          <Dialog label="Edit details" title={`Edit ${workLabel(work).toLocaleLowerCase()} details`} icon={Pencil} iconOnly>
            {(close) => <WorkForm medium={work.medium} work={work} onClose={close} onSaved={onWorkChanged} />}
          </Dialog>
        )}
      </div>
      <dl className={sheet.details}>
        {adapter.statuses.length > 0 && work.status && !work.archived && (
          <>
            <dt>Status</dt>
            <dd>
              {!editable ? statusLabelFor(work.medium, work.status) : <Select className="ll-field" aria-label="Status" value={work.status} disabled={pending} onValueChange={(value) => void setStatus(value as ReadingStatus)}>
                {adapter.statuses.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </Select>}
            </dd>
          </>
        )}
        {facts.map(([term, value]) => <Fragment key={term}><dt>{term}</dt><dd>{value}</dd></Fragment>)}
      </dl>
      <OrganizationPickers className={sheet.disclosure} collections={organization.collections} tags={organization.tags} organization={organization.organization}
        disabled={work.archived || organization.failed || !editable}
        onChange={async (kind, ids) => {
          try { organization.setOrganization(await changeMembership(work.id, kind, organization.organization, kind === "collection" ? organization.collections : organization.tags, ids)); }
          catch { setError("That change couldn't be saved. Reload and try again."); organization.reload(); }
        }} />
      {work.description && (
        <details className={`ll-disclosure ${sheet.disclosure}`}>
          <summary>Description</summary>
          <MarkdownText className={sheet.description} text={bookDescriptionText(work.description)} />
        </details>
      )}
      <InlineError>{error}</InlineError>
      {!work.archived && editable && <Dialog label="Change medium" title="Change what this is" icon={Shapes} triggerClassName={sheet.quietAction}>
        {(close) => <ChangeMedium work={work} onClose={close} onChanged={onWorkChanged} />}
      </Dialog>}
    </section>
  );
}
