import { getWorkAdapter } from "@leaflogue/domain";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from "react";
import type { AiChoice, AiConnectionSummary, AiTaskDisclosure, HighlightId, HighlightListEntry, HighlightSource, Tag, Thread, ThreadId } from "@leaflogue/contracts";
import { useDesktop } from "../host";
import { ChatError } from "./ChatError";
import chatStyles from "./chat-frame.module.css";
import { ChatFrame } from "./ChatFrame";
import { AiChoicePicker, aiChoiceDescription, aiConnectionName } from "./AiChoicePicker";
import { aiModelName } from "@leaflogue/ai";
import { Check, StickyNote } from "./icons";
import { ChatComposer, ChatTranscript, useChatSession, type ChatMessage } from "./chat-session";
import { href } from "../router";
import { useConfirm } from "./Confirm";
import { InlineError, Loading, PassageText, SearchableMultiSelect } from "./shared";
import styles from "./knowledge.module.css";

export interface PassageContext {
  readonly tags: readonly Tag[];
  readonly reload: () => Promise<void>;
  readonly readOnly: boolean;
  /** Passages offer no AI action at all while AI is switched off. */
  readonly aiEnabled: boolean;
  /** The passage the reader last focused or a link opened: the palette's "this passage". */
  readonly activeId?: HighlightId;
  readonly setActiveId?: (id: HighlightId) => void;
}

export const PassageContext = createContext<PassageContext>({ tags: [], reload: async () => undefined, readOnly: false, aiEnabled: false });

/** Tags save as they are chosen; the dialog's own close button finishes. */
export function HighlightTags({ highlight }: { readonly highlight: HighlightListEntry }) {
  const { tags, reload } = useContext(PassageContext);
  return (
    <div className={styles.tagPicker}>
      <SearchableMultiSelect
        label="Tags"
        options={tags.map((tag) => ({ id: tag.id, label: tag.name }))}
        selected={highlight.tagIds}
        emptyText="Create tags from the library page, then assign them here."
        onChange={async (next) => {
          const current = new Set(highlight.tagIds);
          const wanted = new Set(next);
          try {
            for (const tag of tags) {
              if (current.has(tag.id) === wanted.has(tag.id)) continue;
              await window.leaflogue.organization.setHighlightTag({ bookId: highlight.bookId, highlightId: highlight.id, tagId: tag.id, included: wanted.has(tag.id) });
            }
          } finally {
            await reload();
          }
        }}
      />
    </div>
  );
}

/** Threads save as they are chosen; the dialog's own close button finishes. */
export function HighlightThreads({ highlight }: { readonly highlight: HighlightListEntry }) {
  const { reload } = useContext(PassageContext);
  const [threads, setThreads] = useState<readonly Thread[]>();
  const [memberships, setMemberships] = useState<readonly ThreadId[]>();
  const revision = useRef(highlight.revision);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void Promise.all([
      window.leaflogue.threads.list(),
      window.leaflogue.threads.getHighlightMembership(highlight.bookId, highlight.id),
    ]).then(([nextThreads, nextMemberships]) => {
      if (!active) return;
      setThreads(nextThreads);
      setMemberships(nextMemberships);
    }, () => active && setError("Threads could not be loaded for this passage."));
    return () => { active = false; };
  }, [highlight.bookId, highlight.id]);

  async function assign(threadIds: readonly ThreadId[]) {
    const receipt = await window.leaflogue.threads.setHighlightMembership({
      bookId: highlight.bookId,
      highlightId: highlight.id,
      threadIds,
      expectedHighlightRevision: revision.current,
    });
    revision.current = receipt.highlightRevision;
    setMemberships(receipt.threadIds);
    await reload();
  }

  return (
    <div className={styles.tagPicker}>
      {threads === undefined || memberships === undefined ? (
        !error && <Loading>Loading threads…</Loading>
      ) : (
        <SearchableMultiSelect
          label="Threads"
          options={threads.map((thread) => ({ id: thread.id, label: thread.name }))}
          selected={memberships}
          emptyText="No thematic threads yet. Create one below."
          onChange={assign}
        />
      )}
      <form className={styles.inlineCreate} onSubmit={async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!memberships) return;
        setCreating(true);
        setError("");
        try {
          const thread = await window.leaflogue.threads.create({ name });
          setThreads((current) => [...(current ?? []), thread]);
          await assign([...memberships, thread.id]);
          setName("");
        } catch {
          setError("That thread could not be created. Thread names must be unique.");
        } finally {
          setCreating(false);
        }
      }}>
        <label className="ll-label">Create a thread here<input className="ll-field" required maxLength={120} value={name} placeholder="Power, exile, belonging…" onChange={(event) => setName(event.target.value)} /></label>
        <button className="ll-button" disabled={creating || memberships === undefined}>{creating ? "Creating…" : "Create and add"}</button>
      </form>
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        <a className="ll-button-secondary" href={href.threads()}>View all threads</a>
      </div>
    </div>
  );
}

const OPENING_QUESTION = "Explain this passage.";

/**
 * Explain a quote, then answer follow-ups about it. The first explanation to a
 * connection is that connection's first use, where the reader sees exactly
 * what leaves this computer and accepts its terms.
 */
