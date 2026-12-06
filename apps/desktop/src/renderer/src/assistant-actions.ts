import type { AssistantProposal } from "@leaflogue/contracts";
import { getWorkAdapter, statusLabelFor } from "@leaflogue/domain";
import { href, navigate } from "./router";
import { announceAnnotationsChanged } from "./components/annotations-changed";

/** Pages showing what changed refresh, as they do after a change made by hand. */
const changed = () => announceAnnotationsChanged();

/**
 * What a suggestion would do, in the reader's words, before they decide.
 * Everything it would save is shown in full, a reflection included.
 */
export function describeProposal(proposal: AssistantProposal): { readonly title: string; readonly detail?: string; readonly reflection?: string } {
  switch (proposal.kind) {
    case "keep_quote": return { title: `Keep a quote from ${proposal.workTitle}`, detail: `“${proposal.text}”`, ...(proposal.reflection ? { reflection: proposal.reflection } : {}) };
    case "add_to_thread": return { title: `Add to the thread “${proposal.threadName}”${proposal.threadId ? "" : " (new)"}`, detail: `“${proposal.excerpt}”` };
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
      try {
        const current = await bridge.threads.getHighlightMembership(proposal.bookId, proposal.highlightId);
        if (!current.includes(threadId)) {
          await bridge.threads.setHighlightMembership({ bookId: proposal.bookId, highlightId: proposal.highlightId, threadIds: [...current, threadId], expectedHighlightRevision: proposal.highlightRevision });
        }
      } catch (cause) {
        if (made) await bridge.threads.delete({ id: made.id, expectedRevision: made.revision }).catch(() => undefined);
        throw cause;
      }
      changed();
      return `Added to “${proposal.threadName}”.`;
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
