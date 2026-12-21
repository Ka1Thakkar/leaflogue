import { useState } from "react";
import { aiTrainsOnFreeTier } from "@leaflogue/ai";
import type { AiChoice, AiConfigurationSummary } from "@leaflogue/contracts";
import { AiChoicePicker, aiChoiceDescription, aiConnectionName } from "./AiChoicePicker";
import { ChatError } from "./ChatError";
import { ChatFrame } from "./ChatFrame";
import { ChatComposer, ChatTranscript, useChatSession } from "./chat-session";
import { Icon } from "@leaflogue/ui";
import { href } from "../router";
import { useDesktop } from "../host";
import { currentAppState } from "../app-state";
import { ProposalCards } from "./ProposalCards";
import cards from "./assistant-cards.module.css";
import styles from "./knowledge.module.css";

/**
 * A conversation not tied to a quote. The desktop runs it; the web app can
 * only explain a saved quote, so it says so and offers nothing to send.
 */
export function AssistantChat({ summary, choice, onChoice }: { readonly summary?: AiConfigurationSummary; readonly choice?: AiChoice; readonly onChoice: (value: AiChoice) => void }) {
  const desktop = useDesktop();
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const connection = summary?.connections.find((item) => item.id === choice?.connectionId);
  const consented = Boolean(connection && (connection.consented || accepted.has(connection.id)));
  const ready = Boolean(summary?.enabled && consented);
  // Accepted before the Assistant could read the library: that acceptance never covered it, so ask once.
  const [accessChosen, setAccessChosen] = useState(false);
  async function chooseAccess(allow: boolean) {
    try {
      await window.leaflogue.ai.saveAssistantAccess?.({ library: allow, appState: allow, suggestions: allow });
      setAccessChosen(true);
      window.dispatchEvent(new Event("leaflogue:ai-saved"));
    } catch { session.setError("Your choice couldn't be recorded. Try again, or choose in Settings."); }
  }
  const session = useChatSession(async (question, history, requestId) => {
    if (!choice) throw new Error("Choose who answers first.");
    // The reader's view goes only when they let the Assistant see it.
    const appState = summary?.assistant.appState ? currentAppState() : undefined;
    const answer = await window.leaflogue.ai.chat({ requestId, choice, question, history: history.map(({ role, text }) => ({ role, text })), ...(appState ? { appState } : {}) });
    const by = connection && aiChoiceDescription(connection, answer.model || choice.model, choice.effort ?? connection.selectedEffort);
    return { text: answer.explanation, saveable: false, ...(by ? { by } : {}), ...(answer.proposals ? { proposals: answer.proposals } : {}), ...(answer.steps ? { steps: answer.steps } : {}) };
  });

  // Switched off, the library stays closed to it: said once, before the first message, with where to change it.
  const closed = ready && !summary?.assistant.library && (!summary?.assistantUnasked || accessChosen);
  const empty = <div>
    <h2>What stayed with you?</h2>
    <p className="ll-muted">Ask a question, or choose Explain on a quote to talk it through here.</p>
    {closed && <p className={cards.notice}>
      <Icon name="library" size={15} aria-hidden="true" />
      <span className={cards.grow}>The Assistant can't look in your library, so it answers without your works, quotes or threads.</span>
      <a className={cards.go} href={href.settings()} aria-label="Change in Settings" title="Change in Settings"><Icon name="settings" size={15} aria-hidden="true" /></a>
    </p>}
  </div>;
  // Here only Explain talks, so the intro says so instead of offering a question box.
  if (!desktop) return <ChatFrame revision="web" controls={null}><div><h2>What stayed with you?</h2><p className="ll-muted">Choose Explain on a quote to talk it through here. General chat is in the desktop app.</p></div></ChatFrame>;

  // What stands between the reader and a first message, if anything: each points to the one place that changes it.
  const blocker = !summary ? <p className="ll-muted">Checking AI connections…</p>
    : !connection ? <p className="ll-muted">Add a connection in <a href={href.settings()}>Settings</a> to send messages.</p>
      : !summary.enabled ? <p className="ll-muted">AI is off. Turn it on in <a href={href.settings()}>Settings</a> to send messages.</p>
        : consented && summary.assistantUnasked && !accessChosen ? <div>
          <p className="ll-muted">
            The Assistant can now look things up in your library, see the page you have open, and suggest changes you confirm.
            {` ${aiConnectionName(connection)} receives what it looks up.`}
          </p>
          <div className={styles.proposalActions}>
            <button type="button" className="ll-button" onClick={() => void chooseAccess(true)}>Allow</button>
            <button type="button" className="ll-button-secondary" onClick={() => void chooseAccess(false)}>Not now</button>
          </div>
        </div>
        : !consented && <div>
          <p className="ll-muted">
            {aiConnectionName(connection)} will receive your messages here, and any quote you choose to explain.
            {summary.assistant.library ? " It can also look things up in your library when a question needs it." : ""}
            {summary.assistant.appState ? " It's told which page and work you're on." : ""}
            {summary.assistant.suggestions ? " It can suggest changes; nothing changes until you confirm." : ""}
            {aiTrainsOnFreeTier(connection.provider) ? " On its free tier, what you send may be used to improve the provider's products." : ""}
          </p>
          <button type="button" className="ll-button-secondary" onClick={async () => {
            try { await window.leaflogue.ai.acceptTerms(connection.id); setAccepted((current) => new Set([...current, connection.id])); }
            catch { session.setError("Your choice couldn't be recorded. Try again."); }
          }}>Use {aiConnectionName(connection)}</button>
        </div>;

  return (
    <ChatFrame revision={`${session.messages.length}:${session.pending}`} controls={<>
      {blocker}
      <ChatComposer session={session} id="assistant-draft" label="Message Assistant" placeholder="Message Assistant…" disabled={!ready} />
      <div className={styles.companionBar}>
        {summary && choice && <AiChoicePicker compact connections={summary.connections} value={choice} onChange={onChoice} disabled={session.pending} />}
        <a className="ll-icon-button" href={href.settings()} aria-label="Manage connections" title="Manage connections · chats aren't kept"><Icon name="settings" size={15} /></a>
      </div>
    </>}>
      {session.messages.length ? <ChatTranscript session={session} thinking="Thinking…"
        actions={(message) => message.proposals && <ProposalCards cards={message.proposals} />} /> : empty}
      {session.error && <ChatError message={session.error} actions={session.retry && <button type="button" className="ll-button-secondary" onClick={session.retry}>Try again</button>} />}
    </ChatFrame>
  );
}
