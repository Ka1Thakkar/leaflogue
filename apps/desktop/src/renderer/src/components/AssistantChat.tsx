import { Icon } from "@leaflogue/ui";
import { useEffect, useRef, useState } from "react";
import type { AiChoice, AiConfigurationSummary } from "@leaflogue/contracts";
import { AiChoicePicker, aiConnectionName } from "./AiChoicePicker";
import { ChatError } from "./ChatError";
import { ChatFrame } from "./ChatFrame";
import { MarkdownText } from "./MarkdownText";
import { ArrowRight } from "./icons";
import { href } from "../router";
import { useDesktop } from "../host";
import styles from "./knowledge.module.css";

type Message = { role: "reader" | "companion"; text: string };
/** An empty conversation is still a conversation, with its composer ready. */
export function AssistantChat({ summary, choice, onChoice }: { readonly summary?: AiConfigurationSummary; readonly choice?: AiChoice; readonly onChoice: (value: AiChoice) => void }) {
  const desktop = useDesktop();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const active = useRef<string | undefined>(undefined);
  const connection = summary?.connections.find(item => item.id === choice?.connectionId);
  const consented = connection?.consented || (connection && accepted.has(connection.id));
  const ready = desktop && summary?.enabled && connection && connection.credential !== "missing" && choice;
  useEffect(() => () => { if (active.current) void window.leaflogue.ai.cancel(active.current).catch(() => undefined); }, []);
  async function send() {
    const question = draft.trim();
    if (!ready || !consented || !question || pending || active.current) return;
    const requestId = crypto.randomUUID();
    active.current = requestId; setPending(true); setError("");
    const history = messages;
    setMessages([...history, { role: "reader", text: question }]); setDraft("");
    try {
      const answer = await window.leaflogue.ai.chat({ requestId, choice, question, history });
      if (active.current === requestId) setMessages(current => [...current, { role: "companion", text: answer.explanation }]);
    } catch (cause) {
      if (active.current === requestId) { setMessages(history); setDraft(question); setError(cause instanceof Error ? cause.message : "The answer couldn't be finished. Try again."); }
    } finally { if (active.current === requestId) { active.current = undefined; setPending(false); } }
  }
  return <ChatFrame revision={`${messages.length}:${pending}`} controls={<>
    {!summary ? <p className="ll-muted">Checking AI connections…</p> : !connection || connection.credential === "missing" ? <p className="ll-muted">Add a connection to send messages.</p> : !summary.enabled ? <button type="button" className="ll-button-secondary" onClick={async () => {
      try { await window.leaflogue.ai.save({ enabled: true, selectedConnection: connection.id }); window.dispatchEvent(new Event("leaflogue:ai-saved")); } catch { setError("AI couldn't be enabled. Check the connection parameters."); }
    }}>Enable AI</button> : !consented && <div>
      <p className="ll-muted">{aiConnectionName(connection)} receives the messages in this conversation. No library content is attached.{connection.provider === "gemini" ? " Google may use free-tier messages to improve its products." : ""}</p>
      <button type="button" className="ll-button-secondary" onClick={async () => {
        try { await window.leaflogue.ai.acceptTerms(connection.id); setAccepted(current => new Set([...current, connection.id])); } catch { setError("Your choice couldn't be recorded. Try again."); }
      }}>Use {connection.label}</button>
    </div>}
    <form className={styles.companionComposer} onSubmit={event => { event.preventDefault(); void send(); }}>
      <label className="sr-only" htmlFor="assistant-draft">Message Assistant</label>
      <textarea id="assistant-draft" rows={2} maxLength={2000} placeholder="Message Assistant…" value={draft} onChange={event => setDraft(event.target.value)} disabled={pending} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      {pending ? <button type="button" className="ll-button-secondary" aria-label="Stop response" title="Stop response" onClick={() => { if (active.current) void window.leaflogue.ai.cancel(active.current).catch(() => undefined); }}><Icon name="stop" size={14} aria-hidden="true" /></button> : <button className="ll-button" aria-label="Send question" disabled={!ready || !consented || !draft.trim()}><ArrowRight size={16} /></button>}
    </form>
    {desktop && summary && choice && <AiChoicePicker compact connections={summary.connections} value={choice} onChange={onChoice} disabled={pending} />}
    <p className={styles.companionFooter}>Temporary chat · <a href={href.settings()}>Manage connections</a></p>
  </>}>
    {messages.length ? <div className={styles.conversation} aria-live="polite">{messages.map((message, i) => <article key={i} className={message.role === "companion" ? "ui-companion-answer" : styles.companionQuestion}>
      <p className="ui-companion-label">{message.role === "companion" ? "Assistant" : "You"}</p><MarkdownText className="ui-companion-markdown" text={message.text} />
    </article>)}</div> : <div><h2>What stayed with you?</h2><p className="ll-muted">Ask a question, or choose Explain on a quote to bring its context into a conversation.</p>{!desktop && <p className="ll-muted">General chat is available in the desktop app. You can explain a saved quote here.</p>}</div>}
    {pending && <p role="status">Thinking…</p>}
    {error && <ChatError message={error} />}
  </ChatFrame>;
}
