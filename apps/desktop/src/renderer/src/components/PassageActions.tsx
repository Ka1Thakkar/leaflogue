import { Icon } from "@leaflogue/ui";
import { getWorkAdapter } from "@leaflogue/domain";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from "react";
import type { AiChoice, AiConnectionSummary, AiTaskDisclosure, HighlightId, HighlightListEntry, HighlightSource, Tag, Thread, ThreadId } from "@leaflogue/contracts";
import { useDesktop } from "../host";
import { ChatError } from "./ChatError";
import chatStyles from "./chat-frame.module.css";
import { ChatFrame } from "./ChatFrame";
import { AiChoicePicker, aiConnectionName } from "./AiChoicePicker";
import { ArrowRight, Check, Sparkles, StickyNote } from "./icons";
import { href } from "../router";
import { MarkdownText } from "./MarkdownText";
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

export function HighlightTags({ highlight, onClose }: { readonly highlight: HighlightListEntry; readonly onClose: () => void }) {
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
      <button className="ll-button-secondary" onClick={onClose}>Done</button>
    </div>
  );
}

export function HighlightThreads({ highlight, onClose }: { readonly highlight: HighlightListEntry; readonly onClose: () => void }) {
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
        <button className="ll-button-secondary" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

interface CompanionMessage {
  readonly id: string;
  readonly role: "reader" | "companion";
  readonly text: string;
  readonly saveable?: boolean;
  readonly saved?: boolean;
}

const OPENING_QUESTION = "Explain this passage.";

/**
 * The one AI entry point on a passage, matching the web companion: it explains
 * straight away, then takes follow-up questions. The only stop before anything
 * is sent is a provider's first use, where the reader sees exactly what leaves
 * this computer and accepts the provider's terms.
 */
export function ExplainPassage({ highlight, selection, onChoiceChange }: { readonly highlight: HighlightListEntry; readonly onClose: () => void; readonly selection?: AiChoice; readonly onChoiceChange?: (choice: AiChoice) => void }) {
  const { reload, readOnly } = useContext(PassageContext);
  // The desktop can switch connection and model for this conversation; the web server answers with one.
  const desktop = useDesktop();
  const [connections, setConnections] = useState<readonly AiConnectionSummary[]>([]);
  const [localChoice, setLocalChoice] = useState<AiChoice>();
  const choice = selection ?? localChoice;
  const setChoice = onChoiceChange ?? setLocalChoice;
  const [disclosure, setDisclosure] = useState<AiTaskDisclosure | null>();
  const [messages, setMessages] = useState<readonly CompanionMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<{ readonly question: string; readonly history: readonly CompanionMessage[] }>();
  const request = useRef<string | undefined>(undefined);
  const started = useRef(false);
  // What the quote came from, in the words the reader sees: "book", "film", "song"…
  const source = highlight.medium ? getWorkAdapter(highlight.medium).label.toLocaleLowerCase() : "book";

  useEffect(() => {
    if (!desktop) return;
    void window.leaflogue.ai.describe().then((summary) => setConnections(summary.connections), () => undefined);
  }, [desktop]);

  useEffect(() => {
    let active = true;
    window.leaflogue.ai.describeExplainTask(highlight.bookId, highlight.id, false, choice).then(
      (next) => { if (active) setDisclosure(next); },
      () => {
        if (!active) return;
        setDisclosure(null);
        setError("AI is not ready. Choose a provider and add a key in Settings, then try again.");
      },
    );
    return () => { active = false; };
  }, [highlight.bookId, highlight.id, choice]);

  useEffect(() => () => {
    if (request.current) void window.leaflogue.ai.cancel(request.current).catch(() => undefined);
  }, []);


  /** The reader agrees, once per connection, to what it receives. Nothing is sent before this. */
  async function accept(): Promise<AiTaskDisclosure | undefined> {
    if (!disclosure || disclosure.consented) return disclosure ?? undefined;
    await window.leaflogue.ai.acceptTerms(disclosure.connectionId);
    const accepted = { ...disclosure, consented: true };
    setDisclosure(accepted);
    return accepted;
  }

  async function ask(question: string, history: readonly CompanionMessage[], using: AiTaskDisclosure | null | undefined = disclosure): Promise<void> {
    if (!using?.consented) return;
    const disclosure = using;
    const requestId = crypto.randomUUID();
    request.current = requestId;
    setPending(true);
    setError("");
    setRetry(undefined);
    setMessages([...history, { id: crypto.randomUUID(), role: "reader", text: question }]);
    try {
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
      if (request.current !== requestId) return;
      setMessages((existing) => [...existing, { id: crypto.randomUUID(), role: "companion", text: answer.explanation, saveable: answer.saveable !== false }]);
    } catch (cause) {
      if (request.current === requestId) {
        setError(cause instanceof Error && cause.message ? cause.message : "That answer could not be finished.");
        setRetry({ question, history });
      }
    } finally {
      if (request.current === requestId) {
        request.current = undefined;
        setPending(false);
      }
    }
  }

  useEffect(() => {
    if (disclosure?.consented && !started.current) {
      started.current = true;
      void ask(OPENING_QUESTION, []);
    }
    // ask reads the disclosure it is given; this only runs the opening once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disclosure]);

  async function save(message: CompanionMessage): Promise<void> {
    if (message.saved) return;
    setError("");
    try {
      await window.leaflogue.library.createNote({ bookId: highlight.bookId, highlightId: highlight.id, markdown: message.text, origin: "ai" });
    } catch {
      setError("That answer could not be saved as a reflection. The passage may have changed; close this and try again.");
      return;
    }
    setMessages((existing) => existing.map((candidate) => candidate.id === message.id ? { ...candidate, saved: true } : candidate));
    try {
      await reload();
    } catch {
      setError("The answer was saved as a reflection, but this view could not refresh yet.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const question = String(new FormData(form).get("question") ?? "").trim();
    if (!question) return;
    form.reset();
    await ask(question, messages);
  }

  if (disclosure === undefined) return <Loading>Checking your AI settings…</Loading>;
  if (disclosure === null) return <InlineError>{error}</InlineError>;

  const answeredBy = aiConnectionName({ label: disclosure.connectionLabel, provider: disclosure.providerId });
  const picker = desktop && connections.some(({ credential }) => credential !== "missing") && (
    <AiChoicePicker compact connections={connections} value={{ connectionId: disclosure.connectionId, model: disclosure.model }} disabled={pending} onChange={setChoice} />
  );

  if (!disclosure.consented && messages.length === 0) {
    return (
      <ChatFrame revision="consent" controls={<>
        <textarea className="ll-field" rows={2} placeholder="Ask about this passage…" aria-label="Ask about this passage" disabled />
        {picker}
      </>}><div className={styles.explain}>
        <p className="ll-muted">Leaflogue has not sent anything to {answeredBy} yet. Asking about this passage transmits:</p>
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
          <button className="ll-button" onClick={() => {
            started.current = true;
            void accept().then((accepted) => ask(OPENING_QUESTION, [], accepted), () => setError("Leaflogue could not record your choice. Try again."));
          }}>Send to {answeredBy}</button>
        </div>
        {error && <InlineError>{error}</InlineError>}
      </div></ChatFrame>
    );
  }

  return (
    <ChatFrame revision={`${messages.length}:${pending}`} controls={<>
      <form className={styles.companionComposer} onSubmit={(event) => void submit(event)}>
        <label className="sr-only" htmlFor={`ai-question-${highlight.id}`}>Ask about this passage</label>
        <textarea id={`ai-question-${highlight.id}`} name="question" rows={2} maxLength={2000} disabled={pending || !disclosure.consented} placeholder="Ask a follow-up…"
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        <button className="ll-button" type={pending ? "button" : "submit"} aria-label={pending ? "Stop response" : "Send question"} title={pending ? "Stop response" : "Send question"} onClick={pending ? () => { if (request.current) void window.leaflogue.ai.cancel(request.current).catch(() => undefined); } : undefined}>{pending ? <Icon name="stop" size={14} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}</button>
      </form>
      {picker}
      <p className={styles.companionFooter}>Temporary chat · Check answers against the source</p>
    </>}>

      <details className={chatStyles.source}><summary><span>Context · {highlight.bookTitle}</span><span className={chatStyles.sourcePreview}>{highlight.text}</span></summary><blockquote>{highlight.text}</blockquote></details>
      <div className={styles.conversation} aria-live="polite">
        {messages.map((message) => (
          <article key={message.id} className={message.role === "companion" ? "ui-companion-answer" : styles.companionQuestion}>
            <p className="ui-companion-label">{message.role === "companion" ? <><Sparkles size={15} aria-hidden="true" />Companion</> : "You"}</p>
            <MarkdownText className="ui-companion-markdown" text={message.text} />
            {message.role === "companion" && message.saveable && !readOnly && (
              <button className={styles.companionSave} disabled={message.saved} onClick={() => void save(message)}>
                {message.saved ? <Check size={16} aria-hidden="true" /> : <StickyNote size={16} aria-hidden="true" />}
                {message.saved ? "Saved to this highlight" : "Save as reflection"}
              </button>
            )}
          </article>
        ))}
        {pending && <p className={styles.companionThinking} role="status"><Sparkles size={16} aria-hidden="true" />Thinking about the passage…</p>}

      </div>
      {error && <ChatError message={error} actions={retry && <button className="ll-button-secondary" onClick={() => void ask(retry.question, retry.history)}>Try again</button>} />}
      {!disclosure.consented && (
        // Switched mid-conversation to a connection never used before: ask first, as at the start.
        <div className={styles.companionError} role="status">
          <p className="ll-muted">Your next question goes to {answeredBy} for the first time. It receives this passage, its {source} details and this conversation.</p>
          <button className="ll-button-secondary" onClick={() => void accept().catch(() => setError("Leaflogue could not record your choice. Try again."))}>Use {answeredBy}</button>
        </div>
      )}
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
