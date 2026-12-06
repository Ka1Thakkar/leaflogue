import { getWorkAdapter } from "@leaflogue/domain";
import type { BookId } from "@leaflogue/contracts";
import { offerUndo } from "./undo";
import { announceAnnotationsChanged } from "./annotations-changed";

/**
 * Keeping a quote from a work you haven't started means you have: the first
 * one moves an unread work to Reading (Watching, Playing… by medium), with an
 * Undo. Opening a book alone never does. Works without a status are left be.
 */
export async function startOnFirstQuote(id: BookId): Promise<void> {
  // A bonus on top of saving the quote: anything it cannot read just leaves the status alone.
  const work = await Promise.resolve().then(() => window.leaflogue.works.get(id)).catch(() => undefined);
  if (!work || work.archived || work.status !== "unread") return;
  const statuses = getWorkAdapter(work.medium).statuses;
  const reading = statuses.find(({ value }) => value === "reading");
  if (!reading) return;
  const change = await window.leaflogue.works.setStatus({ id, status: "reading", expectedRevision: work.revision }).catch(() => undefined);
  if (!change?.changed) return;
  // Pages showing the work re-read it, so its status shows the change.
  announceAnnotationsChanged();
  offerUndo({
    message: `${work.title} marked ${reading.label}`,
    undo: async () => {
      await window.leaflogue.works.setStatus({ id, status: "unread", expectedRevision: change.work.revision });
      announceAnnotationsChanged();
    },
    failed: `${work.title} changed elsewhere, so its status stayed ${reading.label}.`,
  });
}
