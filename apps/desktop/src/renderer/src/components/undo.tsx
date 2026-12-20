import { showToast, Toasts, type ToastHandle, type ToastWork } from "./toasts";

/**
 * Deleting without a "Are you sure?": the item disappears at once and an Undo
 * stays on screen for a few seconds. Only then is the delete sent, so Undo
 * simply puts the item back as it was, with its id, links and tags intact.
 * Closing the window sends every waiting delete straight away.
 */
interface PendingDelete {
  readonly toast: ToastHandle;
  readonly commit: () => Promise<void>;
  readonly restore: () => void;
  readonly failed: string;
}

let pending: readonly PendingDelete[] = [];

async function send(item: PendingDelete) {
  if (!pending.includes(item)) return;
  pending = pending.filter((entry) => entry !== item);
  try { await item.commit(); }
  catch {
    item.restore();
    showToast({ message: item.failed, tone: "error" });
  }
}

export function scheduleDelete({ message, hide, restore, commit, failed }: {
  /** What was deleted, as the Undo message reads: "Quote deleted". */
  readonly message: string;
  /** Take the item off the screen now. */
  readonly hide: () => void;
  /** Put it back: on Undo, or when the delete fails. */
  readonly restore: () => void;
  /** Send the delete. Runs once, when the Undo has gone. */
  readonly commit: () => Promise<void>;
  /** Shown if the delete is refused, after the item has come back. */
  readonly failed: string;
}): void {
  hide();
  // The toast is made first so the Undo and the timeout can find this entry.
  const item: { -readonly [K in keyof PendingDelete]: PendingDelete[K] } = { commit, restore, failed, toast: undefined as never };
  item.toast = showToast({
    message, icon: "trash", showsTime: true,
    action: { label: "Undo", run: () => { pending = pending.filter((entry) => entry !== item); restore(); } },
    onExpire: () => void send(item),
  });
  pending = [...pending, item];
}

/**
 * Something already done on the reader's behalf (a status moved, say), with an
 * Undo for a few seconds that runs `undo` to put it back. With the work it was
 * about, the toast wears its cover.
 */
export function offerUndo({ message, undo: revert, failed, work }: { readonly message: string; readonly undo: () => Promise<void>; readonly failed: string; readonly work?: ToastWork }): void {
  showToast({
    message, tone: "done", showsTime: true, ...(work ? { work } : {}),
    action: { label: "Undo", run: () => revert().catch(() => { showToast({ message: failed, tone: "error" }); }) },
  });
}

const NOTICE_MS = 8_000;
/**
 * A problem to mention without putting an error in the middle of the page: the
 * reader, say, keeps its pages clean. It goes after a few seconds or on Dismiss,
 * and the same message twice shows once.
 */
export function showProblem(message: string): void {
  if (message) showToast({ message, tone: "error", duration: NOTICE_MS });
}

/** Send every waiting delete now: the window is closing or reloading. */
export function flushDeletes(): void {
  for (const item of pending) { item.toast.dismiss(); void send(item); }
}
if (typeof window !== "undefined") window.addEventListener("pagehide", flushDeletes);

/** The app's toasts; kept under its old name for the places that mount it. */
export const UndoToasts = Toasts;
