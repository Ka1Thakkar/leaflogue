import { useDraftForm } from "../drafts";
import { DestinationActions } from "./DestinationActions";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { onAnnotationsChanged } from "./annotations-changed";
import { Network, Pencil, Plus, Trash2, X } from "../components/icons";
import type { BookId, Thread, ThreadDetails, ThreadId, ThreadPassage, Work } from "@leaflogue/contracts";
import { listAllWorks } from "./works-list";
import { Icon, StatTile, TitleRow } from "@leaflogue/ui";
import { href, navigate } from "../router";
import { MarkdownText, PlainText } from "./MarkdownText";
import { useConfirm } from "./Confirm";
import { countOf, Cover, Empty, InlineError, useCrumb } from "./shared";
import styles from "./threads.module.css";
import { RowsSkeleton, ThreadsSkeleton } from "./skeletons";
import { useAction } from "./useAction";

const shortDate = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** What a thread's passages add up to, for the list and the tiles. */
interface ThreadFigures {
  readonly books: number;
  readonly lastAdded?: number;
}

/** The list's figures for every thread and across them. */
interface ListFigures {
  readonly threads: ReadonlyMap<ThreadId, ThreadFigures>;
  readonly connected: number;
  readonly threaded: number;
}

/** Without the library's own count, the figures worked out from every thread's passages. */
function figuresFromDetails(found: readonly ThreadDetails[]): ListFigures {
  const passages = found.flatMap(({ passages }) => passages);
  return {
    threads: new Map(found.map((entry) => [entry.thread.id, figuresOf(entry)])),
    connected: new Set(passages.map(({ bookId }) => bookId)).size,
    threaded: new Set(passages.map(({ highlightId }) => highlightId)).size,
  };
}

function figuresOf(details: ThreadDetails | undefined): ThreadFigures {
  if (!details) return { books: 0 };
  const lastAdded = details.passages.reduce<number | undefined>((latest, { addedAt }) => latest === undefined || addedAt > latest ? addedAt : latest, undefined);
  return { books: new Set(details.passages.map(({ bookId }) => bookId)).size, ...(lastAdded !== undefined ? { lastAdded } : {}) };
}

