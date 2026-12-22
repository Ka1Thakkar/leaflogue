import { BRIDGE_CHANNELS } from "@leaflogue/contracts";
import { AsyncLocalStorage } from "node:async_hooks";
const requestSender = new AsyncLocalStorage<number>();
export const currentRequestSender = () => requestSender.getStore();
let onMutation: (() => void) | undefined;
export function observeLibraryMutations(listener: () => void) { onMutation = listener; }
type ChannelGroups = { readonly [Group in keyof typeof BRIDGE_CHANNELS]: readonly (keyof (typeof BRIDGE_CHANNELS)[Group])[] };
/**
 * Every bridge channel, sorted by whether it changes what another window shows. A write tells every window to
 * refresh. Settings, files and reads don't, and nor does anything a refresh itself calls (a reading position, or
 * today's pick), which would refresh again forever. The test keeps every channel in exactly one list.
 */
export const LIBRARY_WRITES: ChannelGroups = {
  windows: [], covers: [], statistics: [], updates: [], remote: [], ai: [], appearance: [], exports: [], daily: [],
  catalog: ["addEpisodes", "addTracks", "saveSubtitles", "findLyrics"],
  subtitles: ["save"],
  calibre: ["link"],
  articles: ["save"],
  reader: ["unlink", "attach", "saveAnchor", "saveBookmarks", "relocate"],
  system: ["resolveAgentSuggestion"],
  library: ["createBook", "updateBookMetadata", "createHighlight", "updateHighlight", "createNote", "updateNote", "deleteHighlight", "deleteNote", "resetHighlightToSource", "deleteBook", "setBookArchived", "setBookReadingStatus", "setBookCompletionDate", "mergeBooks"],
  organization: ["createCollection", "updateCollection", "deleteCollection", "createTag", "updateTag", "deleteTag", "setBookCollection", "setBookTag", "setHighlightTag"],
  threads: ["create", "update", "delete", "setHighlightMembership"],
  imports: ["commit", "resolveConflict"],
  sync: ["run", "resolveConflict"],
  backups: ["restore"],
  dashboards: ["save"],
  widgets: ["save", "delete", "import"],
  works: ["create", "updateMetadata", "setStatus", "setContainedStatus", "pinQuote", "changeMedium", "createLink", "createContained", "updateLink", "deleteLink", "setDailyMedia"],
  sources: ["importFile", "saveText", "remove", "addReference", "removeReference"],
};
export const NOT_LIBRARY_WRITES: ChannelGroups = {
  windows: ["open", "reopen", "restoration", "background"],
  catalog: ["search", "searchWorks", "findShows", "findAlbums", "findSubtitles"],
  subtitles: ["describe"],
  calibre: ["describe", "choose", "search"],
  articles: ["preview", "cancel"],
  reader: ["open", "readPdf", "savePosition", "places"],
  system: ["describeMcp", "configureMcp", "lookupWord", "listAgentSuggestions", "describeShortcuts", "saveShortcuts", "closeWindow", "getCapabilities", "completeSetup", "openExternal"],
  library: ["findDuplicates", "listBooks", "getMetadataSource", "getBookContents", "listHighlights", "listReflections", "getHighlightSource", "listReadingStatusHistory"],
  covers: ["resolve", "cancel"],
  organization: ["listCollections", "listTags", "getBook", "listBooks"],
  threads: ["list", "get", "overview", "getHighlightMembership"],
  daily: ["get", "ensure"],
  imports: ["chooseFile", "chooseFolder", "listReaders", "chooseReader", "listConflicts", "listApprovals", "approveReader", "removeApproval", "recentAutomaticImports", "connectReader", "listRememberedReaders", "forgetReader"],
  sync: ["listConflicts", "status"],
  backups: ["create"],
  exports: ["create", "createMarkdown"],
  statistics: ["get"],
  dashboards: ["describe"],
  widgets: ["evaluate", "export"],
  updates: ["check", "install", "describe", "setAutomaticCheck", "setChannel"],
  remote: ["describe", "save", "check", "initialize", "google"],
  works: ["list", "get", "getContents", "listAll", "getMany", "listContainsLinks", "previewMediumChange", "listLinks", "listContained", "getDailyMedia"],
  sources: ["get", "listReferences"],
  ai: ["describe", "save", "saveAssistantAccess", "acceptTerms", "describeExplainTask", "chat", "explainPassage", "cancel", "localClaude", "listModels", "saveConnection", "removeConnection"],
  appearance: ["describe", "save", "exportTheme", "importTheme", "openThemesFolder"],
};
const channelsOf = (groups: ChannelGroups) => Object.entries(groups).flatMap(([group, methods]) =>
  (methods as readonly string[]).map((method) => (BRIDGE_CHANNELS as unknown as Record<string, Record<string, string>>)[group]![method]!));
