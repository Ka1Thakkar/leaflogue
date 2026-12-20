import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { Icon, type IconName } from "@leaflogue/ui";
import type { ResolvedCoverImage, WorkId, WorkMedium } from "@leaflogue/contracts";
import { artStyle, Cover } from "./shared";
import styles from "./toasts.module.css";

/**
 * Every passing message in one place: a quick confirmation, an Undo, an error
 * that stays, progress that turns into its result, and things that need the
 * reader. Bottom centre, newest last, the three newest on screen.
 */
export type ToastTone = "info" | "done" | "error" | "attention";
export interface ToastAction { readonly label: string; readonly run: () => void | Promise<void> }
export interface ToastWork { readonly id?: WorkId; readonly title: string; readonly authors: readonly string[]; readonly coverUrl?: string; readonly medium?: WorkMedium }
export interface ToastInput {
  readonly message: string;
  /** A second, quieter line: "1,204 of 1,903 quotes". */
  readonly detail?: string | undefined;
  readonly tone?: ToastTone | undefined;
  /** Overrides the tone's own icon. */
  readonly icon?: IconName | undefined;
  /** The work the message is about: its cover leads the toast and washes it faintly. */
  readonly work?: ToastWork | undefined;
  readonly action?: ToastAction | undefined;
  /** How long it stays, in ms. Errors, progress and anything needing the reader stay until dismissed. */
  readonly duration?: number | undefined;
  /** Draw the time left as a line along the foot, for an Undo. */
  readonly showsTime?: boolean | undefined;
  /** 0 to 1 while work is under way; leave out once it is done. */
  readonly progress?: number | undefined;
  /** Runs when the time is up without the action: an Undo's waiting delete is sent then. Not on dismiss or action. */
  readonly onExpire?: (() => void) | undefined;
}
export interface ToastHandle { update(patch: Partial<ToastInput>): void; dismiss(): void }

interface Toast extends ToastInput { readonly id: number; readonly startedAt: number; timer?: ReturnType<typeof setTimeout> }

const QUICK_MS = 2_500;
const ACTION_MS = 6_000;
const VISIBLE = 3;
const TONE_ICON: Readonly<Record<ToastTone, IconName>> = { info: "bell", done: "check", error: "alert-triangle", attention: "alert" };

let nextId = 0;
let toasts: readonly Toast[] = [];
const listeners = new Set<() => void>();
function changed() { for (const listener of listeners) listener(); }

/** Errors, progress and calls for attention wait for the reader; the rest go by themselves. */
function lifetime(toast: ToastInput): number | undefined {
  if (toast.duration !== undefined) return toast.duration;
  if (toast.progress !== undefined || toast.tone === "error" || toast.tone === "attention") return undefined;
  return toast.action ? ACTION_MS : QUICK_MS;
}

function remove(id: number) {
  const toast = toasts.find((item) => item.id === id);
  if (!toast) return undefined;
  clearTimeout(toast.timer);
  toasts = toasts.filter((item) => item !== toast);
  changed();
  return toast;
}

function arm(toast: Toast) {
  clearTimeout(toast.timer);
  const ms = lifetime(toast);
  if (ms === undefined) return;
  toast.timer = setTimeout(() => { remove(toast.id)?.onExpire?.(); }, ms);
}

export function showToast(input: ToastInput): ToastHandle {
  // The same error twice is one error.
  const same = input.tone === "error" && toasts.find((item) => item.tone === "error" && item.message === input.message);
  if (same) return handle(same.id);
  const toast: Toast = { ...input, id: ++nextId, startedAt: Date.now() };
  toasts = [...toasts, toast];
  arm(toast);
  changed();
  return handle(toast.id);
}

function handle(id: number): ToastHandle {
  return {
    update(patch) {
      const at = toasts.findIndex((item) => item.id === id);
      if (at < 0) return;
      const next: Toast = { ...toasts[at]!, ...patch, startedAt: Date.now() };
      toasts = toasts.with(at, next);
      arm(next);
      changed();
    },
    dismiss() { remove(id); },
  };
}

/** Take every toast down without running anything: a test's page is closing. */
export function clearToasts(): void {
  for (const toast of toasts) clearTimeout(toast.timer);
  toasts = [];
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function ToastView({ toast }: { readonly toast: Toast }) {
  const [art, setArt] = useState<ResolvedCoverImage>();
  const ms = lifetime(toast);
  const run = async () => {
    remove(toast.id);
    await toast.action?.run();
  };
  const sticky = ms === undefined;
  return (
    <div className={styles.toast} data-toast="" data-tone={toast.tone ?? "info"} data-art={art ? "" : undefined} style={artStyle(art) as CSSProperties | undefined}>
      {toast.work
        ? <span className={styles.thumb} data-thumb="" aria-hidden="true"><Cover book={toast.work} onArt={setArt} /></span>
        : <Icon name={toast.icon ?? TONE_ICON[toast.tone ?? "info"]} size={16} className={styles.lead} aria-hidden="true" />}
      <span className={styles.message}>
        {toast.message}
        {toast.detail && <small>{toast.detail}</small>}
      </span>
      {toast.action && <button type="button" className={styles.action} onClick={() => void run()}>{toast.action.label}</button>}
      {sticky && <button type="button" className={styles.dismiss} aria-label="Dismiss" title="Dismiss" onClick={() => remove(toast.id)}><Icon name="close" size={14} aria-hidden="true" /></button>}
      {toast.progress !== undefined && (
        <span className={styles.progress} role="progressbar" aria-label={toast.message} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(toast.progress * 100)}>
          <i style={{ width: `${Math.round(toast.progress * 100)}%` }} />
        </span>
      )}
      {toast.showsTime && ms !== undefined && <span className={styles.time} data-time-left="" aria-hidden="true" style={{ animationDuration: `${ms}ms` }} />}
    </div>
  );
}

/** The toasts, bottom centre. Mounted once, at the app's root. */
export function Toasts() {
  const all = useSyncExternalStore(subscribe, () => toasts);
  return <div role="status" aria-live="polite" className={styles.stack}>
    {all.slice(-VISIBLE).map((toast) => <ToastView key={toast.id} toast={toast} />)}
  </div>;
}
