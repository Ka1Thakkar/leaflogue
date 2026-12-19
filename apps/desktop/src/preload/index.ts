import { LIBRARY_CHANGED_CHANNEL } from "@leaflogue/contracts";
import {
  AI_CHAT_PROGRESS_CHANNEL,
  APPEARANCE_CHANGED_CHANNEL,
  BRIDGE_CHANNELS,
  IMPORT_AUTOMATIC_CHANNEL,
  IMPORT_READERS_CHANGED_CHANNEL,
  SYNC_STATUS_CHANGED_CHANNEL,
  THREAD_GET_HIGHLIGHT_MEMBERSHIP_CHANNEL,
  UPDATES_AVAILABLE_CHANNEL,
  WINDOW_FULL_SCREEN_CHANNEL,
  type AppearanceConfiguration,
  type AssistantProgress,
  type AutomaticImport,
  type BookId,
  type BridgeInvokers,
  type ConnectedReader,
  type HighlightId,
  type LeaflogueBridge,
  type SyncStatus,
  type ThreadId,
} from "@leaflogue/contracts";
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

type Namespace = keyof typeof BRIDGE_CHANNELS;

/** Request-and-reply methods for one bridge namespace, built from the shared channel table. */
function invokers<N extends Namespace>(namespace: N): BridgeInvokers<N> {
  const channels: Readonly<Record<string, string>> = BRIDGE_CHANNELS[namespace];
  return Object.fromEntries(Object.entries(channels).map(([method, channel]) =>
    [method, (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)])) as BridgeInvokers<N>;
}

/** Subscribes to a main-process event; only payloads that pass `accept` reach the listener. */
function subscribe<T>(channel: string, accept: (value: unknown) => value is T, listener: (value: T) => void): () => void {
  const receive = (_event: IpcRendererEvent, value: unknown) => { if (accept(value)) listener(value); };
  ipcRenderer.on(channel, receive);
  return () => { ipcRenderer.removeListener(channel, receive); };
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const bridge: LeaflogueBridge = Object.freeze({
  windows: Object.freeze(invokers("windows")),
  changes: Object.freeze({ onChanged: (listener: () => void) => subscribe(LIBRARY_CHANGED_CHANNEL, (value: unknown): value is undefined => value === undefined, listener) }),
  catalog: Object.freeze(invokers("catalog")),
  subtitles: Object.freeze(invokers("subtitles")),
  calibre: Object.freeze(invokers("calibre")),
  articles: Object.freeze(invokers("articles")),
  reader: Object.freeze(invokers("reader")),
  system: Object.freeze(invokers("system")),
  library: Object.freeze(invokers("library")),
  covers: Object.freeze(invokers("covers")),
  organization: Object.freeze(invokers("organization")),
  threads: Object.freeze({
    ...invokers("threads"),
    getHighlightMembership: (bookId: BookId, highlightId: HighlightId) =>
      ipcRenderer.invoke(THREAD_GET_HIGHLIGHT_MEMBERSHIP_CHANNEL, { bookId, highlightId }) as Promise<readonly ThreadId[]>,
  }),
  daily: Object.freeze(invokers("daily")),
  imports: Object.freeze({
    ...invokers("imports"),
    onReadersChanged: (listener: (readers: readonly ConnectedReader[]) => void) =>
      subscribe(IMPORT_READERS_CHANGED_CHANNEL, (value): value is readonly ConnectedReader[] => Array.isArray(value), listener),
    onAutomaticImport: (listener: (event: AutomaticImport) => void) =>
      subscribe(IMPORT_AUTOMATIC_CHANNEL, (value): value is AutomaticImport => isObject(value) && "outcome" in value && "reader" in value, listener),
  }),
  sync: Object.freeze({
    ...invokers("sync"),
    onStatus: (listener: (status: SyncStatus) => void) =>
      subscribe(SYNC_STATUS_CHANGED_CHANNEL, (value): value is SyncStatus => isObject(value) && "state" in value, listener),
  }),
  backups: Object.freeze(invokers("backups")),
  exports: Object.freeze(invokers("exports")),
  statistics: Object.freeze(invokers("statistics")),
  dashboards: Object.freeze(invokers("dashboards")),
  widgets: Object.freeze(invokers("widgets")),
  updates: Object.freeze({
    ...invokers("updates"),
    onAvailable: (listener: (version: string) => void) =>
      subscribe(UPDATES_AVAILABLE_CHANNEL, (value): value is string => typeof value === "string", listener),
  }),
  remote: Object.freeze(invokers("remote")),
  works: Object.freeze(invokers("works")),
  sources: Object.freeze(invokers("sources")),
  ai: Object.freeze({
    ...invokers("ai"),
    onChatProgress: (listener: (progress: AssistantProgress) => void) =>
      subscribe(AI_CHAT_PROGRESS_CHANNEL, (value): value is AssistantProgress => isObject(value) && "requestId" in value && typeof value.requestId === "string" && "steps" in value && Array.isArray(value.steps), listener),
  }),
  appearance: Object.freeze({
    ...invokers("appearance"),
    onChanged: (listener: (configuration: AppearanceConfiguration) => void) =>
      subscribe(APPEARANCE_CHANGED_CHANNEL, (value): value is AppearanceConfiguration => isObject(value), listener),
  }),
});

contextBridge.exposeInMainWorld("leaflogue", bridge);

// Lets the sidebar and header make room for, and be dragged like, the macOS
// title bar; full screen hides the traffic lights, so the room goes with them.
function markPlatform(): void { document.documentElement.dataset.platform = process.platform; }
ipcRenderer.on(WINDOW_FULL_SCREEN_CHANNEL, (_event: IpcRendererEvent, fullScreen: unknown) => {
  if (typeof document === "undefined" || !document.documentElement) return;
  if (fullScreen === true) document.documentElement.dataset.fullScreen = "";
  else delete document.documentElement.dataset.fullScreen;
});
if (typeof document !== "undefined") {
  if (document.documentElement) markPlatform();
  else document.addEventListener("DOMContentLoaded", markPlatform, { once: true });
}