const durableChannels = new Set<string>(channelsOf(LIBRARY_WRITES));
/** Lyrics fetched only to show are a read; kept lyrics become part of the library. */
const writesOnlyWhen: Readonly<Record<string, (args: readonly unknown[]) => boolean>> = {
  [BRIDGE_CHANNELS.catalog.findLyrics]: (args) => (args[0] as { keep?: unknown } | undefined)?.keep === true,
};
export function isLibraryMutation(channel: string, args: readonly unknown[] = []): boolean {
  return durableChannels.has(channel) && (writesOnlyWhen[channel]?.(args) ?? true);
}
export const libraryChannelClassification = { writes: channelsOf(LIBRARY_WRITES), others: channelsOf(NOT_LIBRARY_WRITES) };

import { isUuid, MAX_APP_STATE_FILTERS, MAX_APP_STATE_TEXT, MAX_HIGHLIGHT_PAGE, MAX_HIGHLIGHT_SEARCH_LENGTH, WORK_MEDIA, type AppStateSnapshot, type BridgeChannel, type BridgeChannelResult } from "@leaflogue/contracts";
import { isAiEffort, isAiModelId, MAX_COMPANION_HISTORY, validateCompanionInput } from "@leaflogue/ai";
import type { AiChatRequest, AiChatTurn, AiChoice, AiConnectionInput, AiSettingsInput, CommitImport, HighlightQuery, DeleteThread, EnsureDailyHighlight, NewThread, NoteId, QuoteLocation, ReadingStatusEvent, ReflectionQuery, ReadingStatusHistoryPage, ResolveImportConflict, ResolveSyncConflict, SetBookCompletionDate, SetBookReadingStatus, SetHighlightThreadMembership, SyncRunOptions, UpdateThread } from "@leaflogue/contracts";
import { plainObject, uuid } from "./ipc-guards";

const MAX_DESKTOP_STATUS_EVENTS = 100;

interface IpcEventLike {
  readonly sender?: { readonly id: number };
  readonly senderFrame?: { readonly url: string } | null;
}

