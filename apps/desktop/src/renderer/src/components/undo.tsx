import { useSyncExternalStore } from "react";
import styles from "./undo.module.css";

/**
 * Deleting without a "Are you sure?": the item disappears at once and an Undo
 * stays on screen for a few seconds. Only then is the delete sent, so Undo
 * simply puts the item back as it was, with its id, links and tags intact.
 * Closing the window sends every waiting delete straight away.
 */
interface PendingDelete {
  readonly id: number;
  readonly message: string;
  readonly restore: () => void;
  readonly commit: () => Promise<void>;
  readonly failed: string;
  timer: ReturnType<typeof setTimeout>;
}

const UNDO_MS = 6_000;
let nextId = 0;
let pending: readonly PendingDelete[] = [];
/** A delete that failed after its Undo had gone: shown until dismissed. */
let failures: readonly { readonly id: number; readonly message: string }[] = [];
const listeners = new Set<() => void>();
let snapshot = { pending, failures };
function changed() {
  snapshot = { pending, failures };
  for (const listener of listeners) listener();
}

async function send(item: PendingDelete) {
  pending = pending.filter(({ id }) => id !== item.id);
  changed();
  try { await item.commit(); }
  catch {
    item.restore();
    failures = [...failures, { id: item.id, message: item.failed }];
    changed();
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
  const item: PendingDelete = { id: ++nextId, message, restore, commit, failed, timer: undefined as never };
  item.timer = setTimeout(() => void send(item), UNDO_MS);
  pending = [...pending, item];
  changed();
}

/**
 * Something already done on the reader's behalf (a status moved, say), with an
 * Undo for a few seconds that runs `undo` to put it back.
 */
export function offerUndo({ message, undo: revert, failed }: { readonly message: string; readonly undo: () => Promise<void>; readonly failed: string }): void {
  const item: PendingDelete = {
    id: ++nextId, message, failed,
    restore: () => { void revert().catch(() => { failures = [...failures, { id: item.id, message: failed }]; changed(); }); },
    commit: async () => undefined,
    timer: undefined as never,
  };
  item.timer = setTimeout(() => { pending = pending.filter((entry) => entry !== item); changed(); }, UNDO_MS);
  pending = [...pending, item];
  changed();
}

const NOTICE_MS = 8_000;
/**
 * A problem to mention without putting an error in the middle of the page: the
 * reader, say, keeps its pages clean. It goes after a few seconds or on Dismiss,
 * and the same message twice shows once.
 */
export function showProblem(message: string): void {
  if (!message || failures.some((item) => item.message === message)) return;
  const id = ++nextId;
  failures = [...failures, { id, message }];
  changed();
  setTimeout(() => { failures = failures.filter((item) => item.id !== id); changed(); }, NOTICE_MS);
}

function undo(id: number) {
  const item = pending.find((entry) => entry.id === id);
  if (!item) return;
  clearTimeout(item.timer);
  pending = pending.filter((entry) => entry !== item);
  item.restore();
  changed();
}

/** Send every waiting delete now: the window is closing or reloading. */
export function flushDeletes(): void {
  for (const item of pending) { clearTimeout(item.timer); void send(item); }
}
if (typeof window !== "undefined") window.addEventListener("pagehide", flushDeletes);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The Undo messages, bottom centre, newest last. */
export function UndoToasts() {
  const { pending: waiting, failures: failed } = useSyncExternalStore(subscribe, () => snapshot);
  if (!waiting.length && !failed.length) return <div role="status" aria-live="polite" className={styles.stack} />;
  return <div role="status" aria-live="polite" className={styles.stack}>
    {failed.map((item) => <div key={`f${item.id}`} className={styles.toast} data-kind="error">
      <span>{item.message}</span>
      <button type="button" className={styles.action} onClick={() => { failures = failures.filter(({ id }) => id !== item.id); changed(); }}>Dismiss</button>
    </div>)}
    {waiting.map((item) => <div key={item.id} className={styles.toast}>
      <span>{item.message}</span>
      <button type="button" className={styles.action} onClick={() => undo(item.id)}>Undo</button>
    </div>)}
  </div>;
}
