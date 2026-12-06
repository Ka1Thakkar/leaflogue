import { useEffect, useRef, useState, type ReactNode } from "react";
import { fitCompanionHistory } from "@leaflogue/ai";
import { isThoughtStep, type AssistantProposalCard, type AssistantStep } from "@leaflogue/contracts";
import { Icon } from "@leaflogue/ui";
import { ArrowRight, BookOpen, Check, ChevronRight, Copy, Network, Search, Sparkles, type AppIcon } from "./icons";
import { MarkdownText } from "./MarkdownText";
import styles from "./knowledge.module.css";

export interface ChatMessage {
  readonly id: string;
  readonly role: "reader" | "companion";
  readonly text: string;
  /** Whether a reply may be kept as a reflection. */
  readonly saveable?: boolean;
  readonly saved?: boolean;
  /** Changes the Assistant suggested with this reply, for the reader to confirm. */
  readonly proposals?: readonly AssistantProposalCard[];
  /** When it was sent, or when the reply arrived. */
  readonly at: number;
  /** Which model answered, e.g. "Haiku 5.5 · High effort", and through which account. */
  readonly by?: { readonly model: string; readonly account: string };
  /** How long the reply took. */
  readonly tookMs?: number;
  /** What the Assistant did on the way to this reply. */
  readonly steps?: readonly AssistantStep[];
}

/** How one kind of conversation answers: general chat and a quote's explanation differ only here. */
export type ChatSend = (question: string, history: readonly ChatMessage[], requestId: string) => Promise<{ readonly text: string; readonly saveable?: boolean; readonly proposals?: readonly AssistantProposalCard[]; readonly by?: ChatMessage["by"]; readonly steps?: readonly AssistantStep[] }>;

/**
 * One conversation: its messages, the reply in flight, stopping it, and a
 * retry after a failure. History is trimmed to what a provider accepts, and a
 * reply still running when the conversation closes is cancelled.
 */
export function useChatSession(send: ChatSend) {
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<{ readonly question: string; readonly history: readonly ChatMessage[] }>();
  const request = useRef<string | undefined>(undefined);
  // The reply in flight's steps as they happen, for the reader to watch.
  const [steps, setSteps] = useState<readonly AssistantStep[]>([]);
  const cancel = () => { if (request.current) void window.leaflogue.ai.cancel(request.current).catch(() => undefined); };
  useEffect(() => cancel, []);
  useEffect(() => window.leaflogue.ai.onChatProgress?.((progress) => {
    if (progress.requestId === request.current) setSteps(progress.steps);
  }), []);

  async function ask(question: string, history: readonly ChatMessage[] = messages): Promise<void> {
    if (request.current) return;
    const requestId = crypto.randomUUID();
    request.current = requestId;
    setPending(true); setError(""); setRetry(undefined); setSteps([]);
    const sentAt = Date.now();
    setMessages([...history, { id: crypto.randomUUID(), role: "reader", text: question, at: sentAt }]);
    try {
      const answer = await send(question, fitCompanionHistory(history, question), requestId);
      if (request.current !== requestId) return;
      const at = Date.now();
      setMessages((current) => [...current, {
        id: crypto.randomUUID(), role: "companion", text: answer.text, saveable: answer.saveable !== false, at, tookMs: at - sentAt,
        ...(answer.by ? { by: answer.by } : {}), ...(answer.proposals?.length ? { proposals: answer.proposals } : {}),
        ...(answer.steps?.length ? { steps: answer.steps } : {}),
      }]);
    } catch (cause) {
      if (request.current !== requestId) return;
      setError(cause instanceof Error && cause.message ? cause.message : "That answer couldn't be finished.");
      setRetry({ question, history });
    } finally {
      if (request.current === requestId) { request.current = undefined; setPending(false); }
    }
  }

  return {
    messages, pending, error, setError, steps,
    ask,
    retry: retry && (() => void ask(retry.question, retry.history)),
    stop: cancel,
    /** Mark a reply, e.g. once it is kept as a reflection. */
    update: (id: string, change: Partial<ChatMessage>) => setMessages((current) => current.map((message) => message.id === id ? { ...message, ...change } : message)),
  };
}

export type ChatSession = ReturnType<typeof useChatSession>;