interface IpcRegistrar {
  handle(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void;
}

/**
 * Answers one bridge channel for trusted app pages only. Arguments arrive from
 * the renderer and stay `unknown` until the handler validates them; the reply
 * must match the bridge method the channel serves (see BRIDGE_CHANNELS).
 */
export function registerTrustedHandler<C extends BridgeChannel>(
  registrar: IpcRegistrar,
  channel: C,
  isPackaged: () => boolean,
  handler: (...args: never[]) => BridgeChannelResult<C> | Promise<BridgeChannelResult<C>>,
): void {
  registrar.handle(channel, (event, ...args) => {
    assertTrustedSenderUrl(event.senderFrame?.url, isPackaged());
    return requestSender.run(event.sender?.id ?? -1, () => {
      const result = (handler as (...values: unknown[]) => unknown)(...args);
      if (!isLibraryMutation(channel, args)) return result;
      return Promise.resolve(result).then((value) => { onMutation?.(); return value; });
    });
  });
}

export function assertTrustedSenderUrl(senderUrl: string | undefined, packaged: boolean): void {
  if (!senderUrl) throw new Error("Untrusted application request");
  let url: URL;
  try {
    url = new URL(senderUrl);
  } catch {
    throw new Error("Untrusted application request");
  }
  const trustedPackaged = url.protocol === "leaflogue:" && url.hostname === "app";
  const trustedDevelopment =
    !packaged &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
    (url.protocol === "http:" || url.protocol === "https:");
  if (!trustedPackaged && !trustedDevelopment) throw new Error("Untrusted application request");
}

export function validateCommitImport(value: unknown): CommitImport {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Import review is invalid");
  }
  const input = value as Record<string, unknown>;
  if (!uuid(input.token) ||
      !uuid(input.sourceId)) {
    throw new Error("Import review is invalid");
  }
  if (input.newSourceName !== undefined &&
      (typeof input.newSourceName !== "string" || !input.newSourceName.trim() || input.newSourceName.length > 200)) {
    throw new Error("Import source name is invalid");
  }
  let bookSelections: CommitImport["bookSelections"];
  if (input.bookSelections !== undefined) {
    if (!Array.isArray(input.bookSelections) || input.bookSelections.length > 100_000) throw new Error("Import book selections are invalid");
    const seen = new Set<string>();
    bookSelections = input.bookSelections.map((selection: unknown) => {
      if (!selection || typeof selection !== "object" || Array.isArray(selection)) throw new Error("Import book selection is invalid");
      const row = selection as Record<string, unknown>;
      if (typeof row.providerRecordId !== "string" || !row.providerRecordId || row.providerRecordId.length > 2000 || seen.has(row.providerRecordId) || (row.bookId !== null && (!uuid(row.bookId)))) throw new Error("Import book selection is invalid");
      seen.add(row.providerRecordId);
      return { providerRecordId: row.providerRecordId, bookId: row.bookId as NonNullable<CommitImport["bookSelections"]>[number]["bookId"] };
    });
  }
  if (input.includeOptIn !== undefined && typeof input.includeOptIn !== "boolean") throw new Error("Import review is invalid");
  return {
    token: input.token,
    sourceId: input.sourceId,
    ...(bookSelections ? { bookSelections } : {}),
    ...(input.includeOptIn === true ? { includeOptIn: true } : {}),
    ...(typeof input.newSourceName === "string" ? { newSourceName: input.newSourceName.trim() } : {}),
  };
}

export function validateConflictResolution(value: unknown): ResolveImportConflict {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Import conflict resolution is invalid");
  }
  const input = value as Record<string, unknown>;
  if (!uuid(input.id) ||
      (input.resolution !== "keep-local" && input.resolution !== "use-incoming")) {
    throw new Error("Import conflict resolution is invalid");
  }
  return { id: input.id as ResolveImportConflict["id"], resolution: input.resolution };
}

export function validateSyncConflictResolution(value: unknown): ResolveSyncConflict {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Sync conflict resolution is invalid");
  }
  const input = value as Record<string, unknown>;
  if (!uuid(input.id) ||
      (input.resolution !== "restore" && input.resolution !== "discard") ||
      typeof input.expectedRevision !== "number" || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new Error("Sync conflict resolution is invalid");
  }
  return { id: input.id as ResolveSyncConflict["id"], resolution: input.resolution, expectedRevision: input.expectedRevision };
}

export function validateSyncRunOptions(value: unknown): SyncRunOptions {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Sync options are invalid");
  }
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => key !== "confirmDetachNoteId") ||
      (input.confirmDetachNoteId !== undefined &&
        (typeof input.confirmDetachNoteId !== "string" || input.confirmDetachNoteId.length < 1 ||
          input.confirmDetachNoteId.length > 512))) {
    throw new Error("Sync options are invalid");
  }
  return typeof input.confirmDetachNoteId === "string"
    ? { confirmDetachNoteId: input.confirmDetachNoteId as NoteId }
    : {};
}

