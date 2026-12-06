import type { AssistantProposal } from "@leaflogue/contracts";
import { getWorkAdapter, statusLabelFor } from "@leaflogue/domain";
import { href, navigate } from "./router";

/** What a suggestion would do, in the reader's words, before they decide. */
export function describeProposal(proposal: AssistantProposal): { readonly title: string; readonly detail?: string } {
  switch (proposal.kind) {
    case "keep_quote": return { title: `Keep a quote from ${proposal.workTitle}`, detail: proposal.reflection ? `“${proposal.text}” · with a reflection` : `“${proposal.text}”` };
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
      window.dispatchEvent(new Event("leaflogue:annotations-changed"));
      return `Kept in ${proposal.workTitle}.`;
    }
    case "add_to_thread": {
      const threadId = proposal.threadId ?? (await bridge.threads.create({ name: proposal.threadName })).id;
      const current = await bridge.threads.getHighlightMembership(proposal.bookId, proposal.highlightId);
      if (!current.includes(threadId)) {
        await bridge.threads.setHighlightMembership({ bookId: proposal.bookId, highlightId: proposal.highlightId, threadIds: [...current, threadId], expectedHighlightRevision: proposal.highlightRevision });
      }
      return `Added to “${proposal.threadName}”.`;
    }
    case "tag_quote": {
      const existing = (await bridge.organization.listTags()).find((tag) => tag.name.toLocaleLowerCase() === proposal.tagName.toLocaleLowerCase());
      const tag = existing ?? await bridge.organization.createTag({ name: proposal.tagName });
      await bridge.organization.setHighlightTag({ bookId: proposal.bookId, highlightId: proposal.highlightId, tagId: tag.id, included: true });
      window.dispatchEvent(new Event("leaflogue:annotations-changed"));
      return `Tagged “${tag.name}”.`;
    }
    case "set_status": {
      const work = await bridge.works.get(proposal.workId);
      if (!work) throw new Error("That work is no longer in your library.");
      await bridge.works.setStatus({ id: proposal.workId, status: proposal.status, expectedRevision: work.revision });
      return describeProposal(proposal).title.replace(/^Mark/u, "Marked");
    }
    case "open": {
      const page = href.page({ id: proposal.workId, medium: proposal.medium });
      navigate(proposal.highlightId ? `${page}?highlight=${proposal.highlightId}` : page);
      return `Opened ${proposal.workTitle}.`;
    }
  }
}