/** Write and send, or stop the reply in flight. Enter sends; Shift+Enter and an open IME composition don't. */
export function ChatComposer({ session, id, label, placeholder, disabled = false }: {
  readonly session: ChatSession;
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const send = () => {
    const question = draft.trim();
    if (!question || disabled || session.pending) return;
    setDraft("");
    void session.ask(question);
  };
  return (
    <form className={styles.companionComposer} onSubmit={(event) => { event.preventDefault(); send(); }}>
      <label className="sr-only" htmlFor={id}>{label}</label>
      <textarea id={id} rows={2} maxLength={2000} placeholder={placeholder} value={draft} disabled={disabled || session.pending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} />
      {session.pending
        ? <button type="button" className="ll-button-secondary" aria-label="Stop response" title="Stop response" onClick={session.stop}><Icon name="stop" size={14} aria-hidden="true" /></button>
        : <button className="ll-button" aria-label="Send question" title="Send question" disabled={disabled || !draft.trim()}><ArrowRight size={16} aria-hidden="true" /></button>}
    </form>
  );
}

/** The conversation so far; `actions` adds controls under a reply, such as keeping it as a reflection. */
export function ChatTranscript({ session, thinking, actions }: {
  readonly session: ChatSession;
  readonly thinking: string;
  readonly actions?: (message: ChatMessage) => ReactNode;
}) {
  return (
    <div className={styles.conversation} aria-live="polite">
      {session.messages.map((message) => (
        <div key={message.id} className={styles.message} data-role={message.role}>
          {/* Your words sit in a bubble on the right; a reply is plain text. Each is named for a screen reader. */}
          <article className={message.role === "companion" ? styles.reply : styles.question} aria-label={message.role === "companion" ? "Assistant" : "You"}>
            {message.steps?.length ? <ChatSteps steps={message.steps} {...(message.tookMs !== undefined ? { tookMs: message.tookMs } : {})} /> : null}
            <MarkdownText className="ui-companion-markdown" text={message.text} />
            {message.role === "companion" && actions?.(message)}
          </article>
          <MessageDetails message={message} />
        </div>
      ))}
      {session.pending && (session.steps.length
        ? <div className={styles.reply}><ChatSteps steps={session.steps} live /></div>
        : <p className={styles.companionThinking} role="status"><Sparkles size={16} aria-hidden="true" />{thinking}</p>)}
    </div>
  );
}

/** Which icon a step wears, by the kind of tool it used. */
function stepIcon(tool: string): AppIcon {
  if (tool.startsWith("search_") || tool.startsWith("list_")) return Search;
  if (tool.includes("thread")) return Network;
  if (tool.startsWith("propose_")) return Sparkles;
  return BookOpen;
}

/** The folded line: what the thinking took and how many look-ups, or the one look-up itself. */
function stepSummary(steps: readonly AssistantStep[], tookMs: number | undefined): { readonly text: string; readonly icon: AppIcon; readonly opens: boolean } {
  const lookups = steps.filter((step) => !isThoughtStep(step));
  if (lookups.length === steps.length) {
    const only = lookups.length === 1 ? lookups[0] : undefined;
    return only ? { text: only.title, icon: stepIcon(only.tool), opens: false } : { text: `Looked through your library · ${steps.length} steps`, icon: Search, opens: true };
  }
  const thought = tookMs === undefined ? "Thought it through" : `Thought for ${formatTook(tookMs)}`;
  return { text: lookups.length ? `${thought} · ${lookups.length} ${lookups.length === 1 ? "lookup" : "lookups"}` : thought, icon: Sparkles, opens: true };
}

/**
 * What the Assistant thought and did on the way to a reply. Look-ups are one
 * quiet line each; thoughts are the model's own summary of its reasoning, set
 * off by a rule. While it works they arrive as it goes; once it has answered
 * they fold into one summary line that opens on click, as a coding agent's do.
 */
export function ChatSteps({ steps, live = false, tookMs }: { readonly steps: readonly AssistantStep[]; readonly live?: boolean; readonly tookMs?: number }) {
  const [open, setOpen] = useState(false);
  const rows = (
    <ol className={styles.chatSteps}>
      {steps.map((step, index) => {
        const latest = live && index === steps.length - 1 ? "" : undefined;
        if (isThoughtStep(step)) return <li key={`${step.at}-${index}`} className={styles.chatThought} data-latest={latest}><MarkdownText className="ui-companion-markdown" text={step.text} /></li>;
        const StepIcon = stepIcon(step.tool);
        return <li key={`${step.at}-${index}`} data-latest={latest}><StepIcon size={14} aria-hidden="true" /><span>{step.title}</span></li>;
      })}
    </ol>
  );
  if (live) return <div role="status" aria-label="Working">{rows}</div>;
  const summary = stepSummary(steps, tookMs);
  const SummaryIcon = summary.icon;
  return (
    <div className={styles.chatStepGroup} data-open={open ? "" : undefined}>
      <button type="button" className={styles.chatStepSummary} aria-expanded={summary.opens ? open : undefined} onClick={() => setOpen((value) => !value)}>
        <SummaryIcon size={14} aria-hidden="true" />
        <span>{summary.text}</span>
        {summary.opens && <ChevronRight size={14} aria-hidden="true" className={styles.chatStepChevron} />}
      </button>
      {open && summary.opens && rows}
    </div>
  );
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const FULL_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

/** "0.8s", "12s", "1m 05s". */
export function formatTook(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/**
 * Under a message, shown on hover or focus (always on touch screens): who
 * answered, when, how long it took, and a copy button. Always in the
 * accessibility tree, so a screen reader hears it with the message.
 */
function MessageDetails({ message }: { readonly message: ChatMessage }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => { void navigator.clipboard?.writeText(message.text).then(() => setCopied(true), () => undefined); };
  return (
    <footer className={styles.messageDetails}>
      <button type="button" className="ll-icon-button" aria-label={copied ? "Copied" : "Copy message"} title={copied ? "Copied" : "Copy message"} onClick={copy}>
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
      {message.by && <span className={styles.messageBy} title={`${message.by.model} · ${message.by.account}`}>{message.by.model}</span>}
      <time dateTime={new Date(message.at).toISOString()} title={FULL_TIME.format(message.at)}>{TIME.format(message.at)}</time>
      {message.tookMs !== undefined && <span title="Time to answer">{formatTook(message.tookMs)}</span>}
    </footer>
  );
}