export function validateSetBookReadingStatus(value: unknown): SetBookReadingStatus {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Reading status is invalid");
  }
  const input = value as Record<string, unknown>;
  if (!uuid(input.id) ||
      (input.status !== "unread" && input.status !== "reading" && input.status !== "finished" && input.status !== "paused") ||
      typeof input.expectedRevision !== "number" || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
    throw new Error("Reading status is invalid");
  }
  return {
    id: input.id as SetBookReadingStatus["id"],
    status: input.status,
    expectedRevision: input.expectedRevision,
  };
}

export function validateSetBookCompletionDate(value: unknown): SetBookCompletionDate {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Completion date is invalid");
  }
  const input = value as Record<string, unknown>;
  if (!uuid(input.id) ||
      (input.completedOn !== undefined && (typeof input.completedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(input.completedOn))) ||
      typeof input.expectedRevision !== "number" || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
    throw new Error("Completion date is invalid");
  }
  return {
    id: input.id as SetBookCompletionDate["id"],
    ...(typeof input.completedOn === "string" ? { completedOn: input.completedOn } : {}),
    expectedRevision: input.expectedRevision,
  };
}

/** Only credential-free https links written in notes may leave the app. */
export function validateExternalUrl(value: unknown): URL {
  if (typeof value !== "string" || !value || value.length > 2_048) throw new Error("Link is invalid");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Link is invalid");
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw new Error("Only https links can be opened");
  return url;
}

export function validateReflectionQuery(value: unknown): ReflectionQuery {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Reflection query is invalid");
  const input = value as Record<string, unknown>;
  const integer = (key: string, minimum: number, maximum: number) => input[key] === undefined ||
    (typeof input[key] === "number" && Number.isSafeInteger(input[key]) && input[key] >= minimum && input[key] <= maximum);
  if (Object.keys(input).some((key) => !["medium", "bookId", "includeContained", "offset", "limit"].includes(key)) ||
      (input.includeContained !== undefined && typeof input.includeContained !== "boolean") ||
      (input.medium !== undefined && (typeof input.medium !== "string" || !["any", ...WORK_MEDIA].includes(input.medium))) ||
      (input.bookId !== undefined && (!uuid(input.bookId))) ||
      !integer("offset", 0, 1_000_000) || !integer("limit", 1, MAX_HIGHLIGHT_PAGE)) {
    throw new Error("Reflection query is invalid");
  }
  return Object.fromEntries(Object.entries(input).filter(([, entry]) => entry !== undefined)) as ReflectionQuery;
}

export function validateHighlightQuery(value: unknown): HighlightQuery {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Highlight query is invalid");
  }
  const input = value as Record<string, unknown>;
  const allowedKeys = new Set(["bookId", "includeContained", "medium", "search", "source", "notes", "tagId", "dateKind", "dateFrom", "dateBefore", "sort", "offset", "limit"]);
  const optionalUuid = (key: string) => input[key] === undefined || (typeof input[key] === "string" && isUuid(input[key]));
  const optionalChoice = (key: string, choices: readonly string[]) =>
    input[key] === undefined || (typeof input[key] === "string" && choices.includes(input[key]));
  const optionalInteger = (key: string, minimum: number, maximum: number) => input[key] === undefined ||
    (typeof input[key] === "number" && Number.isSafeInteger(input[key]) && input[key] >= minimum && input[key] <= maximum);
  if (Object.keys(input).some((key) => !allowedKeys.has(key)) ||
      !optionalUuid("bookId") || !optionalUuid("tagId") ||
      (input.includeContained !== undefined && typeof input.includeContained !== "boolean") ||
      (input.search !== undefined && (typeof input.search !== "string" || input.search.length > MAX_HIGHLIGHT_SEARCH_LENGTH)) ||
      !optionalChoice("medium", ["any", ...WORK_MEDIA]) ||
      !optionalChoice("source", ["imported", "manual"]) ||
      !optionalChoice("notes", ["with", "without"]) ||
      !optionalChoice("dateKind", ["created", "imported"]) ||
      !optionalChoice("sort", ["oldest", "newest", "updated", "relevance"]) ||
      !optionalInteger("dateFrom", Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) ||
      !optionalInteger("dateBefore", Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) ||
      !optionalInteger("offset", 0, 1_000_000) ||
      !optionalInteger("limit", 1, MAX_HIGHLIGHT_PAGE) ||
      (input.sort === "relevance" && (typeof input.search !== "string" || !input.search.trim()))) {
    throw new Error("Highlight query is invalid");
  }
  return Object.fromEntries(Object.entries(input).filter(([, entry]) => entry !== undefined)) as HighlightQuery;
}