/** Threads beside the open one: a list of every thread, and the selected thread's passages. */
export function ThreadsPage({ selectedId }: { readonly selectedId?: ThreadId } = {}) {
  const [confirm, confirmDialog] = useConfirm();
  const [threads, setThreads] = useState<readonly Thread[]>();
  const [listFigures, setListFigures] = useState<ListFigures>();
  const [books, setBooks] = useState<ReadonlyMap<BookId, Work>>(new Map());
  const [totalPassages, setTotalPassages] = useState<number>();
  const [creating, setCreating] = useState(false);
  const { pending, error, setError, run } = useAction();

  const load = useCallback(async () => {
    let list: readonly Thread[];
    try {
      list = await window.leaflogue.threads.list();
      setThreads(list);
    } catch {
      setThreads((current) => current ?? []);
      setError("Leaflogue could not open your threads.");
      return;
    }
    // Everything below only adds detail; the list works without it.
    // Threads hold quotes from every medium, so every work counts.
    // The library counts the figures in one call where it can, rather than every thread being read.
    const bridge = window.leaflogue.threads;
    const figures = async (): Promise<ListFigures | undefined> => {
      if (bridge.overview) {
        const overview = await bridge.overview().catch(() => undefined);
        return overview && {
          threads: new Map(overview.threads.map(({ id, works, lastAddedAt }) => [id, { books: works, ...(lastAddedAt !== undefined ? { lastAdded: lastAddedAt } : {}) }])),
          connected: overview.connectedWorks,
          threaded: overview.threadedPassages,
        };
      }
      const found = await Promise.all(list.map((thread) => bridge.get(thread.id).catch(() => undefined)));
      // Totals read as a dash until every thread's passages are in, rather than a 0 that changes.
      return found.every(Boolean) ? figuresFromDetails(found as ThreadDetails[]) : undefined;
    };
    const [counted, shelf] = await Promise.all([figures(), listAllWorks().catch(() => undefined)]);
    setListFigures(counted);
    setBooks(new Map((shelf ?? []).map((work) => [work.id, work])));
    setTotalPassages(shelf?.reduce((sum, work) => sum + work.highlightCount, 0));
  }, [setError]);
  useEffect(() => { void load(); }, [load]);
  // A quote joining a thread elsewhere (such as a confirmed Assistant suggestion) shows here too.
  useEffect(() => onAnnotationsChanged(() => { void load(); }), [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    await run(async () => {
      const thread = await window.leaflogue.threads.create(formValues(form));
      target.dispatchEvent(new Event("leaflogue:draft-committed"));
      setCreating(false);
      await load();
      navigate(href.thread(thread.id));
    }, "That thread could not be saved. Its name must be unique and up to date.");
  }

  const figures = new Map((threads ?? []).map((thread) => [thread.id, listFigures?.threads.get(thread.id) ?? { books: 0 }]));
  // Most recently added to first; a thread nothing was added to yet goes by when it was made.
  const ordered = [...(threads ?? [])].sort((a, b) =>
    (figures.get(b.id)?.lastAdded ?? b.createdAt) - (figures.get(a.id)?.lastAdded ?? a.createdAt) || a.name.localeCompare(b.name));
  const selected = selectedId ?? ordered[0]?.id;
  const connected = listFigures?.connected ?? 0;
  const threaded = listFigures?.threaded ?? 0;
  const largest = ordered.reduce<Thread | undefined>((best, thread) => !best || thread.passageCount > best.passageCount ? thread : best, undefined);
  const share = totalPassages ? (threaded / totalPassages) * 100 : undefined;
  const counted = listFigures !== undefined;

  const newButton = <button className="ll-button" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" />New thread</button>;
  if (threads === undefined && !error) return <ThreadsSkeleton />;
  return (
    <div className={styles.page}>
      <TitleRow title="Threads" actions={threads && threads.length > 0 ? newButton : undefined} />
      {creating && <ThreadForm pending={pending} onSubmit={(event) => void create(event)} onCancel={() => setCreating(false)} />}
      <InlineError>{error}</InlineError>
      {threads === undefined ? null : threads.length === 0 && !selectedId ? (
        !creating && (
          <section className={styles.empty} aria-labelledby="empty-threads-title">
            <div className={styles.emptyLead}>
              <Network size={32} aria-hidden="true" />
              <h2 id="empty-threads-title">What keeps appearing in your reading?</h2>
              <button className="ll-button" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" />Create your first thread</button>
            </div>
            <ol className={styles.guide}>
              <li><span>01</span><div><strong>Name the idea</strong></div></li>
              <li><span>02</span><div><strong>Collect quotes</strong></div></li>
              <li><span>03</span><div><strong>Follow it across your library</strong></div></li>
            </ol>
          </section>
        )
      ) : (
        <>
          {threads.length > 0 && (
            <div className={styles.tiles}>
              <StatTile label="Threads" value={threads.length.toLocaleString()} />
              <StatTile label="Quotes in threads" value={counted ? threaded.toLocaleString() : "–"} sub={counted && share !== undefined ? `${share < 1 && share > 0 ? share.toFixed(1) : Math.round(share)}% of your quotes` : undefined} />
              <StatTile label="Works connected" value={counted ? connected.toLocaleString() : "–"} sub={counted && books.size > 0 ? `of ${books.size.toLocaleString()}` : undefined} />
              <StatTile label="Largest" tone="mark" value={(largest?.passageCount ?? 0).toLocaleString()} sub={largest?.name} />
            </div>
          )}
          <div className={styles.layout}>
            {threads.length > 0 && (
              <nav className={`ui-panel ${styles.list}`} aria-label="Your threads">
                <div className="ui-panel-head"><h2 className="ui-label">Your threads</h2><span className="ui-sub">Recently added</span></div>
                <ul>
                  {ordered.map((thread) => {
                    const { books: bookCount, lastAdded } = figures.get(thread.id) ?? { books: 0 };
                    return (
                      <li key={thread.id}>
                        <a href={href.thread(thread.id)} aria-current={thread.id === selected ? "page" : undefined}>
                          <strong>{thread.name}</strong>
                          {thread.description && <span className="ui-sub">{thread.description}</span>}
                          <dl>
                            <div><dt className="ui-label">Passages</dt><dd className="ui-number">{thread.passageCount.toLocaleString()}</dd></div>
                            <div><dt className="ui-label">Books</dt><dd className="ui-number">{bookCount.toLocaleString()}</dd></div>
                            <div><dt className="ui-label">Last added</dt><dd className="ui-number">{lastAdded ? shortDate(lastAdded) : "–"}</dd></div>
                          </dl>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            )}
            {selected && (
              <ThreadPanel
                key={selected}
                threadId={selected}
                books={books}
                onChanged={load}
                onDeleted={async () => { await load(); navigate(href.threads()); }}
                confirm={confirm}
              />
            )}
          </div>
        </>
      )}
      {confirmDialog}
    </div>
  );
}


function formValues(form: FormData) {
  return { name: String(form.get("name") ?? ""), description: String(form.get("description") ?? "").trim() || undefined };
}

function ThreadForm({ pending, initial, onSubmit, onCancel }: {
  readonly pending: boolean;
  readonly initial?: Thread;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onCancel: () => void;
}) {
  const { form: draftForm, save: saveDraft, revision: draftRevision, status: draftStatus } = useDraftForm(`thread:${initial?.id ?? "new"}`, initial?.revision);
  return (
    <form ref={draftForm} onInput={saveDraft} className={styles.form} onSubmit={(event) => { event.currentTarget.dataset.draftRevision = String(draftRevision() ?? ""); onSubmit(event); }}>
      {draftStatus}
      <label className="ll-label">Thread name<input autoFocus className="ll-field" name="name" required maxLength={120} defaultValue={initial?.name} placeholder="Power, exile, belonging…" /></label>
      <label className="ll-label">What connects these passages? <span className="ll-muted">Optional</span><textarea className="ll-field" name="description" rows={3} maxLength={1000} defaultValue={initial?.description} /></label>
      <div className={styles.actions}>
        <button className="ll-button" disabled={pending}>{pending ? "Saving…" : "Save thread"}</button>
        <button type="button" className="ll-button-secondary" onClick={onCancel}><X size={16} aria-hidden="true" />Cancel</button>
      </div>
    </form>
  );
}

/** A quote opens its work's page at the quote. */
function quoteHref(work: Work | undefined, bookId: BookId, highlightId?: ThreadPassage["highlightId"]): string {
  return work ? href.page(work, highlightId ? { highlightId } : undefined) : href.book(bookId, highlightId);
}

function Thumb({ book, title, href: link }: { readonly book?: Work; readonly title: string; readonly href?: string }) {
  const cover = <Cover book={book ?? { title, authors: [] }} />;
  // On a quote, the cover opens the work at that quote; the label names the quote's work.
  return link
    ? <a href={link} className={styles.thumb} data-thumb="" aria-label={`Open in ${title}`} title={`Open in ${title}`}>{cover}</a>
    : <span className={styles.thumb} data-thumb="">{cover}</span>;
}

function ThreadPanel({ threadId, books, onChanged, onDeleted, confirm }: {
  readonly threadId: ThreadId;
  readonly books: ReadonlyMap<BookId, Work>;
  readonly onChanged: () => Promise<void>;
  readonly onDeleted: () => Promise<void>;
  readonly confirm: ReturnType<typeof useConfirm>[0];
}) {
  const [thread, setThread] = useState<ThreadDetails | null>();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  // The works above the quotes narrow them to one work; choosing it again shows them all.
  const [only, setOnly] = useState<BookId>();
  const { pending, error, setError, run } = useAction();
  const load = useCallback(async () => {
    try {
      setThread((await window.leaflogue.threads.get(threadId)) ?? null);
    } catch {
      setThread((current) => current ?? null);
      setError("Leaflogue could not open this thread.");
    }
  }, [threadId, setError]);
  useEffect(() => { void load(); }, [load]);
  // A quote joining a thread elsewhere (such as a confirmed Assistant suggestion) shows here too.
  useEffect(() => onAnnotationsChanged(() => { void load(); }), [load]);
  useCrumb(thread?.thread.name);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!thread) return;
    const target = event.currentTarget;
    const form = new FormData(target);
    await run(async () => {
      await window.leaflogue.threads.update({ id: thread.thread.id, ...formValues(form), expectedRevision: Number(target.dataset.draftRevision) || thread.thread.revision });
      target.dispatchEvent(new Event("leaflogue:draft-committed"));
      setEditing(false);
      await Promise.all([load(), onChanged()]);
    }, "That thread could not be saved. Its name must be unique and up to date.");
  }

  async function remove() {
    if (!thread) return;
    const { name, id, revision } = thread.thread;
    if (!await confirm({
      title: "Delete thread?",
      message: `“${name}” will be deleted. The passages themselves will stay in your library.`,
      confirmLabel: "Delete thread",
      destructive: true,
    })) return;
    await run(async () => {
      await window.leaflogue.threads.delete({ id, expectedRevision: revision });
      await onDeleted();
    }, "That thread changed before it could be deleted. Review it and try again.");
  }

  async function removePassage(passage: ThreadPassage) {
    setRemoving(passage.highlightId);
    setError("");
    try {
      const [contents, memberships] = await Promise.all([
        window.leaflogue.library.getBookContents(passage.bookId),
        window.leaflogue.threads.getHighlightMembership(passage.bookId, passage.highlightId),
      ]);
      const highlight = contents?.highlights.find(({ id }) => id === passage.highlightId);
      if (!highlight) throw new Error("Passage is no longer available");
      await window.leaflogue.threads.setHighlightMembership({
        bookId: passage.bookId,
        highlightId: passage.highlightId,
        threadIds: memberships.filter((id) => id !== threadId),
        expectedHighlightRevision: highlight.revision,
      });
      await Promise.all([load(), onChanged()]);
    } catch {
      setError("That passage changed before it could be removed. Reload the thread and try again.");
    } finally {
      setRemoving(null);
    }
  }

  if (thread === undefined) return <section className={`ui-panel ${styles.detail}`}><RowsSkeleton label="Gathering passages…" /></section>;
  if (thread === null) {
    return (
      <section className={`ui-panel ${styles.detail}`}>
        <InlineError>{error}</InlineError>
        {!error && <Empty title="Thread not found"><p className="ll-muted">This thread may have been deleted. Its passages remain in your library.</p></Empty>}
      </section>
    );
  }

  const { passages } = thread;
  const perBook = new Map<BookId, { title: string; count: number }>();
  for (const passage of passages) {
    const entry = perBook.get(passage.bookId) ?? { title: passage.bookTitle, count: 0 };
    entry.count += 1;
    perBook.set(passage.bookId, entry);
  }
  const { name, description } = thread.thread;
  // A work whose last quote left the thread no longer narrows anything.
  const shown = only && perBook.has(only) ? passages.filter((passage) => passage.bookId === only) : passages;
  const filtering = perBook.size > 1;
  return (
    <section className={`ui-panel ${styles.detail}`} aria-labelledby="thread-title">
      <header className={styles.head}>
      {editing ? (
          <ThreadForm pending={pending} initial={thread.thread} onSubmit={(event) => void save(event)} onCancel={() => setEditing(false)} />
        ) : (
          <>
            <div className={styles.headText}>
              <p className={styles.eyebrow}>Thread · {countOf(passages.length, "quote")} · {countOf(perBook.size, "work")}</p>
              <h2 id="thread-title">{name}</h2>
              {description && <MarkdownText className="ui-sub" text={description} />}
              <DestinationActions destination={href.thread(threadId)} />
            </div>
            <div className={styles.headActions}>
              <button type="button" className="ll-button-secondary ll-button-square" aria-label={`Edit ${name}`} title="Edit thread" disabled={pending} onClick={() => setEditing(true)}><Pencil size={15} aria-hidden="true" /></button>
              <button type="button" className="ui-icon-btn" data-outline="" aria-label={`Delete ${name}`} title="Delete thread" disabled={pending} onClick={() => void remove()}><Trash2 size={15} aria-hidden="true" /></button>
            </div>
          </>
        )}
        {perBook.size > 0 && (
          <ul className={styles.books} aria-label={filtering ? "Show quotes from one work" : "Works in this thread"}>
            {[...perBook].map(([bookId, { title, count }]) => {
              // Covers alone, so a thread across many works stays one row; the title is the name and the hover text.
              const name = `${title}, ${countOf(count, "quote")}`;
              const label = <><Thumb book={books.get(bookId)} title={title} /><span className={styles.count} aria-hidden="true">{count}</span></>;
              return <li key={bookId}>
                {filtering
                  ? <button type="button" aria-label={name} title={name} aria-pressed={only === bookId} onClick={() => setOnly(only === bookId ? undefined : bookId)}>{label}</button>
                  : <div role="img" aria-label={name} title={name}>{label}</div>}
              </li>;
            })}
          </ul>
        )}
      </header>
      <InlineError>{error}</InlineError>
      {passages.length === 0 ? (
        <p className={`ui-sub ${styles.none}`}>No quotes yet. Use the thread action beside any quote to connect it here.</p>
      ) : (
        <ol className={styles.passages}>
          {shown.map((passage) => (
            <li key={passage.highlightId}>
              <Thumb book={books.get(passage.bookId)} title={passage.bookTitle} href={quoteHref(books.get(passage.bookId), passage.bookId, passage.highlightId)} />
              <div className={styles.passageBody}>
                <p className={styles.passageMeta}>
                  <a href={quoteHref(books.get(passage.bookId), passage.bookId, passage.highlightId)}>{passage.bookTitle}</a>
                  <span>added {shortDate(passage.addedAt)}</span>
                  <span>{passage.text.length.toLocaleString()} chars</span>
                </p>
                <blockquote><PlainText text={passage.text} /></blockquote>
                {passage.notes.map((note) => (
                  <div key={note.id} className={styles.note}><span>Reflection</span><MarkdownText text={note.markdown} /></div>
                ))}
              </div>
              <div className={styles.passageActions}>
                <a className="ui-icon-btn" href={quoteHref(books.get(passage.bookId), passage.bookId, passage.highlightId)} aria-label={`Open in ${passage.bookTitle}`} title={`Open in ${passage.bookTitle}`}><Icon name="arrow-right" size={14} /></a>
                <button type="button" className="ui-icon-btn" aria-label="Remove from thread" title="Remove from thread" disabled={removing === passage.highlightId} onClick={() => void removePassage(passage)}><X size={15} aria-hidden="true" /></button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
