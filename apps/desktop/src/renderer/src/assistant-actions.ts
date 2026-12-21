import type { AssistantProposal, BookId, ReadingStatus, ThreadQuoteSuggestion } from "@leaflogue/contracts";
import { getWorkAdapter, statusLabelFor } from "@leaflogue/domain";
import { href, navigate } from "./router";
import { announceAnnotationsChanged } from "./components/annotations-changed";

/** Pages showing what changed refresh, as they do after a change made by hand. */
const changed = () => announceAnnotationsChanged();

/** Put a work's status back, as an Undo after a confirmed suggestion changed it. */
export async function restoreStatus(workId: BookId, status: ReadingStatus): Promise<void> {
  const work = await window.leaflogue.works.get(workId);
  if (!work) throw new Error("That work is no longer in your library.");
  await window.leaflogue.works.setStatus({ id: workId, status, expectedRevision: work.revision });
  changed();
}

/** Every quote a thread suggestion would add, the first one included. */
function threadQuotes(proposal: Extract<AssistantProposal, { kind: "add_to_thread" }>): readonly ThreadQuoteSuggestion[] {
  const { bookId, highlightId, highlightRevision, excerpt } = proposal;
  return [{ bookId, highlightId, highlightRevision, excerpt }, ...(proposal.also ?? [])];
}

/**
 * What a suggestion would do, in the reader's words, before they decide.
 * Everything it would save is shown in full, a reflection included.
 */
export function describeProposal(proposal: AssistantProposal): { readonly title: string; readonly detail?: string; readonly reflection?: string } {
  switch (proposal.kind) {
    case "keep_quote": return { title: `Keep a quote from ${proposal.workTitle}`, detail: `“${proposal.text}”`, ...(proposal.reflection ? { reflection: proposal.reflection } : {}) };
    case "add_to_thread": {
      const quotes = threadQuotes(proposal);
      const what = quotes.length > 1 ? `Add ${quotes.length} quotes to` : "Add to";
      return { title: `${what} the thread “${proposal.threadName}”${proposal.threadId ? "" : " (new)"}`, detail: quotes.map(({ excerpt }) => `“${excerpt}”`).join("\n") };
    }
    case "tag_quote": return { title: `Tag with “${proposal.tagName}”`, detail: `“${proposal.excerpt}”` };
    case "set_status": return { title: `Mark ${proposal.workTitle} as ${(statusLabelFor(proposal.medium, proposal.status) ?? proposal.status).toLocaleLowerCase()}` };
    case "open": return { title: `Open ${proposal.workTitle}`, detail: `${getWorkAdapter(proposal.medium).label}${proposal.highlightId ? " · at the quote" : ""}` };
  }
}

/**
 * Carry out a suggestion the reader confirmed, through the same bridge calls
 * and checks as doing it by hand. Returns what was done, in the reader's words.
 */
export async function carryOutProposal(proposal: AssistantProposal): Promise<string> {
  const bridge = window.leaflogue;
  switch (proposal.kind) {
    case "keep_quote": {
      await bridge.library.createHighlight({ bookId: proposal.workId, text: proposal.text, ...(proposal.reflection ? { noteMarkdown: proposal.reflection } : {}) });
      changed();
      return `Kept in ${proposal.workTitle}.`;
    }
    case "add_to_thread": {
      // A thread made here is removed again if the quote cannot join it, so a retry starts clean;
      // one left by an earlier attempt, or made meanwhile, is found by name and used.
      const named = proposal.threadId ? undefined : (await bridge.threads.list()).find((thread) => thread.name.toLocaleLowerCase() === proposal.threadName.toLocaleLowerCase());
      const made = proposal.threadId || named ? undefined : await bridge.threads.create({ name: proposal.threadName });
      const threadId = proposal.threadId ?? named?.id ?? made!.id;
      // Each quote joins on its own, refused if it was edited after the suggestion; the others still join.
      const quotes = threadQuotes(proposal);
      let joined = 0;
      let failure: unknown;
      for (const quote of quotes) {
        try {
          const current = await bridge.threads.getHighlightMembership(quote.bookId, quote.highlightId);
          if (!current.includes(threadId)) {
            await bridge.threads.setHighlightMembership({ bookId: quote.bookId, highlightId: quote.highlightId, threadIds: [...current, threadId], expectedHighlightRevision: quote.highlightRevision });
          }
          joined += 1;
        } catch (cause) { failure ??= cause; }
      }
      if (!joined) {
        if (made) await bridge.threads.delete({ id: made.id, expectedRevision: made.revision }).catch(() => undefined);
        throw failure;
      }
      changed();
      if (joined < quotes.length) return `Added ${joined} of ${quotes.length} quotes to “${proposal.threadName}”. The others changed since they were suggested.`;
      return quotes.length > 1 ? `Added ${quotes.length} quotes to “${proposal.threadName}”.` : `Added to “${proposal.threadName}”.`;
    }
    case "tag_quote": {
      const existing = (await bridge.organization.listTags()).find((tag) => tag.name.toLocaleLowerCase() === proposal.tagName.toLocaleLowerCase());
      const tag = existing ?? await bridge.organization.createTag({ name: proposal.tagName });
      // Refused if the quote was edited after the suggestion, so its card never tags words it did not show.
      await bridge.organization.setHighlightTag({ bookId: proposal.bookId, highlightId: proposal.highlightId, tagId: tag.id, included: true, expectedHighlightRevision: proposal.highlightRevision });
      changed();
      return `Tagged “${tag.name}”.`;
    }
    case "set_status": {
      const work = await bridge.works.get(proposal.workId);
      if (!work) throw new Error("That work is no longer in your library.");
      await bridge.works.setStatus({ id: proposal.workId, status: proposal.status, expectedRevision: work.revision });
      changed();
      return describeProposal(proposal).title.replace(/^Mark/u, "Marked");
    }
    case "open": {
      const page = href.page({ id: proposal.workId, medium: proposal.medium });
      navigate(proposal.highlightId ? `${page}?highlight=${proposal.highlightId}` : page);
      return `Opened ${proposal.workTitle}.`;
    }
  }
}