export function readingStatusHistoryPage(events: readonly ReadingStatusEvent[]): ReadingStatusHistoryPage {
  return {
    events: events.slice(0, MAX_DESKTOP_STATUS_EVENTS),
    hasMore: events.length > MAX_DESKTOP_STATUS_EVENTS,
  };
}

export function validateThreadCreate(value: unknown): NewThread {
  const input = threadRecord(value);
  return threadFields(input);
}

export function validateThreadUpdate(value: unknown): UpdateThread {
  const input = threadRecord(value);
  return { id: threadId(input.id), ...threadFields(input), expectedRevision: threadRevision(input.expectedRevision) };
}

export function validateThreadDelete(value: unknown): DeleteThread {
  const input = threadRecord(value);
  return { id: threadId(input.id), expectedRevision: threadRevision(input.expectedRevision) };
}

export function validateThreadMembership(value: unknown): SetHighlightThreadMembership {
  const input = threadRecord(value);
  if (!Array.isArray(input.threadIds) || input.threadIds.length > 20) throw new Error("Thread membership is invalid");
  return {
    bookId: threadId(input.bookId),
    highlightId: threadId(input.highlightId),
    threadIds: input.threadIds.map(threadId),
    expectedHighlightRevision: threadRevision(input.expectedHighlightRevision),
  };
}

export function validateDailyRequest(value: unknown): EnsureDailyHighlight {
  const input = threadRecord(value);
  if (typeof input.timezone !== "string" || !input.timezone.trim() ||
      new TextEncoder().encode(input.timezone.trim()).length > 100 ||
      (input.another !== undefined && typeof input.another !== "boolean")) {
    throw new Error("Daily highlight request is invalid");
  }
  return { timezone: input.timezone.trim(), ...(typeof input.another === "boolean" ? { another: input.another } : {}) };
}

/** A connection or provider id as the config spells them. */
const AI_ID = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const aiId = (value: unknown): value is string => typeof value === "string" && AI_ID.test(value);
const aiModel = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;
const onlyKeys = (input: Record<string, unknown>, allowed: readonly string[]) => Object.keys(input).every((key) => allowed.includes(key));

export function validateAiSettings(value: unknown): AiSettingsInput {
  if (!plainObject(value) || !onlyKeys(value, ["enabled", "selectedConnection"]) || typeof value.enabled !== "boolean" || !aiId(value.selectedConnection)) {
    throw new Error("AI settings are invalid");
  }
  return { enabled: value.enabled, selectedConnection: value.selectedConnection };
}