export function ExplainPassage({ highlight, connections, choice, onChoiceChange }: {
  readonly highlight: HighlightListEntry;
  /** The connections the panel already holds, for switching who answers. */
  readonly connections: readonly AiConnectionSummary[];
  readonly choice?: AiChoice;
  readonly onChoiceChange: (choice: AiChoice) => void;
}) {
  const { reload, readOnly } = useContext(PassageContext);
  // The desktop can switch connection and model for this conversation; the web server answers with one.
  const desktop = useDesktop();
  const [disclosure, setDisclosure] = useState<AiTaskDisclosure | null>();
  const started = useRef(false);
  // The send reads the latest disclosure, including one accepted a moment ago in the same click.
  const latest = useRef(disclosure);
  useEffect(() => { latest.current = disclosure; }, [disclosure]);
  // What the quote came from, in the words the reader sees: "book", "film", "song"…
  const source = highlight.medium ? getWorkAdapter(highlight.medium).label.toLocaleLowerCase() : "book";
  const session = useChatSession(async (question, history, requestId) => {
    const disclosure = latest.current;
    if (!disclosure?.consented) throw new Error("Choose who answers first.");
    // Disclosures are short-lived; a follow-up asks for a fresh one so a long
    // conversation keeps going, and still sends only this passage.
    const current = history.length
      ? await window.leaflogue.ai.describeExplainTask(highlight.bookId, highlight.id, false, { connectionId: disclosure.connectionId, model: disclosure.model })
      : disclosure;
    const answer = await window.leaflogue.ai.explainPassage({
      requestId,
      disclosureId: current.disclosureId,
      ...(history.length ? { followUp: { question, history: history.map(({ role, text }) => ({ role, text })) } } : {}),
    });
    const model = answer.model || current.model;
    const connection = connections.find(({ id }) => id === current.connectionId);
    const by = connection
      ? aiChoiceDescription(connection, model, choice?.connectionId === connection.id ? choice.effort ?? connection.selectedEffort : connection.selectedEffort)
      : { model: aiModelName(model), account: aiConnectionName({ label: current.connectionLabel, provider: current.providerId }) };
    return { text: answer.explanation, saveable: answer.saveable !== false, by };
  });

  useEffect(() => {
    let active = true;
    window.leaflogue.ai.describeExplainTask(highlight.bookId, highlight.id, false, choice).then(
      (next) => { if (active) setDisclosure(next); },
      () => {
        if (!active) return;
        setDisclosure(null);
        session.setError("AI is not ready. Choose a provider and add a key in Settings, then try again.");
      },
    );
    return () => { active = false; };
    // session.setError is a state setter and never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight.bookId, highlight.id, choice]);

  // A connection already accepted explains at once; otherwise the reader sends from the disclosure below.
  useEffect(() => {
    if (disclosure?.consented && !started.current) {
      started.current = true;
      void session.ask(OPENING_QUESTION, []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disclosure]);

  /** The reader agrees, once per connection, to what it receives. Nothing is sent before this. */
  async function accept(): Promise<void> {
    if (!disclosure || disclosure.consented) return;
    try {
      await window.leaflogue.ai.acceptTerms(disclosure.connectionId);
      latest.current = { ...disclosure, consented: true };
      setDisclosure(latest.current);
    } catch {
      session.setError("Leaflogue could not record your choice. Try again.");
    }
  }

  async function save(message: ChatMessage): Promise<void> {
    if (message.saved) return;
    session.setError("");
    try {
      await window.leaflogue.library.createNote({ bookId: highlight.bookId, highlightId: highlight.id, markdown: message.text, origin: "ai" });
    } catch {
      session.setError("That answer could not be saved as a reflection. The passage may have changed; close this and try again.");
      return;
    }
    session.update(message.id, { saved: true });
    try { await reload(); } catch { session.setError("The answer was saved as a reflection, but this view could not refresh yet."); }
  }

  if (disclosure === undefined) return <Loading>Checking your AI settings…</Loading>;
  if (disclosure === null) return <InlineError>{session.error}</InlineError>;

  const answeredBy = aiConnectionName({ label: disclosure.connectionLabel, provider: disclosure.providerId });
  const picker = desktop && connections.some(({ credential }) => credential !== "missing") && (
    <AiChoicePicker compact connections={connections} value={{ connectionId: disclosure.connectionId, model: disclosure.model, ...(choice?.effort && choice.connectionId === disclosure.connectionId ? { effort: choice.effort } : {}) }} disabled={session.pending} onChange={onChoiceChange} />
  );
  // Before a connection's first use the reader sees exactly what would be sent, and sends it themselves.
  const firstUse = !disclosure.consented && (
    <div className={styles.explain}>
      <p className="ll-muted">{session.messages.length ? `Your next question goes to ${answeredBy} for the first time. It receives this passage, its ${source} details and this conversation:` : `Leaflogue has not sent anything to ${answeredBy} yet. Asking about this passage transmits:`}</p>
      <blockquote className={styles.quote}><PassageText text={disclosure.passage} /></blockquote>
      <p className="ll-muted">
        {disclosure.bookTitle}{disclosure.authors.length > 0 ? ` — ${disclosure.authors.join(", ")}` : ""}
        {disclosure.series && <><br />{disclosure.series}{disclosure.seriesNumber ? `, book ${disclosure.seriesNumber}` : ""}</>}
        {disclosure.publisher && <><br />{disclosure.publisher}</>}
      </p>
      {disclosure.description && (
        <details className={styles.sentDescription}>
          <summary>The {source}&apos;s description is sent too</summary>
          <PassageText text={disclosure.description} />
        </details>
      )}
      {disclosure.trainsOnFreeTier && (
        <p className="ll-muted">
          On {disclosure.providerName}&apos;s free tier, what you send may be used to improve their products. Use a paid
          key or another provider for passages you would rather keep out of that.
        </p>
      )}
      <p className="ll-muted">You&apos;ll only be asked this once for {answeredBy}.</p>
      <div className={styles.actions}>
        <button className="ll-button" onClick={() => void accept().then(() => {
          if (session.messages.length || started.current) return;
          started.current = true;
          void session.ask(OPENING_QUESTION, []);
        })}>{session.messages.length ? `Use ${answeredBy}` : `Send to ${answeredBy}`}</button>
      </div>
    </div>
  );

  return (
    <ChatFrame revision={`${session.messages.length}:${session.pending}:${disclosure.consented}`} controls={<>
      <ChatComposer session={session} id={`ai-question-${highlight.id}`} label="Ask about this passage" placeholder="Ask a follow-up…" disabled={!disclosure.consented || session.messages.length === 0} />
      {picker}
    </>}>
      {disclosure.consented && <details className={chatStyles.source}><summary><span>Context · {highlight.bookTitle}</span><span className={chatStyles.sourcePreview}>{highlight.text}</span></summary><blockquote>{highlight.text}</blockquote></details>}
      <ChatTranscript session={session} thinking="Thinking about the passage…" actions={(message) => message.saveable && !readOnly && (
        <button className={styles.companionSave} disabled={message.saved} onClick={() => void save(message)}>
          {message.saved ? <Check size={16} aria-hidden="true" /> : <StickyNote size={16} aria-hidden="true" />}
          {message.saved ? "Saved to this highlight" : "Save as reflection"}
        </button>
      )} />
      {firstUse}
      {session.error && <ChatError message={session.error} actions={session.retry && <button type="button" className="ll-button-secondary" onClick={session.retry}>Try again</button>} />}
    </ChatFrame>
  );
}

export function ImportedOriginal({ highlight, onClose }: {
  readonly highlight: HighlightListEntry;
  readonly onClose: () => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const { reload } = useContext(PassageContext);
  const [source, setSource] = useState<HighlightSource | null>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [committed, setCommitted] = useState(false);
  useEffect(() => {
    let active = true;
    void window.leaflogue.library.getHighlightSource(highlight.bookId, highlight.id).then(
      (result) => active && setSource(result ?? null),
      () => active && setError("Leaflogue could not read the imported original."),
    );
    return () => { active = false; };
  }, [highlight.bookId, highlight.id]);

  if (source === undefined && error) return <InlineError>{error}</InlineError>;
  if (source === undefined) return <Loading>Reading the imported original…</Loading>;
  if (source === null) return <p className="ll-muted">This passage is no longer linked to an imported original.</p>;
  return (
    <div className={styles.importedOriginal}>
      <p className="ll-muted">Latest version from {source.sourceName}</p>
      <blockquote><PassageText text={source.text} /></blockquote>
      {source.location && <p className={styles.location}>{source.location}</p>}
      {source.note && <aside><strong>Imported reflection</strong><PassageText text={source.note} note /></aside>}
      <p className="ll-muted">{source.differs ? "Your current passage differs from this imported version." : "Your current passage matches this imported version."}</p>
      <InlineError>{error}</InlineError>
      <div className={styles.actions}>
        {source.differs && (
          <button className="ll-button" onClick={async () => {
            if (!await confirm({ title: "Reset to imported original?", message: "This replaces the passage and its imported reflection with the latest imported original. Your edits will be overwritten.", confirmLabel: "Reset passage", destructive: true })) return;
            setPending(true);
            setError("");
            try {
              await window.leaflogue.library.resetHighlightToSource({
                id: highlight.id,
                bookId: highlight.bookId,
                expectedRevision: highlight.revision,
                resetToken: source.resetToken,
              });
            } catch {
              setError("This passage changed before it could be reset. Close this window and try again.");
              setPending(false);
              return;
            }
            setCommitted(true);
            try {
              await reload();
              onClose();
            } catch {
              setError("The passage was reset, but this view could not refresh. Close and reopen it to see the committed change.");
            } finally {
              setPending(false);
            }
          }} disabled={pending || committed}>{pending ? "Resetting…" : committed ? "Reset saved" : "Reset to imported original"}</button>
        )}
        <button className="ll-button-secondary" disabled={pending} onClick={onClose}>Close</button>
      </div>
      {confirmDialog}
    </div>
  );
}