export function validateAiConnection(value: unknown): AiConnectionInput {
  // A location is a path or null (find it / use the default); the config checks it is a full path.
  const location = (item: unknown) => item === undefined || item === null || (typeof item === "string" && item.length > 0 && item.length <= 4_096);
  if (!plainObject(value) ||
      !onlyKeys(value, ["id", "provider", "label", "model", "effort", "apiKey", "clearSavedApiKey", "claudeCommand", "claudeConfigDirectory", "codexCommand", "codexConfigDirectory", "models", "endpoint", "agentCommand", "agentArgs"]) ||
      (value.id !== undefined && !aiId(value.id)) || !aiId(value.provider) || !aiModel(value.model) ||
      typeof value.label !== "string" || value.label.length > 60 ||
      (value.effort !== undefined && value.effort !== null && !isAiEffort(value.effort)) ||
      !location(value.claudeCommand) || !location(value.claudeConfigDirectory) ||
      !location(value.agentCommand) ||
      (value.agentCommand === null) ||
      (value.endpoint !== undefined && (typeof value.endpoint !== "string" || value.endpoint.length > 2048)) ||
      (value.models !== undefined && (!Array.isArray(value.models) || value.models.length === 0 || value.models.length > 100 || !value.models.every(isAiModelId))) ||
      (value.agentArgs !== undefined && (!Array.isArray(value.agentArgs) || value.agentArgs.length > 64 || !value.agentArgs.every(arg => typeof arg === "string" && arg.length > 0 && arg.length <= 4096 && !arg.includes("\0")))) ||
      !location(value.codexCommand) || !location(value.codexConfigDirectory) ||
      (value.apiKey !== undefined && (typeof value.apiKey !== "string" || !value.apiKey.trim() || value.apiKey.length > 8_192)) ||
      (value.clearSavedApiKey !== undefined && typeof value.clearSavedApiKey !== "boolean") ||
      (value.apiKey !== undefined && value.clearSavedApiKey === true)) {
    throw new Error("AI connection is invalid");
  }
  return {
    ...(typeof value.id === "string" ? { id: value.id } : {}),
    provider: value.provider,
    label: value.label,
    model: value.model,
    ...(value.effort === null || isAiEffort(value.effort) ? { effort: value.effort } : {}),
    ...(Array.isArray(value.models) ? { models: value.models as string[] } : {}),
    ...(typeof value.endpoint === "string" ? { endpoint: value.endpoint } : {}),
    ...(typeof value.agentCommand === "string" ? { agentCommand: value.agentCommand } : {}),
    ...(Array.isArray(value.agentArgs) ? { agentArgs: value.agentArgs as string[] } : {}),
    ...(typeof value.apiKey === "string" ? { apiKey: value.apiKey } : {}),
    ...(typeof value.clearSavedApiKey === "boolean" ? { clearSavedApiKey: value.clearSavedApiKey } : {}),
    ...(value.codexCommand !== undefined ? { codexCommand: value.codexCommand as string | null } : {}),
    ...(value.codexConfigDirectory !== undefined ? { codexConfigDirectory: value.codexConfigDirectory as string | null } : {}),
    ...(value.claudeCommand !== undefined ? { claudeCommand: value.claudeCommand as string | null } : {}),
    ...(value.claudeConfigDirectory !== undefined ? { claudeConfigDirectory: value.claudeConfigDirectory as string | null } : {}),
  };
}

/** Conversation turns sent back for context: only a role and its text, nothing else. */
export function validateChatHistory(value: unknown): AiChatTurn[] {
  if (!Array.isArray(value)) throw new Error("AI request is invalid");
  return value.map((item: unknown) => {
    if (!plainObject(item) || !onlyKeys(item, ["role", "text"]) || (item.role !== "reader" && item.role !== "companion") || typeof item.text !== "string") throw new Error("AI request is invalid");
    return { role: item.role, text: item.text };
  });
}

export function validateAiChatRequest(value: unknown): AiChatRequest {
  if (!plainObject(value) || !onlyKeys(value, ["requestId", "choice", "question", "history", "appState"]) ||
      !uuid(value.requestId) || typeof value.question !== "string" || !Array.isArray(value.history) || value.history.length > MAX_COMPANION_HISTORY) throw new Error("AI request is invalid");
  const choice = validateAiChoice(value.choice);
  if (!choice) throw new Error("Choose an AI connection and model");
  const history = validateChatHistory(value.history);
  validateCompanionInput({ prompt: value.question, history });
  const appState = value.appState === undefined ? undefined : validateAppState(value.appState);
  return { requestId: value.requestId, choice, question: value.question, history, ...(appState ? { appState } : {}) };
}

/** The reader's view: short names and ids only, bounded, so it can never carry library text. */
export function validateAppState(value: unknown): AppStateSnapshot {
  const text = (item: unknown) => typeof item === "string" && item.length <= MAX_APP_STATE_TEXT;
  const fail = () => { throw new Error("App state is invalid"); };
  if (!plainObject(value) || !onlyKeys(value, ["page", "work", "quoteId", "reader", "filters"]) || !text(value.page)) fail();
  const state = value as Record<string, unknown>;
  const work = state.work;
  if (work !== undefined && (!plainObject(work) || !onlyKeys(work, ["id", "title", "medium"]) || !uuid(work.id) || !text(work.title) || !(WORK_MEDIA as readonly unknown[]).includes(work.medium))) fail();
  if (state.quoteId !== undefined && !uuid(state.quoteId)) fail();
  const reader = state.reader;
  if (reader !== undefined && (!plainObject(reader) || !onlyKeys(reader, ["workId", "title", "chapter"]) || !uuid(reader.workId) || !text(reader.title) || (reader.chapter !== undefined && !text(reader.chapter)))) fail();
  const filters = state.filters;
  if (filters !== undefined && (!plainObject(filters) || Object.keys(filters).length > MAX_APP_STATE_FILTERS || Object.entries(filters).some(([key, item]) => key.length > 40 || !text(item)))) fail();
  return state as unknown as AppStateSnapshot;
}

export function validateAiChoice(value: unknown): AiChoice | undefined {
  if (value === undefined) return undefined;
  if (!plainObject(value) || !onlyKeys(value, ["connectionId", "model", "effort"]) || !aiId(value.connectionId) || !aiModel(value.model) ||
      (value.effort !== undefined && !isAiEffort(value.effort))) {
    throw new Error("AI choice is invalid");
  }
  return { connectionId: value.connectionId, model: value.model, ...(isAiEffort(value.effort) ? { effort: value.effort } : {}) };
}

export function validateAiConnectionId(value: unknown): string {
  if (!aiId(value)) throw new Error("AI connection is invalid");
  return value;
}

/**
 * The renderer may keep an explanation as an AI note; it may not claim a note
 * was imported, which would promise an imported original that does not exist.
 */
export function validateNoteOrigin(value: unknown): "reader" | "ai" {
  if (value !== "reader" && value !== "ai") throw new Error("Note origin is invalid");
  return value;
}

const QUOTE_LOCATION_KEYS = new Set(["version", "kind", "at", "page", "speaker", "scene", "episode", "chapter", "character"]);

/**
 * A quote's mark crosses as a fresh, flat copy of known keys holding short
 * strings or finite numbers. Storage checks it against the work's medium,
 * which only it knows. Null (clear the mark) is allowed only on an edit.
 */
export function validateQuoteLocationInput(value: unknown, clearable: true): QuoteLocation | null | undefined;
export function validateQuoteLocationInput(value: unknown, clearable: false): QuoteLocation | undefined;
export function validateQuoteLocationInput(value: unknown, clearable: boolean): QuoteLocation | null | undefined {
  if (value === undefined) return undefined;
  if (value === null && clearable) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error("Quote location is invalid");
  }
  const copy: Record<string, string | number> = {};
  for (const [key, entry] of Object.entries(value)) {
    const fits = typeof entry === "number" ? Number.isFinite(entry) : typeof entry === "string" && entry.length <= 1_000;
    if (!QUOTE_LOCATION_KEYS.has(key) || !fits) throw new Error("Quote location is invalid");
    copy[key] = entry as string | number;
  }
  return copy as unknown as QuoteLocation;
}

function threadRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Thread request is invalid");
  return value as Record<string, unknown>;
}
function threadId(value: unknown): never {
  if (!uuid(value)) throw new Error("Thread identifier is invalid");
  return value as never;
}
function threadRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error("Thread revision is invalid");
  return value;
}
function threadFields(input: Record<string, unknown>): NewThread {
  if (typeof input.name !== "string") throw new Error("Thread name is invalid");
  const name = input.name.trim().replace(/\s+/gu, " ");
  if (!name || name.length > 120) throw new Error("Thread name is invalid");
  if (input.description !== undefined && typeof input.description !== "string") throw new Error("Thread description is invalid");
  const description = typeof input.description === "string" ? input.description.trim() : undefined;
  if (description && description.length > 1_000) throw new Error("Thread description is invalid");
  return { name, ...(description ? { description } : {}) };
}
