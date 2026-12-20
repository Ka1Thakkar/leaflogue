import { WINDOW_OPEN_CHANNEL, WINDOW_REOPEN_CHANNEL, WORKSPACE_SETTINGS_CHANNEL, BACKGROUND_SETTINGS_CHANNEL, LIBRARY_CHANGED_CHANNEL, type AutomaticImport } from "@leaflogue/contracts";
import { WindowWorkspace, defaultWindowSize, internalWindowRoute, type SavedWindow } from "./window-workspace";
import { currentRequestSender, observeLibraryMutations } from "./ipc-security";
import { ResumeWrites } from "./resume-writes";
import { sheetsCredentials } from "./sheets-auth";
import { runCustomAgent } from "./custom-agent";
import { runLocalCodex } from "./local-codex";
import { AiFailure, aiProviderName, effectiveAiEffort, aiTrainsOnFreeTier, companionInScope, companionNeedsScopeCheck, companionOutOfScope, companionRequest, companionScopeRequest, explainPassageDisclosure, explainPassageRequest, generateAiText, isLocalAiProvider, CUSTOM_AGENT_PROVIDER_ID, LOCAL_CLAUDE_PROVIDER_ID, LOCAL_CODEX_PROVIDER_ID, markAiFailure, parseCompanionAnswer, parseExplanation, validateCompanionInput, type AiRuntime, type AiRuntimeProvider, type AiTextRequest, type AiTextResponse, type AiEffort, type CompanionInput, type ExplainPassageDisclosure } from "@leaflogue/ai";
import { findLocalClaude, locateLocalClaude, runLocalClaude } from "./local-claude";
import { sourceFromText, validateNewWorkReference, validateRemoveWorkReference, validateRemoveWorkSource, validateSaveWorkSourceText, validateSourceRevision, validateSourceWorkId } from "./source-ipc";
import { SOURCES_ADD_REFERENCE_CHANNEL, SOURCES_GET_CHANNEL, SOURCES_IMPORT_FILE_CHANNEL, SOURCES_LIST_REFERENCES_CHANNEL, SOURCES_REMOVE_CHANNEL, SOURCES_REMOVE_REFERENCE_CHANNEL, SOURCES_SAVE_TEXT_CHANNEL, SOURCE_LIMITS } from "@leaflogue/contracts";
import { validateAddCatalogEpisodes, validateAddCatalogTracks, validateAlbumSearch, validateFindCatalogLyrics, validateSaveCatalogSubtitles, validateSetContainedStatus, validateListAllWorks, validateWorkIds, validateShowSearch, validateChangeWorkMedium, validateDailyMedia, validateDeleteWorkLink, validateNewContainedWork, validateNewWork, validateNewWorkLink, validatePinQuote, validateUpdateWorkLink, validateUpdateWorkMetadata, validateWorkMediumPreview, validateWorkQuery } from "./work-ipc";
import {
  WORKS_CHANGE_MEDIUM_CHANNEL, WORKS_CONTENTS_CHANNEL, WORKS_CREATE_CHANNEL, WORKS_CREATE_CONTAINED_CHANNEL, WORKS_CREATE_LINK_CHANNEL, WORKS_DAILY_MEDIA_CHANNEL, WORKS_DELETE_LINK_CHANNEL,
  WORKS_GET_CHANNEL, WORKS_LIST_CHANNEL, WORKS_LIST_CONTAINED_CHANNEL, WORKS_LIST_LINKS_CHANNEL, WORKS_PIN_QUOTE_CHANNEL, WORKS_PREVIEW_MEDIUM_CHANNEL, WORKS_SET_DAILY_MEDIA_CHANNEL, WORKS_SET_CONTAINED_STATUS_CHANNEL, WORKS_LIST_ALL_CHANNEL, WORKS_GET_MANY_CHANNEL, WORKS_LIST_CONTAINS_LINKS_CHANNEL, WORKS_SET_STATUS_CHANNEL,
  WORKS_UPDATE_LINK_CHANNEL, WORKS_UPDATE_METADATA_CHANNEL, type WorkId, type WorkLinkQuery,
} from "@leaflogue/contracts";
import { isUuid, suggestedImportSourceName as importSourceName, type RemoteProviderId } from "@leaflogue/contracts";
import { ARTICLE_PREVIEW_CHANNEL, ARTICLE_SAVE_CHANNEL, ARTICLE_CANCEL_CHANNEL } from "@leaflogue/contracts";
import { ArticleCapture } from "./article-capture";
import { chosenAiConnection, normalizeHighlightColour, type BridgeChannel, type BridgeChannelResult } from "@leaflogue/contracts";
import { CalibreLibrary } from "./calibre";
import { CALIBRE_DESCRIBE_CHANNEL, CALIBRE_CHOOSE_CHANNEL, CALIBRE_SEARCH_CHANNEL, CALIBRE_LINK_CHANNEL, READER_UNLINK_CHANNEL } from "@leaflogue/contracts";
import { downloadOpenSubtitles, fetchLrclibLyrics, fetchMusicBrainzTracks, fetchTvmazeEpisodes, findMusicBrainzReleases, findTvmazeShows, searchCatalog, searchOpenSubtitles, searchWorkCatalog } from "@leaflogue/catalog";
import { UNKEPT_SOURCE_REVISION, type SaveWorkSource, type SubtitleSettingsInput, type WorkSource } from "@leaflogue/contracts";
import { isTimedSource, readablePlace, textSourceKind } from "@leaflogue/domain";
import { CATALOG_ADD_TRACKS_CHANNEL, CATALOG_FIND_ALBUMS_CHANNEL, CATALOG_FIND_LYRICS_CHANNEL, CATALOG_FIND_SUBTITLES_CHANNEL, CATALOG_SAVE_SUBTITLES_CHANNEL, SUBTITLES_DESCRIBE_CHANNEL, SUBTITLES_SAVE_SETTINGS_CHANNEL } from "@leaflogue/contracts";
import { CATALOG_ADD_EPISODES_CHANNEL, CATALOG_FIND_SHOWS_CHANNEL, CATALOG_SEARCH_CHANNEL, CATALOG_SEARCH_WORKS_CHANNEL, CATALOG_WORK_MEDIA, type CatalogWorkMedium } from "@leaflogue/contracts";
import { MAX_READER_PLACES_BOOKS, PDF_BYTES_CHANNEL, READER_ANCHOR_CHANNEL, READER_BOOKMARKS_CHANNEL, READER_ATTACH_CHANNEL, READER_OPEN_CHANNEL, READER_PLACES_CHANNEL, READER_POSITION_CHANNEL, READER_RELOCATE_CHANNEL } from "@leaflogue/contracts";
import { readerFileAttached, ReaderStore } from "./reader-store";
import { mcpAccessFile, readMcpAccess, saveMcpAccess } from "./mcp-access";
import { listOutsideSuggestions, outsideSuggestionsFolder, removeOutsideSuggestion } from "./outside-suggestions";
import { serveLocalMcp } from "./mcp-server";
import type { LocalCliMcp, McpCommand } from "./local-cli";
import { answerWithAssistant } from "./assistant-answer";
import { localToolReader } from "./local-tool-reader";
import { assistantSessionsRoot } from "./assistant-session";
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { lookupWord } from "./dictionary";
import { createHash, randomUUID } from "node:crypto";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} from "electron";
import { BACKGROUND_ARGUMENT, BackgroundPreferences, launchedInBackground, loginStartFor, type LoginStart } from "./background";
import { TRAY_COLOR, TRAY_TEMPLATE } from "./tray-icon";
import {
  LIBRARY_CREATE_CHANNEL,
  LIBRARY_UPDATE_METADATA_CHANNEL,
  LIBRARY_METADATA_SOURCE_CHANNEL,
  LIBRARY_CREATE_HIGHLIGHT_CHANNEL,
  LIBRARY_CREATE_NOTE_CHANNEL,
  LIBRARY_GET_CONTENTS_CHANNEL,
  LIBRARY_LIST_HIGHLIGHTS_CHANNEL,
  LIBRARY_LIST_REFLECTIONS_CHANNEL,
  LIBRARY_EXPORT_CHANNEL,
  LIBRARY_LIST_CHANNEL,
  LIBRARY_LIST_READING_STATUS_CHANNEL,
  LIBRARY_MERGE_BOOKS_CHANNEL,
  LIBRARY_SET_BOOK_ARCHIVED_CHANNEL,
  LIBRARY_DELETE_BOOK_CHANNEL,
  LIBRARY_SET_COMPLETION_DATE_CHANNEL,
  LIBRARY_SET_READING_STATUS_CHANNEL,
  LIBRARY_UPDATE_HIGHLIGHT_CHANNEL,
  LIBRARY_UPDATE_NOTE_CHANNEL,
  LIBRARY_DELETE_HIGHLIGHT_CHANNEL,
  LIBRARY_DELETE_NOTE_CHANNEL,
  LIBRARY_HIGHLIGHT_SOURCE_CHANNEL,
  LIBRARY_RESET_HIGHLIGHT_CHANNEL,
  ORGANIZATION_LIST_COLLECTIONS_CHANNEL,
  ORGANIZATION_LIST_TAGS_CHANNEL,
  ORGANIZATION_GET_BOOK_CHANNEL,
  ORGANIZATION_LIST_BOOKS_CHANNEL,
  ORGANIZATION_CREATE_COLLECTION_CHANNEL,
  ORGANIZATION_UPDATE_COLLECTION_CHANNEL,
  ORGANIZATION_DELETE_COLLECTION_CHANNEL,
  ORGANIZATION_CREATE_TAG_CHANNEL,
  ORGANIZATION_UPDATE_TAG_CHANNEL,
  ORGANIZATION_DELETE_TAG_CHANNEL,
  ORGANIZATION_SET_BOOK_COLLECTION_CHANNEL,
  ORGANIZATION_SET_BOOK_TAG_CHANNEL,
  ORGANIZATION_SET_HIGHLIGHT_TAG_CHANNEL,
  THREAD_LIST_CHANNEL,
  THREAD_GET_CHANNEL,
  THREAD_OVERVIEW_CHANNEL,
  THREAD_GET_HIGHLIGHT_MEMBERSHIP_CHANNEL,
  THREAD_CREATE_CHANNEL,
  THREAD_UPDATE_CHANNEL,
  THREAD_DELETE_CHANNEL,
  THREAD_SET_HIGHLIGHT_MEMBERSHIP_CHANNEL,
  DAILY_GET_CHANNEL,
  DAILY_ENSURE_CHANNEL,
  IMPORT_CHOOSE_CHANNEL,
  IMPORT_CHOOSE_FOLDER_CHANNEL,
  IMPORT_READERS_LIST_CHANNEL,
  IMPORT_READER_CHOOSE_CHANNEL,
  IMPORT_READERS_CHANGED_CHANNEL,
  IMPORT_APPROVALS_LIST_CHANNEL,
  IMPORT_READER_APPROVE_CHANNEL,
  IMPORT_APPROVAL_REMOVE_CHANNEL,
  IMPORT_AUTOMATIC_CHANNEL,
  IMPORT_AUTOMATIC_RECENT_CHANNEL,
  IMPORT_FOLDER_WATCH_CHANNEL,
  IMPORT_FOLDERS_LIST_CHANNEL,
  IMPORT_FOLDER_FORGET_CHANNEL,
  IMPORT_COMMIT_CHANNEL,
  IMPORT_CONFLICTS_LIST_CHANNEL,
  IMPORT_CONFLICT_RESOLVE_CHANNEL,
  SYNC_CONFLICTS_LIST_CHANNEL,
  SYNC_CONFLICT_RESOLVE_CHANNEL,
  SYNC_RUN_CHANNEL,
  SYNC_STATUS_CHANNEL,
  SYNC_STATUS_CHANGED_CHANNEL,
  BACKUP_CREATE_CHANNEL,
  UPDATES_CHECK_CHANNEL,
  LIBRARY_EXPORT_MARKDOWN_CHANNEL,
  LIBRARY_STATISTICS_CHANNEL,
  LIBRARY_DUPLICATES_CHANNEL,
  UPDATES_INSTALL_CHANNEL,
  UPDATES_DESCRIBE_CHANNEL,
  UPDATES_SET_AUTOMATIC_CHANNEL,
  UPDATES_SET_CHANNEL_CHANNEL,
  type UpdateChannelSwitch,
  type UpdateSettings,
  type UpdateStatus,
  DASHBOARDS_DESCRIBE_CHANNEL,
  DASHBOARDS_SAVE_CHANNEL,
  UPDATES_AVAILABLE_CHANNEL,
  WINDOW_FULL_SCREEN_CHANNEL,
  BACKUP_RESTORE_CHANNEL,
  REMOTE_CHECK_CHANNEL,
  REMOTE_DESCRIBE_CHANNEL,
  REMOTE_INITIALIZE_CHANNEL,
  REMOTE_GOOGLE_CHANNEL,
  REMOTE_SAVE_CHANNEL,
  AI_DESCRIBE_CHANNEL,
  AI_SAVE_CHANNEL,
  AI_ACCEPT_TERMS_CHANNEL,
  AI_DESCRIBE_TASK_CHANNEL,
  AI_EXPLAIN_CHANNEL, AI_CHAT_CHANNEL, AI_CHAT_PROGRESS_CHANNEL, AI_SAVE_ASSISTANT_ACCESS_CHANNEL,
  AI_CANCEL_CHANNEL,
  AI_LOCAL_CLAUDE_CHANNEL,
  AI_SAVE_CONNECTION_CHANNEL,
  AI_REMOVE_CONNECTION_CHANNEL,
  APPEARANCE_DESCRIBE_CHANNEL,
  APPEARANCE_SAVE_CHANNEL,
  APPEARANCE_CHANGED_CHANNEL,
  APPEARANCE_EXPORT_THEME_CHANNEL,
  APPEARANCE_IMPORT_THEME_CHANNEL,
  APPEARANCE_OPEN_THEMES_FOLDER_CHANNEL,
  COVER_RESOLVE_CHANNEL,
  COVER_CANCEL_CHANNEL,
  SYSTEM_CAPABILITIES_CHANNEL,
  SYSTEM_COMPLETE_SETUP_CHANNEL,
  SYSTEM_OPEN_EXTERNAL_CHANNEL,
  DICTIONARY_LOOKUP_CHANNEL,
  MCP_DESCRIBE_CHANNEL,
  SHORTCUTS_DESCRIBE_CHANNEL,
  SHORTCUTS_SAVE_CHANNEL,
  WINDOW_CLOSE_CHANNEL,
  MCP_CONFIGURE_CHANNEL,
  AGENT_SUGGESTIONS_LIST_CHANNEL,
  AGENT_SUGGESTIONS_RESOLVE_CHANNEL,
  MAX_NOTE_BYTES,
  type NewBook,
  type NewHighlight,
  type NewNote,
  type BookId,
  type HighlightId,
  type MergeBooks,
  type NoteId,
  type SetBookArchived,
  type UpdateHighlight,
  type UpdateNote,
  type UpdateBookMetadata,
  type DeleteHighlight,
  type DeleteNote,
  type ResetHighlightToSource,
  type BackupReceipt,
  type RestoreReceipt,
  type WorkMedium,
  type MarkdownExportReceipt,
  type LibraryExportReceipt,
  type RemoteConfigurationSummary,
  type RemoteDatabaseStatus,
  type AiChoice,
  type AiConfigurationSummary,
  type AssistantAccess,
  type AiTaskDisclosure,
  type ExplainPassageRequest,
  type PassageExplanation,
  type AppearanceConfiguration,
  type ThemeExportReceipt,
  type AppearanceSettingsInput,
  type ImportPreview,
  type CommitImport,
  type ImportProvider,
  type ImportReceipt,
  type PendingImport,
  type ReaderApproval,
  type SystemCapabilities,
  type CollectionId,
  type TagId,
  type NewCollection,
  type NewTag,
  type UpdateCollection,
  type UpdateTag,
  type DeleteCollection,
  type DeleteTag,
  type SetBookCollectionMembership,
  type SetBookTagMembership,
  type SetHighlightTagMembership,
  type ThreadId,
  type WidgetExportReceipt,
  type WidgetImportReceipt,
  CUSTOM_WIDGET_FILE_EXTENSION,
  WIDGET_LIMITS,
  WIDGETS_DELETE_CHANNEL,
  WIDGETS_EVALUATE_CHANNEL,
  WIDGETS_EXPORT_CHANNEL,
  WIDGETS_IMPORT_CHANNEL,
  WIDGETS_SAVE_CHANNEL,
} from "@leaflogue/contracts";
import { evaluateWidget, findLibraryDuplicates, getWorkAdapter, importedDocument, libraryStatistics, parseCustomWidget, widgetDataset, workLabel } from "@leaflogue/domain";
import { assertSafeExportDestination, createLibraryExport, writeLibraryExport } from "./library-export";
import { exportableThemeManifest } from "@leaflogue/appearance";
import { applyNativeAppearance, nativeAppearanceBackground } from "./native-appearance";
import { createAppearanceWatcher } from "./appearance-watcher";
import { AppearanceLiveState } from "./appearance-live-state";
import { migrateDesktopLibrary, prepareDesktopDirectories, resolveDesktopPaths } from "./desktop-paths";
import {
  extractKoboDatabase,
  extractPocketBookDatabase,
  isPocketBookDatabase,
  looksLikeBooxExport,
  looksLikeTolinoNotes,
  MAX_KOBO_FILE_BYTES,
  parseBooxExport,
  parseBooxExports,
  parseKindleClippings,
  parseKOReaderSidecars,
  letterboxdFileName,
  looksLikeLetterboxdCsv,
  MAX_LIBRARY_EXPORT_BYTES,
  parseLetterboxdExport,
  parseLeaflogueJson,
  parseTolinoNotes,
  parseGoodreadsCsv,
  type ReadonlyDatabase,
} from "@leaflogue/importers";
import { collectBooxExports, collectKOReaderSidecars } from "./reader-folders";
import { LocalLibrary, recoverInterruptedFileReplacement, recoverLibraryAfterRollback, replaceFileWithRollback, validateLibraryBackup } from "@leaflogue/storage";
import { CURRENT_SETUP_VERSION, acceptAiConnectionTerms, loadAiRuntime, removeAiConnection, saveAiConnection, writeAiSettings, writeAssistantAccess, canonicalConfigPath, importThemeFile, loadUpdatePreferences, writeUpdatePreferences, loadShortcutOverrides, writeShortcutOverrides, loadSubtitleSettings, loadSubtitleRuntime, writeSubtitleSettings, loadDashboardLayouts, writeDashboardLayout, writeCustomWidget, deleteCustomWidget, importCustomWidgetFiles, writeCustomWidgetExport, loadAppearanceConfig, loadRemoteConfig, resolveAppearanceFiles, setupCompletedVersion, summarizeAiConfig, summarizeRemoteConfig, writeAppearanceConfig, writeRemoteConfig, writeSetupCompletion, writeThemeExport, checkRemoteConnection, initializeRemoteConnection, parseRemoteConnectionInput, remoteAddress, remoteConfigReady } from "@leaflogue/remote";
import { readingStatusHistoryPage, registerTrustedHandler, validateAiChatRequest, validateAiChoice, validateChatHistory, validateAiConnection, validateAiConnectionId, validateAiSettings, validateCommitImport, validateConflictResolution, validateDailyRequest, validateExternalUrl, validateHighlightQuery, validateReflectionQuery, validateNoteOrigin, validateQuoteLocationInput, validateSetBookCompletionDate, validateSetBookReadingStatus, validateSyncConflictResolution, validateSyncRunOptions, validateThreadCreate, validateThreadDelete, validateThreadMembership, validateThreadUpdate } from "./ipc-security";
import { applicationMenuTemplate } from "./application-menu";
import { CoverCache } from "./cover-cache";
import { fetchPublicResource } from "./public-resource-fetch";
import { AiDisclosureLedger } from "./ai-disclosures";
import { createDesktopSyncService } from "./desktop-sync-service";
import { createSyncStatusTracker } from "./sync-status";
import { rendererContentPolicyForRequest, validateDevelopmentRendererUrl } from "./content-policy";
import { TRUSTED_UPDATE_KEYS } from "./update-keys";
import { DesktopUpdater } from "./update-service";
import { switchUpdateChannel } from "./update-channel";
import { readUpdatePolicy, updatePolicyEffects, updatePolicyPath } from "./update-policy";
import type { UpdateChannel } from "./update-manifest";
import { checkNativeUpdateStartup, clearNativeUpdateNotice, installNativeUpdate, markNativeUpdateHealthy, nativeUpdateNoticeText, nativeUpdateUnavailable, readNativeUpdateNotice } from "./update-native";
import { scheduleAutomaticUpdateChecks } from "./update-scheduler";
import { writeMarkdownExport } from "./markdown-export";
import { parseLetterboxdArchive } from "./letterboxd-archive";
import { mountRoots, watchConnectedReaders, type DetectedReader, type DriveLocator } from "./connected-readers";
import { windowsDriveLabels, windowsDriveRoots } from "./windows-drives";
import { createAutoImporter, importFingerprint, ReaderApprovals, type StoredApproval } from "./auto-import";
import { WatchedFolders, watchedReaders } from "./watched-folders";
import { createUpdateTransport } from "./update-transport";

/** Answers a bridge channel for this app's own pages; the reply type comes from BRIDGE_CHANNELS. */
function handle<C extends BridgeChannel>(
  channel: C,
  handler: (...args: never[]) => BridgeChannelResult<C> | Promise<BridgeChannelResult<C>>,
): void {
  registerTrustedHandler(ipcMain, channel, () => app.isPackaged, handler);
}

// The renderer loads local resources only. Optional network integrations use
// privileged Node transports; Chromium must not discover proxies or phone home.
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "leaflogue",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
    },
  },
]);

const legacyUserDataDirectory = app.getPath("userData");
const desktopPaths = resolveDesktopPaths({
  platform: process.platform,
  homeDirectory: app.getPath("home"),
  legacyUserDataDirectory,
});
if (process.platform === "linux") {
  prepareDesktopDirectories(desktopPaths);
  app.setPath("userData", desktopPaths.dataDirectory);
  app.setPath("sessionData", desktopPaths.cacheDirectory);
  app.setPath("crashDumps", desktopPaths.crashDumpsDirectory);
  app.setAppLogsPath(desktopPaths.logsDirectory);
}
const mcpMode = process.argv.includes("--mcp");
if (process.env.LEAFLOGUE_E2E_BACKGROUND === "1" && process.platform === "darwin") app.setActivationPolicy("prohibited");
/** The session folder the app made for one Assistant answer, when a subscription CLI started this server. */
const assistantSession = process.argv.find((arg) => arg.startsWith("--assistant-session="))?.slice("--assistant-session=".length);
if (!mcpMode && !app.requestSingleInstanceLock()) app.quit();
// A second launch hands over to the window already open instead of exiting unseen.
/** Set once every IPC handler is registered: a window opened before then would ask a bridge with nothing behind it. */
let windowsReady = false;
app.on("second-instance", () => {
  // During startup the first window is still to come, and it is the one this launch wanted.
  if (!lastFocusedWindow) { if (windowsReady) createWindow(); return; }
  if (process.env.LEAFLOGUE_E2E_BACKGROUND === "1") return;
  if (lastFocusedWindow.isMinimized()) lastFocusedWindow.restore();
  lastFocusedWindow.show();
  lastFocusedWindow.focus();
});

let lastFocusedWindow: BrowserWindow | undefined;
const windows = new Set<BrowserWindow>();
const resumeWrites = new ResumeWrites();
let windowWorkspace: WindowWorkspace | undefined;
let quitting = false;
/** Closing the last window leaves Leaflogue in the menu bar or tray (Settings → Automatic import). */
let keepRunningPreference = false;
/** Started by the operating system at login, in the background. */
let startedInBackground = false;
let tray: Tray | undefined;
const keepsRunning = () => !mcpMode && (keepRunningPreference || startedInBackground);
const hideFromDock = (hidden: boolean) => {
  if (process.platform !== "darwin" || process.env.LEAFLOGUE_E2E_BACKGROUND === "1") return;
  if (hidden) app.dock?.hide(); else void app.dock?.show();
};

/** Open a window from the menu bar or tray: the last one used, or a new one. */
function showLeaflogue(): void {
  const window = lastFocusedWindow && !lastFocusedWindow.isDestroyed() ? lastFocusedWindow : undefined;
  if (!window) { createWindow(); return; }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** The menu bar or tray icon, there while Leaflogue keeps running in the background. */
function updateTray(): void {
  if (!keepsRunning()) { tray?.destroy(); tray = undefined; return; }
  // Background test runs leave the reader's menu bar alone, as they leave the Dock.
  if (tray || process.env.LEAFLOGUE_E2E_BACKGROUND === "1") return;
  const sizes = process.platform === "darwin" ? TRAY_TEMPLATE : TRAY_COLOR;
  const image = nativeImage.createFromBuffer(Buffer.from(sizes[1], "base64"));
  image.addRepresentation({ scaleFactor: 2, buffer: Buffer.from(sizes[2], "base64") });
  if (process.platform === "darwin") image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip("Leaflogue");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Leaflogue", click: showLeaflogue },
    { type: "separator" },
    { label: "Quit Leaflogue", click: () => app.quit() },
  ]));
  if (process.platform !== "darwin") tray.on("click", showLeaflogue);
}
function originWindow(): BrowserWindow {
  const sender = currentRequestSender();
  const window = sender !== undefined && sender >= 0
    ? [...windows].find((entry) => entry.webContents.id === sender)
    : BrowserWindow.getFocusedWindow() ?? lastFocusedWindow;
  if (!window || window.isDestroyed()) throw new Error("Application window unavailable");
  return window;
}
function broadcast(channel: string, value?: unknown) {
  for (const window of windows) if (!window.isDestroyed()) window.webContents.send(channel, value);
}
function describeWindow(window: BrowserWindow): SavedWindow {
  return { route: new URL(window.webContents.getURL()).hash || "#/library", ...window.getNormalBounds() };
}
function saveWorkspace() {
  if (!windowWorkspace || quitting) return;
  windowWorkspace.state.windows = [...windows].filter((window) => !window.isDestroyed() && window.webContents.getURL()).map(describeWindow);
  windowWorkspace.save();
}
observeLibraryMutations(() => broadcast(LIBRARY_CHANGED_CHANNEL));
let library: LocalLibrary | undefined;
let libraryPath: string | undefined;
const applicationDirectory = dirname(fileURLToPath(import.meta.url));
const pendingImports = new Map<string, PendingImport & { readonly pathHintHash: string }>();
const committingImports = new Set<string>();
let fileOperationInProgress = false;
const appearanceState = new AppearanceLiveState();
let stopAppearanceWatcher: (() => void) | undefined;
let stopAutomaticUpdateChecks: (() => void) | undefined;
let stopReaderWatch: (() => void) | undefined;
const coverCache = new CoverCache(desktopPaths.cacheDirectory, {
  fetcher: fetchPublicResource,
  accentFromImage: dominantCoverAccent,
});
const google = sheetsCredentials(app.getPath("userData"), safeStorage);
let authorizingGoogle = false;
const syncService = createDesktopSyncService({
  getLibrary: () => library,
  readConfig: () => readRemoteConfig(),
  releaseVersion: app.getVersion(),
  onProgress: (progress) => syncTracker.progress(progress),
});
const syncTracker = createSyncStatusTracker({
  run: (options) => syncService.run(options),
  isConfigured: syncConfigured,
  publish: (status) => { broadcast(SYNC_STATUS_CHANGED_CHANNEL, status); },
});
const developmentRendererUrl = app.isPackaged
  ? undefined
  : validateDevelopmentRendererUrl(process.env.ELECTRON_RENDERER_URL);

function dominantCoverAccent(bytes: Uint8Array): string | undefined {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (image.isEmpty()) throw new Error("Cover image could not be decoded");
  const bitmap = image.resize({ width: 32, height: 32, quality: "good" }).toBitmap();
  let red = 0;
  let green = 0;
  let blue = 0;
  let weight = 0;
  for (let index = 0; index + 3 < bitmap.length; index += 4) {
    const b = bitmap[index] ?? 0;
    const g = bitmap[index + 1] ?? 0;
    const r = bitmap[index + 2] ?? 0;
    const alpha = bitmap[index + 3] ?? 0;
    const maximum = Math.max(r, g, b);
    const minimum = Math.min(r, g, b);
    const lightness = (maximum + minimum) / 510;
    const saturation = maximum === 0 ? 0 : (maximum - minimum) / maximum;
    if (alpha < 128 || saturation < 0.16 || lightness < 0.12 || lightness > 0.88) continue;
    const pixelWeight = saturation * (0.8 + Math.abs(lightness - 0.5));
    red += r * pixelWeight;
    green += g * pixelWeight;
    blue += b * pixelWeight;
    weight += pixelWeight;
  }
  // Nothing colourful enough to borrow: the active theme's placeholder-cover
  // colour stays in charge rather than a colour from one particular palette.
  if (weight === 0) return undefined;
  return `rgb(${Math.round(red / weight)} ${Math.round(green / weight)} ${Math.round(blue / weight)})`;
}

function updateHealthEnvironment() {
  return { platform: process.platform, directory: desktopPaths.stateDirectory, version: app.getVersion(), executable: process.execPath };
}

let updateNoticeShown = false;
/** Once, after a Mac update was undone: say so, and what happened to the library. */
async function showNativeUpdateNotice(): Promise<void> {
  const environment = updateHealthEnvironment();
  const notice = await readNativeUpdateNotice(environment);
  if (!notice || !lastFocusedWindow) return;
  const { message, detail } = nativeUpdateNoticeText(notice);
  await dialog.showMessageBox(originWindow(), { type: notice.library === "not-needed" ? "info" : "warning", title: "Leaflogue update undone", message, detail, buttons: ["OK"] });
  await clearNativeUpdateNotice(environment);
}

function createWindow(saved?: SavedWindow): void {
  const appearance = describeAppearance();
  const backgroundColor = applyNativeAppearance(appearance, nativeTheme);
  const window = new BrowserWindow({
    ...(saved?.x !== undefined && saved?.y !== undefined ? { x: saved.x, y: saved.y } : {}),
    width: saved?.width ?? 1180,
    height: saved?.height ?? 780,
    minWidth: 390,
    minHeight: 640,
    backgroundColor,
    autoHideMenuBar: true,
    show: false,
    title: "Leaflogue",
    // On macOS the sidebar's head and the page header are the title bar, so
    // the window takes the theme's colours instead of the system's grey
    // strip. The traffic lights are centred in that 44px row (each button is
    // 14px tall, so 22 - 7); the sidebar leaves room for them.
    ...(process.platform === "darwin" ? { titleBarStyle: "hidden" as const, trafficLightPosition: { x: 18, y: 15 } } : {}),
    webPreferences: {
      preload: join(applicationDirectory, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // Set this on construction: disabling the session after app readiness is
      // too late to prevent Linux Chromium from starting a Hunspell download.
      spellcheck: false,
    },
  });

  lastFocusedWindow = window;
  windows.add(window);
  hideFromDock(false);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.once("ready-to-show", () => {
    if (process.env.LEAFLOGUE_E2E_BACKGROUND !== "1") window.show();
    // Restoring several windows shows the notice once, not once per window.
    if (app.isPackaged && !updateNoticeShown) { updateNoticeShown = true; void showNativeUpdateNotice().catch(() => undefined); }
  });
  let remembered = saved ?? { route: "#/library", width: 1180, height: 780 };
  let recordedClose = false;
  const remember = () => { if (!window.isDestroyed() && !window.webContents.isDestroyed() && window.webContents.getURL()) remembered = describeWindow(window); saveWorkspace(); };
  window.on("focus", () => { lastFocusedWindow = window; });
  window.on("close", () => {
    if (!quitting) { remember(); windowWorkspace?.closed(remembered); recordedClose = true; }
    if (!quitting && windows.size === 1 && process.platform !== "darwin" && !keepsRunning()) { saveWorkspace(); quitting = true; }
  });
  window.once("closed", () => {
    if (!quitting && !recordedClose) windowWorkspace?.closed(remembered);
    windows.delete(window);
    if (lastFocusedWindow === window) lastFocusedWindow = [...windows].at(-1);
    saveWorkspace();
    // In the background with no windows, Leaflogue lives in the menu bar alone.
    if (windows.size === 0 && keepsRunning()) hideFromDock(true);
  });
  window.on("resize", remember);
  window.webContents.on("did-navigate-in-page", remember);
  window.webContents.on("did-finish-load", remember);
  // Full screen hides the traffic lights, so the sidebar stops leaving room for them.
  const created = window;
  const reportFullScreen = () => { if (!created.isDestroyed()) created.webContents.send(WINDOW_FULL_SCREEN_CHANNEL, created.isFullScreen()); };
  created.on("enter-full-screen", reportFullScreen);
  created.on("leave-full-screen", reportFullScreen);
  created.webContents.on("did-finish-load", reportFullScreen);
  // A Mac update keeps the previous app until this point: the window loaded
  // and the library opened. Only then is the previous copy let go.
  window.webContents.once("did-finish-load", () => {
    if (app.isPackaged && library) void markNativeUpdateHealthy(updateHealthEnvironment()).catch(() => undefined);
  });

  const url = new URL(developmentRendererUrl ?? "leaflogue://app/index.html");
  url.hash = saved?.route ?? "#/library";
  void window.loadURL(url.toString());
}

function installContentPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [rendererContentPolicyForRequest(
          app.isPackaged,
          developmentRendererUrl,
          details.url,
        )],
      },
    });
  });
}

function installApplicationProtocol(): void {
  const rendererRoot = normalize(join(applicationDirectory, "../renderer"));
  protocol.handle("leaflogue", (request) => {
    const url = new URL(request.url);
    if (url.hostname === "cover") {
      const key = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const cached = coverCache.read(key);
      if (!cached) return new Response("Not found", { status: 404 });
      return new Response(new Uint8Array(readFileSync(cached.path)), {
        headers: { "Content-Type": cached.contentType, "Cache-Control": "private, max-age=31536000, immutable" },
      });
    }
    if (url.hostname !== "app") return new Response("Not found", { status: 404 });
    const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const candidate = normalize(join(rendererRoot, relativePath));
    if (candidate !== rendererRoot && !candidate.startsWith(`${rendererRoot}${sep}`)) {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(candidate).toString());
  });
}

function capabilities(): SystemCapabilities {
  const platform = process.platform;
  if (platform !== "linux" && platform !== "darwin" && platform !== "win32") {
    throw new Error("Unsupported desktop platform");
  }
  return {
    appVersion: app.getVersion(),
    databaseSchemaVersion: library?.schemaVersion ?? 0,
    features: { ai: false, metadata: false, sync: true },
    persistenceAvailable: library !== undefined,
    setupRequired: requiresSetup(),
    platform,
    storagePaths: {
      configFile: canonicalConfigPath(activeConfigPath()),
      libraryFile: desktopPaths.libraryFile,
      cacheDirectory: desktopPaths.cacheDirectory,
      stateDirectory: desktopPaths.stateDirectory,
    },
  };
}

function requiresSetup(): boolean {
  try {
    return setupCompletedVersion({ defaultConfigPath: remoteConfigPath() }) !== CURRENT_SETUP_VERSION;
  } catch {
    // A malformed config is surfaced by the relevant Settings section. Keep
    // system paths available and let first-run repair or replace it explicitly.
    return true;
  }
}

// Electron creates the Hunspell service as part of Session construction, before
// app readiness. Clear the default language in the synchronous creation event
// so its queued loader cannot reach Chromium's dictionary CDN.
app.on("session-created", (createdSession) => {
  createdSession.setSpellCheckerLanguages([]);
  createdSession.setSpellCheckerEnabled(false);
});

void app.whenReady().then(async () => {
  if (mcpMode) {
    app.dock?.hide();
    try {
      await serveLocalMcp(desktopPaths.libraryFile, mcpAccessFile(desktopPaths.configDirectory), app.getVersion(), () => app.quit(), assistantSession);
    } catch {
      console.error("Leaflogue MCP could not start. Enable MCP in Settings and open the library in the matching desktop app first.");
      app.exit(1);
    }
    return;
  }

  // Before the library opens: a Mac update that never started healthily goes
  // back to the previous version instead of trying again (update-native.ts).
  if (app.isPackaged) {
    const update = await checkNativeUpdateStartup({
      ...updateHealthEnvironment(), pid: process.pid, args: process.argv.slice(1), quit: () => app.quit(),
      // The newer version may have migrated the library before it failed.
      recoverLibrary: (snapshotNotBefore) => {
        recoverInterruptedRestore(desktopPaths.libraryFile);
        return recoverLibraryAfterRollback(desktopPaths.libraryFile, { snapshotNotBefore });
      },
    }).catch(() => "none");
    if (update === "rolling-back") return;
  }

  windowWorkspace = new WindowWorkspace(join(app.getPath("userData"), "window-workspace.json"));
  if (process.env.LEAFLOGUE_E2E_BACKGROUND === "1") app.dock?.hide();
  const reopenWindow = () => createWindow(windowWorkspace?.reopen());
  const menu = applicationMenuTemplate(process.platform, { newWindow: () => createWindow(), reopen: reopenWindow });
  handle(WINDOW_OPEN_CHANNEL, (route: unknown) => { const internal = internalWindowRoute(route); createWindow({ route: internal, ...defaultWindowSize(internal) }); });
  handle(WINDOW_REOPEN_CHANNEL, reopenWindow);
  const backgroundPreferences = new BackgroundPreferences(join(app.getPath("userData"), "background.json"));
  const loginItems: LoginStart = {
    get: () => app.getLoginItemSettings({ args: [BACKGROUND_ARGUMENT] }).openAtLogin,
    set: (enabled) => app.setLoginItemSettings({ openAtLogin: enabled, args: [BACKGROUND_ARGUMENT] }),
  };
  const loginStart = loginStartFor({ platform: process.platform, packaged: app.isPackaged, env: process.env, executable: process.execPath, home: app.getPath("home"), loginItems });
  keepRunningPreference = backgroundPreferences.keepRunning;
  startedInBackground = !mcpMode && loginStart !== undefined
    && launchedInBackground(process.argv, process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin === true);
  updateTray();
  handle(BACKGROUND_SETTINGS_CHANNEL, (change: unknown) => {
    if (change !== undefined) {
      if (!change || typeof change !== "object" || Array.isArray(change)) throw new Error("Invalid background setting");
      const { keepRunning, openAtLogin, ...other } = change as Record<string, unknown>;
      if (Object.keys(other).length > 0 || (keepRunning !== undefined && typeof keepRunning !== "boolean") || (openAtLogin !== undefined && typeof openAtLogin !== "boolean")) {
        throw new Error("Invalid background setting");
      }
      if (typeof openAtLogin === "boolean") {
        if (!loginStart) throw new Error("This copy of Leaflogue can't open when you log in");
        loginStart.set(openAtLogin);
      }
      if (typeof keepRunning === "boolean") {
        backgroundPreferences.keepRunning = keepRunning;
        keepRunningPreference = keepRunning;
        updateTray();
      }
    }
    return { keepRunning: keepRunningPreference, ...(loginStart ? { openAtLogin: loginStart.get() } : {}) };
  });
  handle(WORKSPACE_SETTINGS_CHANNEL, (enabled: unknown) => {
    if (!windowWorkspace) return false;
    if (enabled !== undefined) {
      if (typeof enabled !== "boolean") throw new Error("Invalid workspace setting");
      windowWorkspace.state.restore = enabled; saveWorkspace();
    }
    return windowWorkspace.state.restore;
  });
  Menu.setApplicationMenu(menu ? Menu.buildFromTemplate(menu) : null);
  installApplicationProtocol();
  installContentPolicy();
  // Chromium otherwise downloads language dictionaries behind the product's
  // back. Leaflogue's local-only mode must not create implicit network traffic.
  session.defaultSession.setSpellCheckerLanguages([]);
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  try {
    if (process.platform === "linux") await migrateDesktopLibrary(desktopPaths);
    libraryPath = desktopPaths.libraryFile;
    recoverInterruptedRestore(libraryPath);
    library = new LocalLibrary(libraryPath);
  } catch {
    console.error("Leaflogue could not open its local library.");
  }

  /** How to start this Leaflogue as an MCP server: for an outside agent, and for the Assistant's own subscription answers. */
  const mcpCommand = (): McpCommand => ({
    command: app.isPackaged && process.platform === "linux" && process.env.APPIMAGE ? process.env.APPIMAGE : process.execPath,
    args: [
      ...(app.isPackaged ? [] : [join(applicationDirectory, "index.js")]), "--mcp",
      // The server opens no window. Agents such as Claude Code start it without the
      // reader's DISPLAY or WAYLAND_DISPLAY, and Electron on Linux exits at startup
      // when it finds no display, so it runs on Chromium's headless platform instead.
      ...(process.platform === "linux" ? ["--ozone-platform=headless"] : []),
      `--user-data-dir=${desktopPaths.legacyUserDataDirectory}`,
    ],
    // Keep the client's stdio pipes instead of attaching to its console.
    ...(process.platform === "win32" ? { env: { ELECTRON_NO_ATTACH_CONSOLE: "1" } } : {}),
    ...(process.platform === "linux" ? { env: {
      XDG_CONFIG_HOME: dirname(desktopPaths.configDirectory), XDG_DATA_HOME: dirname(desktopPaths.dataDirectory),
      XDG_CACHE_HOME: dirname(desktopPaths.cacheDirectory), XDG_STATE_HOME: dirname(desktopPaths.stateDirectory),
    } } : {}),
  });
  const describeMcp = () => ({
    ...readMcpAccess(mcpAccessFile(desktopPaths.configDirectory)),
    clientConfiguration: JSON.stringify({ mcpServers: { leaflogue: mcpCommand() } }, null, 2),
  });
  handle(CATALOG_SEARCH_CHANNEL, (query: unknown) => {
    if (typeof query !== "string") throw new Error("Enter a title, author, or ISBN.");
    return searchCatalog(query);
  });
  handle(CATALOG_SEARCH_WORKS_CHANNEL, (medium: unknown, query: unknown) => {
    if (!CATALOG_WORK_MEDIA.includes(medium as CatalogWorkMedium) || typeof query !== "string") throw new Error("Enter a title to look up.");
    return searchWorkCatalog(medium as CatalogWorkMedium, query);
  });
  // TVmaze is asked only when the reader adds a show's episodes, and only for that show.
  handle(CATALOG_FIND_SHOWS_CHANNEL, (query: unknown, year: unknown) => {
    const search = validateShowSearch(query, year);
    return findTvmazeShows(search.query, search.year);
  });
  handle(CATALOG_ADD_EPISODES_CHANNEL, async (input: unknown) => {
    const request = validateAddCatalogEpisodes(input);
    if (!library) throw new Error("Local library unavailable");
    const show = library.getWork(request.showId);
    if (!show || show.medium !== "show" || show.archived) throw new Error("Show changed elsewhere or no longer exists");
    const episodes = await fetchTvmazeEpisodes(request.tvmazeId);
    return library.addEpisodes({ showId: request.showId, episodes });
  });
  // One store per library keeps its parsed-edition cache across position saves.
  let readerStoreInstance: { root: string; store: ReaderStore } | undefined;
  const readerStore = () => {
    if (!libraryPath) throw new Error("Local library unavailable");
    const root = `${libraryPath}.epubs`;
    if (readerStoreInstance?.root !== root) readerStoreInstance = { root, store: new ReaderStore(root, (reference) => calibre().resolve(reference)) };
    return readerStoreInstance.store;
  };
  let articleService: ArticleCapture | undefined;
  const articles = () => articleService ??= new ArticleCapture(`${desktopPaths.libraryFile}.articles`, () => {
    if (!library) throw new Error("Local library unavailable.");
    return library;
  }, readerStore);
  handle(ARTICLE_PREVIEW_CHANNEL, (url: unknown, token: unknown) => {
    if (typeof url !== "string" || typeof token !== "string") throw new Error("Invalid article request.");
    return articles().preview(url, token);
  });
  handle(ARTICLE_SAVE_CHANNEL, (token: unknown) => {
    if (typeof token !== "string") throw new Error("Invalid article request.");
    return articles().save(token);
  });
  handle(ARTICLE_CANCEL_CHANNEL, (token: unknown) => {
    if (typeof token !== "string") throw new Error("Invalid article request.");
    articles().cancel(token);
  });
  /** A located file that turned out to be another edition, awaiting the reader's confirmation. */
  const pendingRelocations = new Map<BookId, string>();
  const readerBook = (id: unknown) => {
    if (!library || typeof id !== "string" || !isUuid(id) || !library.getBookContents(id as BookId)) throw new Error("Book request is invalid");
    return id as BookId;
  };
  const calibre = () => {
    if (!libraryPath) throw new Error("Local library unavailable");
    return new CalibreLibrary(`${libraryPath}.calibre.json`);
  };
  handle(CALIBRE_DESCRIBE_CHANNEL, () => calibre().describe());
  handle(CALIBRE_CHOOSE_CHANNEL, async () => {
    const service = calibre();
    const selected = await dialog.showOpenDialog(originWindow(), { title: "Choose your Calibre library folder", properties: ["openDirectory"] });
    return selected.canceled || !selected.filePaths[0] ? undefined : service.connect(selected.filePaths[0]);
  });
  handle(CALIBRE_SEARCH_CHANNEL, (id: unknown, query: unknown) => {
    const bookId = readerBook(id);
    if (typeof query !== "string") throw new Error("Invalid Calibre search.");
    return calibre().search(query, library!.getBookContents(bookId)!.book);
  });
  handle(CALIBRE_LINK_CHANNEL, async (id: unknown, uuid: unknown, format: unknown = "EPUB") => {
    const bookId = readerBook(id); const store = readerStore(); const service = calibre();
    if (typeof uuid !== "string") throw new Error("Choose a Calibre book.");
    if (format !== "EPUB" && format !== "KEPUB" && format !== "PDF") throw new Error("Choose EPUB, KEPUB or PDF from Calibre.");
    const linked = await service.reference(uuid, format);
    return store.attach(bookId, linked.path, linked.reference);
  });
  handle(READER_UNLINK_CHANNEL, (id: unknown) => readerStore().unlink(readerBook(id)));
  handle(READER_OPEN_CHANNEL, (id: unknown) => readerStore().open(readerBook(id)));
  handle(READER_ATTACH_CHANNEL, async (id: unknown) => {
    const bookId = readerBook(id);
    const store = readerStore();
    const chosen = await dialog.showOpenDialog(originWindow(), { title: "Attach a local EPUB, KEPUB or PDF", properties: ["openFile"], filters: [{ name: "Books and captured articles", extensions: ["epub", "kepub", "pdf", "json"] }] });
    if (chosen.canceled || !chosen.filePaths[0]) return undefined;
    const path = chosen.filePaths[0];
    if (statSync(path).size > 50 * 1024 * 1024) throw new Error("EPUB exceeds the 50 MB limit.");
    return store.attach(bookId, path);
  });
  handle(READER_RELOCATE_CHANNEL, async (id: unknown, accept: unknown) => {
    const bookId = readerBook(id);
    const store = readerStore();
    if (accept === true) {
      // Only a path the reader chose in the native dialog can be linked.
      const path = pendingRelocations.get(bookId);
      pendingRelocations.delete(bookId);
      if (!path) throw new Error("Choose the book file again.");
      return store.relocate(bookId, path, true);
    }
    pendingRelocations.delete(bookId);
    const chosen = await dialog.showOpenDialog(originWindow(), { title: "Locate this book's file", properties: ["openFile"], filters: [{ name: "Books and captured articles", extensions: ["epub", "kepub", "pdf", "json"] }] });
    if (chosen.canceled || !chosen.filePaths[0]) return { status: "cancelled" };
    const path = chosen.filePaths[0];
    if (statSync(path).size > 50 * 1024 * 1024) throw new Error("EPUB exceeds the 50 MB limit.");
    const result = await store.relocate(bookId, path, false);
    if (result.status === "different-edition") pendingRelocations.set(bookId, path);
    return result;
  });
  handle(PDF_BYTES_CHANNEL, (id: unknown, hash: unknown) => readerStore().readPdf(readerBook(id), hash));
  handle(READER_PLACES_CHANNEL, async (ids: unknown) => {
    if (!Array.isArray(ids) || ids.length > MAX_READER_PLACES_BOOKS || !ids.every((id) => typeof id === "string" && isUuid(id))) throw new Error("Book request is invalid");
    const places: Record<string, string> = {};
    for (const id of new Set(ids as string[])) {
      if (!library || !libraryPath || !readerFileAttached(libraryPath, id)) continue;
      // Only passages whose reader stored a machine anchor need the book searched.
      const passages = (library.getBookContents(id as BookId)?.highlights ?? []).filter((highlight) => !highlight.location && !readablePlace(highlight.sourceLocation));
      if (passages.length === 0) continue;
      // A book file that moved or can't be read just leaves its passages without a place.
      Object.assign(places, await readerStore().places(id, passages).catch(() => ({})));
    }
    return places;
  });
  handle(READER_ANCHOR_CHANNEL, (id: unknown, hash: unknown, highlightId: unknown, location: unknown) => readerStore().saveAnchor(readerBook(id), hash, highlightId, location));
  handle(READER_BOOKMARKS_CHANNEL, (id: unknown, hash: unknown, bookmarks: unknown) => readerStore().saveBookmarks(readerBook(id), hash, bookmarks));
  handle(READER_POSITION_CHANNEL, (id: unknown, hash: unknown, chapter: unknown, paragraph: unknown, offset: unknown, observedAt: unknown) => { const bookId = readerBook(id); return resumeWrites.run(bookId, observedAt ?? Date.now(), () => readerStore().savePosition(bookId, hash, chapter, paragraph, offset)); });
  handle(MCP_DESCRIBE_CHANNEL, describeMcp);
  handle(MCP_CONFIGURE_CHANNEL, (enabled: unknown, suggestions: unknown) => {
    if (typeof enabled !== "boolean" || (suggestions !== undefined && typeof suggestions !== "boolean")) throw new Error("MCP access must be enabled or disabled");
    const file = mcpAccessFile(desktopPaths.configDirectory);
    // Left out, the suggestions switch keeps what the reader chose before.
    saveMcpAccess(file, enabled, suggestions ?? readMcpAccess(file).suggestions);
    return describeMcp();
  });
  handle(AGENT_SUGGESTIONS_LIST_CHANNEL, () => listOutsideSuggestions(outsideSuggestionsFolder(mcpAccessFile(desktopPaths.configDirectory))).map(({ id, proposal }) => ({ id, proposal })));
  handle(AGENT_SUGGESTIONS_RESOLVE_CHANNEL, (id: unknown) => {
    if (typeof id !== "string" || !isUuid(id)) throw new Error("That suggestion is unknown");
    removeOutsideSuggestion(outsideSuggestionsFolder(mcpAccessFile(desktopPaths.configDirectory)), id);
  });
  handle(SHORTCUTS_DESCRIBE_CHANNEL, () => loadShortcutOverrides({ defaultConfigPath: remoteConfigPath() }));
  handle(SHORTCUTS_SAVE_CHANNEL, (overrides: unknown) => writeShortcutOverrides(activeConfigPath(), overrides));
  // The renderer answers ⌘W first (a dialog, then the side panel) and asks for this only when nothing else is open.
  handle(WINDOW_CLOSE_CHANNEL, () => { originWindow().close(); });
  handle(DICTIONARY_LOOKUP_CHANNEL, (word: unknown) => lookupWord(word));
  handle(SYSTEM_CAPABILITIES_CHANNEL, () => {
    return capabilities();
  });
  handle(SYSTEM_COMPLETE_SETUP_CHANNEL, () => {
    writeSetupCompletion(activeConfigPath());
    return capabilities();
  });
  handle(SYSTEM_OPEN_EXTERNAL_CHANNEL, (url: unknown) => {
    return openExternalLink(url);
  });
  handle(COVER_RESOLVE_CHANNEL, async (sourceUrl: unknown, requestId: unknown) => {
    if (typeof sourceUrl !== "string" || typeof requestId !== "string") throw new Error("Cover request is invalid");
    try {
      const cover = await coverCache.resolve(sourceUrl, requestId);
      return { url: `leaflogue://cover/${cover.key}`, ...(cover.accent ? { accent: cover.accent } : {}) };
    } catch {
      // A cover is optional metadata. Invalid, private, unreachable, or
      // unsupported image URLs use the themed placeholder without producing an
      // unhandled IPC rejection in the desktop logs.
      return undefined;
    }
  });
  handle(COVER_CANCEL_CHANNEL, (requestId: unknown) => {
    if (typeof requestId !== "string") throw new Error("Cover request is invalid");
    coverCache.cancel(requestId);
  });
  handle(LIBRARY_LIST_CHANNEL, (options: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    if (options !== undefined && (typeof options !== "object" || options === null || Array.isArray(options) ||
      !("includeArchived" in options) || typeof (options as { includeArchived: unknown }).includeArchived !== "boolean")) {
      throw new Error("Library filter is invalid");
    }
    return library.listBooks(options as { includeArchived?: boolean } | undefined);
  });
  // Works of every medium. Each request is checked by the shared domain rules before the library sees it.
  const works = () => {
    if (!library) throw new Error("Local library unavailable");
    return library;
  };
  /**
   * The whole library read once for statistics, duplicates and widgets, and
   * kept until the library changes: the library page asks for several at
   * once, and reading everything for each held up the shelf. An export still
   * reads afresh, for its own timestamp.
   */
  let snapshot: { readonly library: LocalLibrary; readonly version: string; readonly document: ReturnType<typeof createLibraryExport>; readonly views: Map<string, unknown> } | undefined;
  const currentSnapshot = () => {
    const current = works();
    const version = current.changeVersion();
    if (snapshot?.library !== current || snapshot.version !== version) snapshot = { library: current, version, document: createLibraryExport(current), views: new Map() };
    return snapshot;
  };
  const librarySnapshot = () => currentSnapshot().document;
  /** A view of the snapshot (statistics, duplicates) worked out once per library version. */
  const snapshotView = <T,>(name: string, view: (document: ReturnType<typeof createLibraryExport>) => T): T => {
    const { document, views } = currentSnapshot();
    if (!views.has(name)) views.set(name, view(document));
    return views.get(name) as T;
  };
  const workId = (id: unknown): WorkId => {
    if (typeof id !== "string" || !isUuid(id)) throw new Error("Work request is invalid");
    return id as WorkId;
  };
  handle(WORKS_LIST_CHANNEL, (query: unknown) => works().listWorks(validateWorkQuery(query)));
  handle(WORKS_GET_CHANNEL, (id: unknown) => works().getWork(workId(id)));
  handle(WORKS_CONTENTS_CHANNEL, (id: unknown) => works().getWorkContents(workId(id)));
  handle(WORKS_CREATE_CHANNEL, (input: unknown) => works().createWork(validateNewWork(input)));
  handle(WORKS_UPDATE_METADATA_CHANNEL, (input: unknown) => works().updateWorkMetadata(validateUpdateWorkMetadata(input)));
  handle(WORKS_SET_STATUS_CHANNEL, (input: unknown) => works().setWorkReadingStatus(validateSetBookReadingStatus(input)));
  handle(WORKS_LIST_ALL_CHANNEL, (query: unknown) => works().listAllWorks(validateListAllWorks(query)));
  handle(WORKS_GET_MANY_CHANNEL, (ids: unknown) => works().getWorks(validateWorkIds(ids)));
  handle(WORKS_LIST_CONTAINS_LINKS_CHANNEL, () => works().listContainsLinks());
  handle(WORKS_SET_CONTAINED_STATUS_CHANNEL, (input: unknown) => works().setContainedStatus(validateSetContainedStatus(input)));
  handle(WORKS_PIN_QUOTE_CHANNEL, (input: unknown) => works().pinQuote(validatePinQuote(input)));
  handle(WORKS_PREVIEW_MEDIUM_CHANNEL, (id: unknown, medium: unknown) => {
    const request = validateWorkMediumPreview(id, medium);
    return works().previewWorkMediumChange(request.id, request.medium);
  });
  handle(WORKS_CHANGE_MEDIUM_CHANNEL, async (input: unknown) => {
    const change = works().changeWorkMedium(validateChangeWorkMedium(input));
    // A book that stops being a book loses its reader file link; the file itself stays where it is.
    if (change.requiresReaderDetach) await readerStore().unlink(change.work.id);
    return change;
  });
  handle(WORKS_LIST_LINKS_CHANNEL, (id: unknown, query: unknown) => {
    if (query !== undefined && (typeof query !== "object" || query === null || Array.isArray(query))) throw new Error("Work link query is invalid");
    return works().listWorkLinks(workId(id), query as WorkLinkQuery | undefined);
  });
  handle(WORKS_LIST_CONTAINED_CHANNEL, (id: unknown) => works().listContainedWorks(workId(id)));
  handle(WORKS_CREATE_LINK_CHANNEL, (input: unknown) => works().createWorkLink(validateNewWorkLink(input)));
  handle(WORKS_CREATE_CONTAINED_CHANNEL, (input: unknown) => works().createContainedWork(validateNewContainedWork(input)));
  handle(WORKS_UPDATE_LINK_CHANNEL, (input: unknown) => works().updateWorkLink(validateUpdateWorkLink(input)));
  handle(WORKS_DELETE_LINK_CHANNEL, (input: unknown) => works().deleteWorkLink(validateDeleteWorkLink(input)));
  handle(WORKS_DAILY_MEDIA_CHANNEL, () => works().getDailyMedia());
  handle(WORKS_SET_DAILY_MEDIA_CHANNEL, (media: unknown, expectedRevision: unknown) => {
    const request = validateDailyMedia(media, expectedRevision);
    return works().setDailyMedia(request.media, request.expectedRevision);
  });
  // Lyrics, transcripts and reference links: parsed here from the reader's own files or paste, kept locally.
  const sourceFormats = (id: WorkId) => {
    const work = works().getWork(id);
    if (!work) throw new Error("Work no longer exists");
    return getWorkAdapter(work.medium).source.formats;
  };
  handle(SOURCES_GET_CHANNEL, (id: unknown) => works().getWorkSource(validateSourceWorkId(id)));
  handle(SOURCES_IMPORT_FILE_CHANNEL, async (id: unknown, expectedRevision: unknown) => {
    const workId = validateSourceWorkId(id);
    const revision = validateSourceRevision(expectedRevision);
    const formats = sourceFormats(workId);
    const options = { title: formats.includes("lrc") ? "Choose lyrics" : "Choose a transcript or subtitles", properties: ["openFile" as const],
      filters: [{ name: formats.includes("lrc") ? "Lyrics" : "Transcripts and subtitles", extensions: [...formats] }] };
    const chosen = lastFocusedWindow ? await dialog.showOpenDialog(originWindow(), options) : await dialog.showOpenDialog(options);
    const path = chosen.filePaths[0];
    if (chosen.canceled || !path) return undefined;
    if (statSync(path).size > SOURCE_LIMITS.inputBytes) throw new Error("That file is too large to keep");
    const text = readFileSync(path, "utf8");
    return works().saveWorkSource(sourceFromText({ workId, text, expectedRevision: revision, fileName: basename(path) }, formats));
  });
  handle(SOURCES_SAVE_TEXT_CHANNEL, (input: unknown) => {
    const request = validateSaveWorkSourceText(input);
    return works().saveWorkSource(sourceFromText(request, sourceFormats(request.workId)));
  });
  // Online sources are asked only when the reader asks, and only about that one work.
  /** The album or show holding `id`, with the link that places it there. */
  const holder = (id: WorkId) => {
    const link = works().listWorkLinks(id, { limit: 200 }).items.find((item) => item.kind === "contains" && item.toWorkId === id);
    const parent = link ? works().getWork(link.fromWorkId) : undefined;
    return link && parent ? { link, parent } : undefined;
  };
  /** Kept in the library, or only shown: built the same way, never written. */
  const fetchedSource = (source: SaveWorkSource, keep: boolean): WorkSource => {
    if (keep) return works().saveWorkSource(source);
    const now = Date.now();
    return {
      workId: source.workId, kind: textSourceKind(works().getWork(source.workId)!.medium)!, format: source.format, ...(source.name ? { name: source.name } : {}),
      timed: isTimedSource(source.cues), cues: source.cues, createdAt: now, updatedAt: now, revision: UNKEPT_SOURCE_REVISION,
    };
  };
  const liveWork = (id: WorkId, media: readonly WorkMedium[]) => {
    const work = works().getWork(id);
    if (!work || work.archived || !media.includes(work.medium)) throw new Error("That work changed elsewhere or can't be looked up");
    return work;
  };
  handle(CATALOG_FIND_ALBUMS_CHANNEL, (title: unknown, artist: unknown) => {
    const search = validateAlbumSearch(title, artist);
    return findMusicBrainzReleases(search.title, search.artist);
  });
  handle(CATALOG_ADD_TRACKS_CHANNEL, async (input: unknown) => {
    const request = validateAddCatalogTracks(input);
    liveWork(request.albumId, ["album"]);
    const tracks = await fetchMusicBrainzTracks(request.releaseId);
    return works().addTracks({ albumId: request.albumId, tracks });
  });
  handle(CATALOG_FIND_LYRICS_CHANNEL, async (input: unknown) => {
    const request = validateFindCatalogLyrics(input);
    const song = liveWork(request.workId, ["recording"]);
    const album = holder(song.id)?.parent;
    const duration = "durationSeconds" in song.details ? song.details.durationSeconds : undefined;
    const found = await fetchLrclibLyrics({
      title: song.title, ...(song.authors[0] ? { artist: song.authors[0] } : {}),
      ...(album?.medium === "album" ? { album: album.title } : {}), ...(duration ? { durationSeconds: duration } : {}),
    });
    if (!found) return undefined;
    return fetchedSource(sourceFromText({ workId: song.id, text: found.text, expectedRevision: request.expectedRevision, fileName: `${found.name}.${found.timed ? "lrc" : "txt"}` }, sourceFormats(song.id)), request.keep);
  });
  const subtitleRuntime = () => loadSubtitleRuntime({ defaultConfigPath: remoteConfigPath() });
  handle(CATALOG_FIND_SUBTITLES_CHANNEL, (id: unknown) => {
    const work = liveWork(validateSourceWorkId(id), ["film", "episode"]);
    const { apiKey, language } = subtitleRuntime();
    if (work.medium === "film") return searchOpenSubtitles(apiKey, { title: work.title, ...(work.releaseYear ? { year: work.releaseYear } : {}), language });
    // An episode is found by its show's title and its place in the show.
    const place = holder(work.id);
    if (!place || place.parent.medium !== "show" || place.link.season === undefined || place.link.number === undefined) {
      throw new Error("Subtitles are found by the show's title, season and episode number. Give this episode a number on its show's page first.");
    }
    return searchOpenSubtitles(apiKey, { title: place.parent.title, season: place.link.season, episode: place.link.number, language });
  });
  handle(CATALOG_SAVE_SUBTITLES_CHANNEL, async (input: unknown) => {
    const request = validateSaveCatalogSubtitles(input);
    liveWork(request.workId, ["film", "episode"]);
    const { text, fileName } = await downloadOpenSubtitles(subtitleRuntime().apiKey, request.fileId);
    return fetchedSource(sourceFromText({ workId: request.workId, text, expectedRevision: request.expectedRevision, fileName }, sourceFormats(request.workId)), request.keep);
  });
  handle(SUBTITLES_DESCRIBE_CHANNEL, () => loadSubtitleSettings({ defaultConfigPath: remoteConfigPath() }));
  handle(SUBTITLES_SAVE_SETTINGS_CHANNEL, (input: unknown) => writeSubtitleSettings(activeConfigPath(), input as SubtitleSettingsInput));
  handle(SOURCES_REMOVE_CHANNEL, (input: unknown) => works().removeWorkSource(validateRemoveWorkSource(input)));
  handle(SOURCES_LIST_REFERENCES_CHANNEL, (id: unknown) => works().listWorkReferences(validateSourceWorkId(id)));
  handle(SOURCES_ADD_REFERENCE_CHANNEL, (input: unknown) => works().addWorkReference(validateNewWorkReference(input)));
  handle(SOURCES_REMOVE_REFERENCE_CHANNEL, (input: unknown) => works().removeWorkReference(validateRemoveWorkReference(input)));
  handle(LIBRARY_CREATE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.createBook(validateNewBook(input));
  });
  handle(LIBRARY_UPDATE_METADATA_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.updateBookMetadata(validateUpdateBookMetadata(input));
  });
  handle(LIBRARY_METADATA_SOURCE_CHANNEL, (id: unknown) => {
    if (!library || typeof id !== "string" || !isUuid(id)) throw new Error("Book request is invalid");
    return library.getMetadataSource(id as BookId);
  });
  handle(LIBRARY_GET_CONTENTS_CHANNEL, (id: unknown) => {
    if (!library || typeof id !== "string" || !isUuid(id)) {
      throw new Error("Book request is invalid");
    }
    return library.getBookContents(id as BookId);
  });
  handle(LIBRARY_LIST_HIGHLIGHTS_CHANNEL, (query: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.listHighlights(validateHighlightQuery(query));
  });
  handle(LIBRARY_LIST_REFLECTIONS_CHANNEL, (query: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.listReflections(validateReflectionQuery(query));
  });
  handle(LIBRARY_CREATE_HIGHLIGHT_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.createHighlight(validateNewHighlight(input));
  });
  handle(LIBRARY_UPDATE_HIGHLIGHT_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.updateHighlight(validateUpdateHighlight(input));
  });
  handle(LIBRARY_CREATE_NOTE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.createNote(validateNewNote(input));
  });
  handle(LIBRARY_UPDATE_NOTE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.updateNote(validateUpdateNote(input));
  });
  handle(LIBRARY_DELETE_HIGHLIGHT_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.deleteHighlight(validateDeleteAnnotation(input) as DeleteHighlight);
  });
  handle(LIBRARY_DELETE_NOTE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.deleteNote(validateDeleteAnnotation(input) as DeleteNote);
  });
  handle(LIBRARY_HIGHLIGHT_SOURCE_CHANNEL, (bookId: unknown, highlightId: unknown) => {
    if (!library || typeof bookId !== "string" || !isUuid(bookId) || typeof highlightId !== "string" || !isUuid(highlightId)) {
      throw new Error("Highlight request is invalid");
    }
    return library.getHighlightSource(bookId as BookId, highlightId as HighlightId);
  });
  handle(LIBRARY_RESET_HIGHLIGHT_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.resetHighlightToSource(validateResetHighlight(input));
  });
  handle(LIBRARY_DELETE_BOOK_CHANNEL, (value: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    const input = annotationRecord(value);
    return library.deleteBook({ id: uuidField(input, "id") as BookId, expectedRevision: revisionField(input) });
  });
  handle(LIBRARY_SET_BOOK_ARCHIVED_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setBookArchived(validateSetBookArchived(input));
  });
  handle(LIBRARY_LIST_READING_STATUS_CHANNEL, (id: unknown) => {
    if (!library || typeof id !== "string" || !isUuid(id)) throw new Error("Book request is invalid");
    return readingStatusHistoryPage(library.listReadingStatusHistory(id as BookId, { limit: 101 }));
  });
  handle(LIBRARY_SET_READING_STATUS_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setBookReadingStatus(validateSetBookReadingStatus(input));
  });
  handle(LIBRARY_SET_COMPLETION_DATE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setBookCompletionDate(validateSetBookCompletionDate(input));
  });
  handle(LIBRARY_MERGE_BOOKS_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.mergeBooks(validateMergeBooks(input));
  });
  handle(ORGANIZATION_LIST_COLLECTIONS_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    return library.listCollections();
  });
  handle(ORGANIZATION_LIST_TAGS_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    return library.listTags();
  });
  handle(ORGANIZATION_GET_BOOK_CHANNEL, (id: unknown) => {
    if (!library || typeof id !== "string" || !isUuid(id)) throw new Error("Book request is invalid");
    return library.getBookOrganization(id as BookId);
  });
  // The shelf's filters read every work's organisation: one call, not one per work.
  handle(ORGANIZATION_LIST_BOOKS_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    const current = library;
    return current.readSnapshot(() => current.listAllWorks({ includeArchived: true }).flatMap((work) => current.getBookOrganization(work.id as BookId) ?? []));
  });
  handle(ORGANIZATION_CREATE_COLLECTION_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.createCollection(validateCollection(input));
  });
  handle(ORGANIZATION_UPDATE_COLLECTION_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.updateCollection(validateCollectionUpdate(input));
  });
  handle(ORGANIZATION_DELETE_COLLECTION_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.deleteCollection(validateOrganizationDelete(input, "collection") as DeleteCollection);
  });
  handle(ORGANIZATION_CREATE_TAG_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.createTag(validateTag(input));
  });
  handle(ORGANIZATION_UPDATE_TAG_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.updateTag(validateTagUpdate(input));
  });
  handle(ORGANIZATION_DELETE_TAG_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.deleteTag(validateOrganizationDelete(input, "tag") as DeleteTag);
  });
  handle(ORGANIZATION_SET_BOOK_COLLECTION_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setBookCollectionMembership(validateMembership(input, "collection") as SetBookCollectionMembership);
  });
  handle(ORGANIZATION_SET_BOOK_TAG_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setBookTagMembership(validateMembership(input, "tag") as SetBookTagMembership);
  });
  handle(ORGANIZATION_SET_HIGHLIGHT_TAG_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setHighlightTagMembership(validateHighlightMembership(input));
  });
  handle(THREAD_LIST_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    return library.listThreads();
  });
  handle(THREAD_GET_CHANNEL, (id: unknown) => {
    if (!library || typeof id !== "string" || !isUuid(id)) throw new Error("Thread request is invalid");
    return library.getThread(id as ThreadId);
  });
  handle(THREAD_OVERVIEW_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    return library.getThreadOverview();
  });
  handle(THREAD_GET_HIGHLIGHT_MEMBERSHIP_CHANNEL, (value: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    const input = annotationRecord(value);
    return library.getHighlightThreadIds(uuidField(input, "bookId") as BookId, uuidField(input, "highlightId") as HighlightId);
  });
  handle(THREAD_CREATE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.createThread(validateThreadCreate(input));
  });
  handle(THREAD_UPDATE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.updateThread(validateThreadUpdate(input));
  });
  handle(THREAD_DELETE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.deleteThread(validateThreadDelete(input));
  });
  handle(THREAD_SET_HIGHLIGHT_MEMBERSHIP_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.setHighlightThreadMembership(validateThreadMembership(input));
  });
  handle(DAILY_GET_CHANNEL, (timezone: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.getDailyHighlight(validateDailyRequest({ timezone }).timezone);
  });
  handle(DAILY_ENSURE_CHANNEL, (input: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    return library.ensureDailyHighlight(validateDailyRequest(input));
  });
  handle(IMPORT_CHOOSE_CHANNEL, async () => {
    return chooseImportFile();
  });
  handle(IMPORT_CHOOSE_FOLDER_CHANNEL, async () => {
    return chooseImportFolder();
  });
  // Plugged-in Kobo and Kindle readers: only the mount folders are listed,
  // and the renderer sees an ID and the drive's name, never its path.
  const readerImports = new Map<string, DetectedReader>();
  /** The last import from each reader in this session, which approving it repeats. */
  const lastReaderImports = new Map<string, Omit<StoredApproval, "approvedAt">>();
  const approvals = new ReaderApprovals(join(app.getPath("userData"), "reader-approvals.json"));
  /** Folders of Boox exports to watch, such as one a cloud service syncs the exports into. */
  const watchedFolders = new WatchedFolders(join(app.getPath("userData"), "watched-folders.json"));
  const prepareReader = async (reader: DetectedReader) => {
    const pending = reader.kind === "koreader" || reader.kind === "boox" ? await prepareFolderImport(reader.path) : await prepareImport(reader.path);
    readerImports.set(pending.token, reader);
    return pending;
  };
  const commitImport = (input: CommitImport): ImportReceipt => {
    const pending = pendingImports.get(input.token);
    if (!pending || !library) throw new Error("Import review has expired");
    const existingSource = pending.sourceProfiles.find(({ id }) => id === input.sourceId);
    if (!existingSource && input.sourceId !== pending.newSourceId) throw new Error("Import source was not reviewed");
    if (!existingSource && !input.newSourceName) throw new Error("Import source name is required");
    const document = importedDocument(pending.preview.document, input.includeOptIn ?? false);
    const included = new Set(document.books.map(({ providerRecordId }) => providerRecordId));
    const selections = new Map(input.bookSelections?.map((selection) => [selection.providerRecordId, selection.bookId]));
    for (const match of pending.bookMatches ?? []) {
      if (!included.has(match.providerRecordId) || match.links.some((link) => link.sourceId === input.sourceId)) continue;
      if (!selections.has(match.providerRecordId)) throw new Error("Review the existing book matches before importing.");
      const selected = selections.get(match.providerRecordId);
      if (selected !== null && !match.candidates.some((candidate) => candidate.bookId === selected)) throw new Error("That book was not part of the import review.");
    }
    if (input.bookSelections?.some((selection) => !pending.bookMatches?.some((match) => match.providerRecordId === selection.providerRecordId))) throw new Error("That book was not part of the import review.");
    if (committingImports.has(input.token)) throw new Error("Import is already being committed");
    committingImports.add(input.token);
    try {
      const receipt = library.importDocument({
        document,
        ...(input.bookSelections ? { bookSelections: input.bookSelections.filter(({ providerRecordId }) => included.has(providerRecordId)) } : {}),
        fileName: pending.fileName,
        provider: pending.provider,
        source: {
          id: input.sourceId,
          ...(!existingSource && input.newSourceName ? { name: input.newSourceName } : {}),
          pathHintHash: pending.pathHintHash,
        },
        warnings: pending.preview.warnings,
      });
      pendingImports.delete(input.token);
      const reader = readerImports.get(input.token);
      readerImports.delete(input.token);
      if (reader && isReaderProvider(pending.provider)) {
        lastReaderImports.set(reader.id, {
          readerId: reader.id, kind: reader.kind, label: reader.label, provider: pending.provider, sourceId: input.sourceId,
          fingerprint: importFingerprint(pending.provider, pending.preview.document), lastImportedAt: Date.now(),
        });
      }
      return receipt;
    } finally {
      committingImports.delete(input.token);
    }
  };
  const autoImporter = createAutoImporter({
    approvals,
    prepare: prepareReader,
    commit: (input) => {
      const receipt = commitImport(input);
      broadcast(LIBRARY_CHANGED_CHANNEL);
      return receipt;
    },
    discard: (token) => { pendingImports.delete(token); readerImports.delete(token); },
    notify: (event) => {
      recentAutomaticImports = [...recentAutomaticImports, event].slice(-20);
      broadcast(IMPORT_AUTOMATIC_CHANNEL, event);
      if (windows.size === 0) notifyInBackground(event);
    },
  });
  const drives = readerDrives();
  const readerWatch = watchConnectedReaders({
    roots: readerMountRoots(),
    ...(drives ? { drives } : {}),
    extra: () => watchedReaders(watchedFolders.list()),
    onChange: (readers) => {
      broadcast(IMPORT_READERS_CHANGED_CHANNEL, readers.map(publicReader));
      autoImporter.readersChanged(readers);
    },
  });
  // A reader already plugged in when Leaflogue opens is imported from too.
  autoImporter.readersChanged(readerWatch.current());
  stopReaderWatch = () => { readerWatch.stop(); autoImporter.stop(); };
  handle(IMPORT_READERS_LIST_CHANNEL, () => readerWatch.current().map(publicReader));
  handle(IMPORT_AUTOMATIC_RECENT_CHANNEL, () => recentAutomaticImports);
  handle(IMPORT_FOLDER_WATCH_CHANNEL, async () => {
    if (!lastFocusedWindow) throw new Error("Application window unavailable");
    const selected = await dialog.showOpenDialog(originWindow(), {
      title: "Choose a folder of Boox exports to watch",
      buttonLabel: "Watch folder",
      properties: ["openDirectory"],
    });
    const selectedPath = selected.filePaths[0];
    if (selected.canceled || !selectedPath) return undefined;
    let exports: string[];
    try { exports = collectBooxExports(selectedPath, looksLikeBooxExport); } catch { exports = []; }
    if (!exports.length) throw new Error("Leaflogue found no Boox exports in that folder");
    const folder = watchedFolders.add(selectedPath);
    readerWatch.refresh();
    return { id: folder.id, kind: "boox" as const, label: folder.label };
  });
  handle(IMPORT_FOLDERS_LIST_CHANNEL, () => watchedFolders.list().map(({ id, label }) => ({ id, kind: "boox" as const, label })));
  handle(IMPORT_FOLDER_FORGET_CHANNEL, (id: unknown) => {
    const folder = readerId(id);
    watchedFolders.remove(folder);
    approvals.remove(folder);
    lastReaderImports.delete(folder);
    readerWatch.refresh();
  });
  handle(IMPORT_READER_CHOOSE_CHANNEL, async (id: unknown) => {
    const reader = readerWatch.current().find((candidate) => candidate.id === readerId(id));
    if (!reader) throw new Error("That reader is no longer connected");
    return prepareReader(reader);
  });
  handle(IMPORT_COMMIT_CHANNEL, (value: unknown) => commitImport(validateCommitImport(value)));
  const describeApproval = (approval: StoredApproval): ReaderApproval => {
    const source = library?.listImportSources(approval.provider).find(({ id }) => id === approval.sourceId);
    return {
      readerId: approval.readerId, kind: approval.kind, label: approval.label, approvedAt: approval.approvedAt,
      ...(source ? { sourceName: source.name } : {}),
      ...(approval.lastImportedAt !== undefined ? { lastImportedAt: approval.lastImportedAt } : {}),
    };
  };
  handle(IMPORT_APPROVALS_LIST_CHANNEL, () => approvals.list().map(describeApproval));
  handle(IMPORT_READER_APPROVE_CHANNEL, (id: unknown) => {
    const last = lastReaderImports.get(readerId(id));
    if (!last) throw new Error("Import from this reader first, then approve it");
    const approval = { ...last, approvedAt: Date.now() };
    approvals.approve(approval);
    return describeApproval(approval);
  });
  handle(IMPORT_APPROVAL_REMOVE_CHANNEL, (id: unknown) => { approvals.remove(readerId(id)); });
  handle(IMPORT_CONFLICTS_LIST_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    return library.listImportConflicts();
  });
  handle(IMPORT_CONFLICT_RESOLVE_CHANNEL, (value: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    if (!library.resolveImportConflict(validateConflictResolution(value))) {
      throw new Error("Import conflict changed; review the refreshed values");
    }
  });
  handle(SYNC_CONFLICTS_LIST_CHANNEL, () => {
    if (!library) throw new Error("Local library unavailable");
    return library.listSyncConflicts();
  });
  handle(SYNC_CONFLICT_RESOLVE_CHANNEL, (value: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    if (!library.resolveSyncConflict(validateSyncConflictResolution(value))) {
      throw new Error("This item changed; review the refreshed version");
    }
  });
  handle(SYNC_RUN_CHANNEL, (input: unknown) => {
    if (fileOperationInProgress) throw new Error("Wait for the library file operation to finish before synchronizing");
    return syncTracker.run(validateSyncRunOptions(input));
  });
  handle(SYNC_STATUS_CHANNEL, () => syncTracker.current());
  handle(BACKUP_CREATE_CHANNEL, async () => {
    return runExclusiveFileOperation(createBackup);
  });
  handle(BACKUP_RESTORE_CHANNEL, async () => {
    return runExclusiveFileOperation(restoreBackup);
  });
  handle(LIBRARY_EXPORT_CHANNEL, async () => {
    return runExclusiveFileOperation(exportLibrary);
  });
  // Statistics count by the calendar, so a new day counts afresh even when nothing changed.
  const statistics = () => snapshotView(`statistics:${new Date().toDateString()}`, (document) => libraryStatistics(document));
  handle(LIBRARY_STATISTICS_CHANNEL, statistics);
  handle(LIBRARY_DUPLICATES_CHANNEL, () => snapshotView("duplicates", findLibraryDuplicates));
  handle(LIBRARY_EXPORT_MARKDOWN_CHANNEL, async (options: unknown) => {
    if (typeof options !== "object" || options === null || Array.isArray(options) ||
        Object.keys(options).join() !== "includeArchived" || typeof (options as { includeArchived: unknown }).includeArchived !== "boolean") {
      throw new Error("Markdown export options are invalid");
    }
    const { includeArchived } = options as { includeArchived: boolean };
    return runExclusiveFileOperation(() => exportMarkdown(includeArchived));
  });
  // Update checks run only when the reader asks (ADR 0007).
  const nativeUpdateOptions = { platform: process.platform, executable: process.execPath, args: process.argv.slice(1), quit: () => app.quit(), healthDirectory: desktopPaths.stateDirectory };
  const updatePreferences = () => {
    try {
      return loadUpdatePreferences({ defaultConfigPath: remoteConfigPath() });
    } catch {
      return { automaticCheck: false };
    }
  };
  // The version names the build's channel; the reader may save another.
  const buildChannel: UpdateChannel = app.getVersion().includes("-") ? "beta" : "stable";
  // Read once at start: a packager's or workplace policy, failing closed.
  const policy = updatePolicyEffects(readUpdatePolicy(updatePolicyPath(process.platform, process.env)));
  const updater = new DesktopUpdater({
    currentVersion: app.getVersion(),
    architecture: process.arch,
    platform: process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux",
    channel: updatePreferences().channel ?? buildChannel,
    buildChannel,
    disabledByPolicy: policy.disabled,
    ...(policy.allowedChannels ? { allowedChannels: policy.allowedChannels } : {}),
    ...(policy.feedUrl ? { feedUrl: policy.feedUrl } : {}),
    temporaryDirectory: app.getPath("temp"),
    nativeUnavailableReason: process.platform === "linux" ? undefined : () => nativeUpdateUnavailable(nativeUpdateOptions),
    installNative: (download, manifest) => installNativeUpdate(download, manifest, nativeUpdateOptions),
    appImagePath: process.env.APPIMAGE,
    packaged: app.isPackaged,
    flatpak: Boolean(process.env.FLATPAK_ID) || existsSync("/.flatpak-info"),
    trustedKeys: TRUSTED_UPDATE_KEYS,
    transport: createUpdateTransport(app.getVersion(), undefined, policy.feedUrl),
    relaunch: (appImagePath) => {
      // quit() rather than exit() so the library closes before the restart.
      app.relaunch({ execPath: appImagePath, args: process.argv.slice(1) });
      app.quit();
    },
  });
  let available: UpdateSettings["available"];
  const remember = (status: UpdateStatus) => {
    available = status.state === "available" ? status : undefined;
    return status;
  };
  const checkForUpdates = async () => remember(await updater.check());
  const automaticCheck = () => policy.automaticCheck(updatePreferences().automaticCheck);
  const describeUpdates = (): UpdateSettings => ({
    automaticCheck: automaticCheck(), channel: updater.channel(), buildChannel, ...(available ? { available } : {}),
    ...policy.settings,
    ...(updater.unavailableReason() === "flatpak" ? { channelLocked: "flatpak" as const } : {}),
  });
  stopAutomaticUpdateChecks = scheduleAutomaticUpdateChecks({
    enabled: () => !updater.unavailableReason() && automaticCheck(),
    check: checkForUpdates,
    onAvailable: (version) => { broadcast(UPDATES_AVAILABLE_CHANNEL, version); },
  });
  handle(UPDATES_CHECK_CHANNEL, () => checkForUpdates());
  handle(UPDATES_DESCRIBE_CHANNEL, () => describeUpdates());
  handle(UPDATES_SET_AUTOMATIC_CHANNEL, (enabled: unknown) => {
    if (typeof enabled !== "boolean") throw new Error("Update preference is invalid");
    if (policy.settings.automaticCheckLocked) throw new Error("This computer's update policy decides automatic checks");
    writeUpdatePreferences(activeConfigPath(), { automaticCheck: enabled });
    return describeUpdates();
  });
  handle(UPDATES_SET_CHANNEL_CHANNEL, async (channel: unknown): Promise<UpdateChannelSwitch> => {
    if (channel !== "stable" && channel !== "beta") throw new Error("Update channel is invalid");
    // The restart an install ends with must not race a backup, restore or sync.
    if (fileOperationInProgress) throw new Error("Wait for the library file operation to finish before switching channel");
    const status = await switchUpdateChannel(updater, channel, (saved) => {
      writeUpdatePreferences(activeConfigPath(), { channel: saved });
      available = undefined;
    });
    return { settings: describeUpdates(), status: remember(status) };
  });
  handle(DASHBOARDS_DESCRIBE_CHANNEL, () => {
    return loadDashboardLayouts({ defaultConfigPath: remoteConfigPath() });
  });
  handle(DASHBOARDS_SAVE_CHANNEL, (dashboard: unknown, layout: unknown) => {
    if (dashboard !== "library" && dashboard !== "statistics") throw new Error("Dashboard is unknown");
    return writeDashboardLayout(activeConfigPath(), dashboard, layout);
  });
  handle(WIDGETS_SAVE_CHANNEL, (widget: unknown) => {
    return writeCustomWidget(activeConfigPath(), widget);
  });
  handle(WIDGETS_DELETE_CHANNEL, (id: unknown) => {
    return deleteCustomWidget(activeConfigPath(), id);
  });
  handle(WIDGETS_EVALUATE_CHANNEL, (widgets: unknown) => {
    if (!library) throw new Error("Local library unavailable");
    if (!Array.isArray(widgets) || widgets.length === 0 || widgets.length > WIDGET_LIMITS.evaluate) throw new Error("Widgets to count are invalid");
    const recipes = widgets.map((widget: unknown) => parseCustomWidget(widget));
    // One snapshot for the whole batch, counted in this computer's time zone.
    const dataset = widgetDataset(librarySnapshot());
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    return recipes.map((recipe) => evaluateWidget(dataset, recipe, { timeZone }));
  });
  handle(WIDGETS_EXPORT_CHANNEL, (id: unknown) => {
    return exportWidget(id);
  });
  handle(WIDGETS_IMPORT_CHANNEL, () => {
    return importWidgets();
  });
  // Not while a backup, restore, or sync is writing: the update restarts the app.
  handle(UPDATES_INSTALL_CHANNEL, async () => {
    return runExclusiveFileOperation(() => updater.install());
  });
  handle(REMOTE_DESCRIBE_CHANNEL, () => {
    return describeRemote();
  });
  handle(REMOTE_SAVE_CHANNEL, async (input: unknown) => {
    const summary = await saveRemote(input);
    syncTracker.configurationChanged();
    return summary;
  });
  handle(REMOTE_CHECK_CHANNEL, async () => {
    return checkRemote();
  });
  handle(REMOTE_GOOGLE_CHANNEL, async (action) => {
    const config = readRemoteConfig();
    if (config?.provider !== "sheets" || authorizingGoogle || syncService.isRunning) return false;
    authorizingGoogle = true;
    try {
      if (action === "connect") {
        const selected = await dialog.showOpenDialog(originWindow(), {
          title: "Choose your Google Desktop OAuth client JSON", properties: ["openFile"],
          filters: [{ name: "Google Desktop client", extensions: ["json"] }],
        });
        const path = selected.filePaths[0];
        if (selected.canceled || !path || statSync(path).size > 64_000) return false;
        await google.connect(config.sheetsUrl, readFileSync(path, "utf8"), url => shell.openExternal(url));
      } else if (action === "disconnect") {
        google.disconnect(config.sheetsUrl);
      } else return false;
      syncTracker.configurationChanged();
      return true;
    } catch {
      // Never forward OAuth errors, paths or the selected client document to a renderer.
      return false;
    } finally { authorizingGoogle = false; }
  });
  handle(REMOTE_INITIALIZE_CHANNEL, async () => {
    return initializeRemote();
  });
  handle(AI_DESCRIBE_CHANNEL, () => {
    return describeAi();
  });
  handle(AI_SAVE_CHANNEL, (input: unknown) => {
    return writeAiSettings(activeConfigPath(), validateAiSettings(input));
  });
  handle(AI_SAVE_CONNECTION_CHANNEL, (input: unknown) => {
    return saveAiConnection(activeConfigPath(), validateAiConnection(input));
  });
  handle(AI_REMOVE_CONNECTION_CHANNEL, (connectionId: unknown) => {
    return removeAiConnection(activeConfigPath(), validateAiConnectionId(connectionId));
  });
  handle(AI_ACCEPT_TERMS_CHANNEL, (connectionId: unknown) => {
    return acceptAiConnectionTerms(activeConfigPath(), validateAiConnectionId(connectionId));
  });
  handle(AI_DESCRIBE_TASK_CHANNEL, (bookId: unknown, highlightId: unknown, includeNotes: unknown, choice: unknown) => {
    return describeExplainTask(validateExplainTarget(bookId, highlightId, includeNotes), validateAiChoice(choice));
  });
  handle(AI_CHAT_CHANNEL, async (input: unknown) => {
    const request = validateAiChatRequest(input);
    const provider = loadAiRuntime({ defaultConfigPath: remoteConfigPath() }, request.choice);
    if (!library) throw new Error("Local library unavailable");
    // The Assistant counts from the same figures the Statistics page shows.
    const reader = localToolReader(library, () => statistics().media);
    // What the Assistant may do is the reader's call, from their settings, read fresh for every answer.
    return withAiRequest(request.requestId, async signal => answerWithAssistant({
      runtime: provider, access: describeAi().assistant, request, signal, library: reader,
      generate: (runtime, call) => generateText(runtime, call), mcp: mcpCommand, sessions: assistantSessionsRoot(desktopPaths.configDirectory),
      onSteps: (steps) => { broadcast(AI_CHAT_PROGRESS_CHANNEL, { requestId: request.requestId, steps }); },
      ...(libraryPath ? { hasReaderFile: (bookId: string) => readerFileAttached(libraryPath!, bookId) } : {}),
    }));
  });
  handle(AI_SAVE_ASSISTANT_ACCESS_CHANNEL, (input: unknown) => {
    return writeAssistantAccess(activeConfigPath(), input as AssistantAccess);
  });
  handle(AI_EXPLAIN_CHANNEL, async (input: unknown) => {
    return explainPassage(validateExplainRequest(input));
  });
  handle(AI_CANCEL_CHANNEL, (requestId: unknown) => {
    if (typeof requestId !== "string" || !isUuid(requestId)) throw new Error("AI request is invalid");
    aiRequests.get(requestId)?.abort();
  });
  handle(AI_LOCAL_CLAUDE_CHANNEL, (connectionId: unknown) => {
    const id = validateAiConnectionId(connectionId);
    const local = describeAi().connections.find((connection) => connection.id === id && connection.provider === LOCAL_CLAUDE_PROVIDER_ID);
    if (!local) throw new Error("That AI connection is unavailable");
    return findLocalClaude({
      ...(local.claudeCommand ? { command: local.claudeCommand } : {}),
      ...(local.claudeConfigDirectory ? { configDirectory: local.claudeConfigDirectory } : {}),
    });
  });
  handle(APPEARANCE_DESCRIBE_CHANNEL, () => {
    return describeAppearance();
  });
  handle(APPEARANCE_SAVE_CHANNEL, (input: unknown) => {
    return saveAppearance(input);
  });
  handle(APPEARANCE_EXPORT_THEME_CHANNEL, (themeId: unknown) => {
    return exportTheme(themeId);
  });
  handle(APPEARANCE_IMPORT_THEME_CHANNEL, () => {
    return importTheme();
  });
  handle(APPEARANCE_OPEN_THEMES_FOLDER_CHANNEL, async () => {
    // The folder sits beside the protected config, so it inherits that trust
    // root; it is created owner-only, like the config directory.
    const folder = join(dirname(canonicalConfigPath(activeConfigPath())), "themes");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const problem = await shell.openPath(folder);
    if (problem) throw new Error("Leaflogue could not open the themes folder");
    return folder;
  });

  windowsReady = true;
  const restored = windowWorkspace?.state.restore ? [...windowWorkspace.state.windows] : [];
  // Started at login: stay in the menu bar or tray until a window is asked for.
  if (startedInBackground) hideFromDock(true);
  else if (restored.length) for (const saved of restored) createWindow(saved);
  else createWindow();
  // Catch up with the reader's other devices once the window has painted.
  setTimeout(() => {
    if (library && !fileOperationInProgress && syncTracker.current().state === "idle" && describeRemote().provider !== "sheets") {
      void syncTracker.run().catch(() => undefined);
    }
  }, 2_000);
  restartAppearanceWatcher();
  nativeTheme.on("updated", () => {
    const appearance = describeAppearance();
    if (appearance.mode === "system") {
      for (const window of windows) window.setBackgroundColor(nativeAppearanceBackground(appearance, nativeTheme.shouldUseDarkColors));
    }
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(() => {
  console.error("Leaflogue could not finish starting.");
  app.quit();
});

async function runExclusiveFileOperation<Result>(operation: () => Promise<Result>): Promise<Result> {
  if (syncService.isRunning) throw new Error("Wait for synchronization to finish before replacing library files");
  if (fileOperationInProgress) throw new Error("A backup or restore operation is already in progress");
  fileOperationInProgress = true;
  try {
    return await operation();
  } finally {
    fileOperationInProgress = false;
  }
}

app.on("window-all-closed", () => {
  if (!mcpMode && process.platform !== "darwin" && !keepsRunning()) app.quit();
});

/** Automatic imports this session, so a window opened later lists them too. */
let recentAutomaticImports: readonly AutomaticImport[] = [];

/** With no window open, a system notification is the only way to hear about an automatic import. */
function notifyInBackground(event: AutomaticImport): void {
  if (!Notification.isSupported() || event.outcome === "needs-permission") return;
  const { label } = event.reader;
  const body = event.outcome === "imported"
    ? `New highlights from ${label} are in ${event.sourceName || "your library"}.`
    : event.outcome === "review"
      ? `Some books from ${label} need a choice before they're imported. Open Leaflogue to review them.`
      : `The automatic import from ${label} didn't finish. Your library was not changed.`;
  const notification = new Notification({ title: "Leaflogue", body, silent: true });
  notification.on("click", showLeaflogue);
  notification.show();
}

let shutdownReady = false;
app.on("before-quit", (event) => {
  saveWorkspace();
  quitting = true;
  if (syncService.isRunning && !shutdownReady) {
    event.preventDefault();
    void syncService.shutdown().finally(() => {
      shutdownReady = true;
      app.quit();
    });
    return;
  }
  coverCache.close();
  stopAppearanceWatcher?.();
  stopAppearanceWatcher = undefined;
  stopAutomaticUpdateChecks?.();
  stopAutomaticUpdateChecks = undefined;
  stopReaderWatch?.();
  stopReaderWatch = undefined;
  library?.close();
  library = undefined;
});

function validateNewBook(value: unknown): NewBook {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Book details are invalid");
  }
  const input = value as Record<string, unknown>;
  if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 1_000) {
    throw new Error("Book title is invalid");
  }
  if (
    input.authors !== undefined &&
    (!Array.isArray(input.authors) ||
      input.authors.length > 30 ||
      !input.authors.every((author) => typeof author === "string" && author.length <= 300))
  ) {
    throw new Error("Book authors are invalid");
  }
  if (input.isbn13 !== undefined && (typeof input.isbn13 !== "string" || input.isbn13.length > 40)) {
    throw new Error("Book ISBN is invalid");
  }
  return {
    title: input.title,
    ...(Array.isArray(input.authors) ? { authors: input.authors as string[] } : {}),
    ...(typeof input.isbn13 === "string" && input.isbn13.trim() ? { isbn13: input.isbn13 } : {}),
  };
}

function validateNewHighlight(value: unknown): NewHighlight {
  const input = annotationRecord(value);
  const sourceLocation = optionalTextField(input, "sourceLocation", 2_000);
  const noteMarkdown = optionalNoteField(input, "noteMarkdown");
  const location = validateQuoteLocationInput(input.location, false);
  return {
    bookId: uuidField(input, "bookId") as BookId,
    text: textField(input, "text", 100_000),
    ...(sourceLocation ? { sourceLocation } : {}),
    ...(location ? { location } : {}),
    ...(input.colour !== undefined ? { colour: normalizeHighlightColour(input.colour) } : {}),
    ...(noteMarkdown ? { noteMarkdown } : {}),
  };
}

function validateUpdateHighlight(value: unknown): UpdateHighlight {
  const input = annotationRecord(value);
  const sourceLocation = optionalTextField(input, "sourceLocation", 2_000);
  const location = validateQuoteLocationInput(input.location, true);
  return {
    id: uuidField(input, "id") as HighlightId,
    bookId: uuidField(input, "bookId") as BookId,
    text: textField(input, "text", 100_000),
    ...(sourceLocation ? { sourceLocation } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(input.colour !== undefined ? { colour: normalizeHighlightColour(input.colour) } : {}),
    expectedRevision: revisionField(input),
  };
}

function validateNewNote(value: unknown): NewNote {
  const input = annotationRecord(value);
  const highlightId = input.highlightId === undefined ? undefined : uuidField(input, "highlightId") as HighlightId;
  return {
    bookId: uuidField(input, "bookId") as BookId,
    ...(highlightId ? { highlightId } : {}),
    markdown: noteField(input, "markdown"),
    ...(input.origin === undefined ? {} : { origin: validateNoteOrigin(input.origin) }),
  };
}

function validateUpdateNote(value: unknown): UpdateNote {
  const input = annotationRecord(value);
  return {
    id: uuidField(input, "id") as NoteId,
    bookId: uuidField(input, "bookId") as BookId,
    markdown: noteField(input, "markdown"),
    expectedRevision: revisionField(input),
  };
}

const METADATA_KEYS = new Set(["id", "expectedRevision", "title", "authors", "description", "publisher", "series", "seriesNumber", "language", "isbn13", "coverUrl"]);

function validateUpdateBookMetadata(value: unknown): UpdateBookMetadata {
  const input = annotationRecord(value);
  if (Object.keys(input).some((key) => !METADATA_KEYS.has(key))) throw new Error("Book metadata is invalid");
  if (typeof input.title !== "string" || input.title.length > 1_000) throw new Error("Book metadata is invalid");
  if (!Array.isArray(input.authors) || input.authors.length > 50 ||
      input.authors.some((author) => typeof author !== "string" || author.length > 500)) {
    throw new Error("Book metadata is invalid");
  }
  const optional = (key: string, maximum: number) => {
    const field = input[key];
    if (field === undefined) return {};
    if (typeof field !== "string" || field.length > maximum) throw new Error("Book metadata is invalid");
    return { [key]: field };
  };
  return {
    id: uuidField(input, "id") as BookId,
    expectedRevision: revisionField(input),
    title: input.title,
    authors: input.authors as string[],
    ...optional("description", 20_000),
    ...optional("publisher", 500),
    ...optional("series", 500),
    ...optional("seriesNumber", 40),
    ...optional("language", 35),
    ...optional("isbn13", 40),
    ...optional("coverUrl", 2_048),
  };
}

function validateDeleteAnnotation(value: unknown): { readonly id: string; readonly bookId: BookId; readonly expectedRevision: number } {
  const input = annotationRecord(value);
  if (Object.keys(input).some((key) => key !== "id" && key !== "bookId" && key !== "expectedRevision")) {
    throw new Error("Annotation details are invalid");
  }
  return {
    id: uuidField(input, "id"),
    bookId: uuidField(input, "bookId") as BookId,
    expectedRevision: revisionField(input),
  };
}

function validateResetHighlight(value: unknown): ResetHighlightToSource {
  const input = annotationRecord(value);
  if (Object.keys(input).some((key) => !["id", "bookId", "expectedRevision", "resetToken"].includes(key)) ||
      typeof input.resetToken !== "string" || !/^[0-9a-f]{64}$/u.test(input.resetToken)) {
    throw new Error("Passage reset details are invalid");
  }
  return {
    id: uuidField(input, "id") as HighlightId,
    bookId: uuidField(input, "bookId") as BookId,
    expectedRevision: revisionField(input),
    resetToken: input.resetToken,
  };
}

function validateSetBookArchived(value: unknown): SetBookArchived {
  const input = annotationRecord(value);
  if (typeof input.archived !== "boolean") throw new Error("Archive state is invalid");
  return {
    id: uuidField(input, "id") as BookId,
    archived: input.archived,
    expectedRevision: revisionField(input),
  };
}

function validateMergeBooks(value: unknown): MergeBooks {
  const input = annotationRecord(value);
  const expectedSourceRevision = input.expectedSourceRevision;
  const expectedTargetRevision = input.expectedTargetRevision;
  if (typeof expectedSourceRevision !== "number" || !Number.isSafeInteger(expectedSourceRevision) || expectedSourceRevision < 1 ||
      typeof expectedTargetRevision !== "number" || !Number.isSafeInteger(expectedTargetRevision) || expectedTargetRevision < 1) {
    throw new Error("Book merge revision is invalid");
  }
  return {
    sourceBookId: uuidField(input, "sourceBookId") as BookId,
    targetBookId: uuidField(input, "targetBookId") as BookId,
    expectedSourceRevision,
    expectedTargetRevision,
  };
}

function validateCollection(value: unknown): NewCollection {
  const input = organizationRecord(value);
  const description = organizationOptionalField(input, "description", 2_000);
  return { name: organizationNameField(input, "name", 120), ...(description ? { description } : {}) };
}

function validateCollectionUpdate(value: unknown): UpdateCollection {
  const input = organizationRecord(value);
  return {
    id: organizationIdField(input, "id") as CollectionId,
    ...validateCollection(input),
    expectedRevision: organizationRevisionField(input),
  };
}

function validateTag(value: unknown): NewTag {
  const input = organizationRecord(value);
  const color = organizationOptionalField(input, "color", 32);
  return { name: organizationNameField(input, "name", 80), ...(color ? { color } : {}) };
}

function validateTagUpdate(value: unknown): UpdateTag {
  const input = organizationRecord(value);
  return {
    id: organizationIdField(input, "id") as TagId,
    ...validateTag(input),
    expectedRevision: organizationRevisionField(input),
  };
}

function validateOrganizationDelete(value: unknown, kind: "collection" | "tag"): DeleteCollection | DeleteTag {
  const input = organizationRecord(value);
  const expectedRevision = organizationRevisionField(input);
  const id = organizationIdField(input, "id");
  return kind === "collection"
    ? { id: id as CollectionId, expectedRevision }
    : { id: id as TagId, expectedRevision };
}

function validateMembership(value: unknown, kind: "collection" | "tag"): SetBookCollectionMembership | SetBookTagMembership {
  const input = organizationRecord(value);
  if (typeof input.included !== "boolean") throw new Error("Organisation membership state is invalid");
  const containerKey = kind === "collection" ? "collectionId" : "tagId";
  return {
    bookId: organizationIdField(input, "bookId") as BookId,
    [containerKey]: organizationIdField(input, containerKey) as CollectionId & TagId,
    included: input.included,
  } as unknown as SetBookCollectionMembership | SetBookTagMembership;
}

function validateHighlightMembership(value: unknown): SetHighlightTagMembership {
  const input = organizationRecord(value);
  if (typeof input.included !== "boolean") throw new Error("Organisation membership state is invalid");
  const revision = input.expectedHighlightRevision;
  if (revision !== undefined && (!Number.isSafeInteger(revision) || (revision as number) < 0)) throw new Error("Organisation membership state is invalid");
  return {
    bookId: organizationIdField(input, "bookId") as BookId,
    highlightId: organizationIdField(input, "highlightId") as HighlightId,
    tagId: organizationIdField(input, "tagId") as TagId,
    included: input.included,
    ...(typeof revision === "number" ? { expectedHighlightRevision: revision } : {}),
  };
}

function organizationRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Organisation details are invalid");
  }
  return value as Record<string, unknown>;
}

function organizationIdField(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || !isUuid(value)) throw new Error("Organisation identifier is invalid");
  return value;
}

function organizationNameField(input: Record<string, unknown>, key: string, maximum: number): string {
  const value = input[key];
  if (typeof value !== "string") throw new Error("Organisation name is invalid");
  const name = value.trim().replace(/\s+/gu, " ");
  if (!name || name.length > maximum) throw new Error("Organisation name is invalid");
  return name;
}

function organizationOptionalField(input: Record<string, unknown>, key: string, maximum: number): string | undefined {
  const value = input[key];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") throw new Error("Organisation detail is invalid");
  const text = value.trim();
  if (text.length > maximum) throw new Error("Organisation detail is invalid");
  return text || undefined;
}

function organizationRevisionField(input: Record<string, unknown>): number {
  const value = input.expectedRevision;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Organisation revision is invalid");
  }
  return value;
}

function annotationRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Annotation details are invalid");
  }
  return value as Record<string, unknown>;
}

function uuidField(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || !isUuid(value)) throw new Error("Annotation identifier is invalid");
  return value;
}

function textField(input: Record<string, unknown>, key: string, maximum: number): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim() || value.length > maximum) {
    throw new Error("Annotation text is invalid");
  }
  return value;
}

function noteField(input: Record<string, unknown>, key: string): string {
  const value = textField(input, key, 100_000);
  if (new TextEncoder().encode(value.trim()).byteLength > MAX_NOTE_BYTES) throw new Error("Annotation text is invalid");
  return value;
}

function optionalNoteField(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === "") return undefined;
  return noteField(input, key);
}

function optionalTextField(input: Record<string, unknown>, key: string, maximum: number): string | undefined {
  const value = input[key];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || value.length > maximum) throw new Error("Annotation location is invalid");
  return value;
}

function revisionField(input: Record<string, unknown>): number {
  const value = input.expectedRevision;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Annotation revision is invalid");
  }
  return value;
}

function publicReader({ id, kind, label }: DetectedReader) {
  return { id, kind, label };
}

function readerId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{32}$/u.test(value)) throw new Error("Reader is invalid");
  return value;
}

const READER_PROVIDERS = new Set<ImportProvider>(["kobo", "kindle", "koreader", "pocketbook", "tolino", "boox"]);
function isReaderProvider(provider: ImportProvider): boolean {
  return READER_PROVIDERS.has(provider);
}

/** Where to look for readers; end-to-end tests point this at a folder of pretend drives. */
function readerTestRoot(): string | undefined {
  return !app.isPackaged ? process.env.LEAFLOGUE_E2E_READER_MOUNTS : undefined;
}

function readerMountRoots(): string[] {
  const testRoot = readerTestRoot();
  return testRoot ? [testRoot] : mountRoots(process.platform, process.env.USER, process.getuid?.());
}

/** On Windows, readers are drive letters rather than folders under a mount point. */
function readerDrives(): DriveLocator | undefined {
  if (process.platform !== "win32" || readerTestRoot()) return undefined;
  return { volumes: () => windowsDriveRoots(), labelOf: windowsDriveLabels() };
}

async function chooseImportFile(): Promise<PendingImport | undefined> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const selected = await dialog.showOpenDialog(originWindow(), {
    title: "Choose reading annotations",
    buttonLabel: "Review import",
    properties: Array.of(`open${"File"}`),
    filters: [
      { name: "Reading annotations", extensions: ["sqlite", "db", "txt", "json", "lua", "csv", "zip"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  const selectedPath = selected.filePaths[0];
  if (selected.canceled || !selectedPath) return undefined;
  return prepareImport(selectedPath);
}

async function chooseImportFolder(): Promise<PendingImport | undefined> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const selected = await dialog.showOpenDialog(originWindow(), {
    title: "Choose a folder with KOReader or Boox highlights",
    buttonLabel: "Review import",
    properties: ["openDirectory"],
  });
  const selectedPath = selected.filePaths[0];
  if (selected.canceled || !selectedPath) return undefined;
  return prepareFolderImport(selectedPath);
}

/** Copy, inspect, and hold an import file for review; shared by the file dialog and connected readers. */
async function prepareImport(selectedPath: string): Promise<PendingImport> {
  // Check before copying, so a huge or special file is refused without first
  // being duplicated into the temp directory. The copy is checked again below.
  const selectedInfo = statSync(selectedPath);
  if (!selectedInfo.isFile()) throw new Error("Choose a regular file");
  if (selectedInfo.size > MAX_KOBO_FILE_BYTES) throw new Error("That file is too large to import");
  const directory = mkdtempSync(join(app.getPath("temp"), "leaflogue-import-"));
  const copyPath = join(directory, `source${extname(selectedPath).toLocaleLowerCase("en")}`);
  try {
    copyFileSync(selectedPath, copyPath);
    copyWriteAheadLog(selectedPath, copyPath);
    const info = statSync(copyPath);
    if (!info.isFile()) throw new Error("Choose a regular file");
    const { provider, preview } = await inspectImportCopy(copyPath, info.size, selectedPath);
    return holdImport(provider, preview, selectedPath);
  } catch {
    throw new Error("Leaflogue could not safely read that file");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * A folder or device: every KOReader sidecar under it or, failing that, the
 * Boox exports directly inside it. Files are read in place without copying.
 */
async function prepareFolderImport(folder: string): Promise<PendingImport> {
  try {
    if (!statSync(folder).isDirectory()) throw new Error("Choose a folder");
    const sidecars = collectKOReaderSidecars(folder);
    if (sidecars.length > 0) return holdImport("koreader", await parseKOReaderSidecars(sidecars), folder);
    return holdImport("boox", await parseBooxExports(collectBooxExports(folder, looksLikeBooxExport)), folder);
  } catch {
    throw new Error("Leaflogue could not find highlights in that folder");
  }
}

function holdImport(provider: ImportProvider, preview: ImportPreview, selectedPath: string): PendingImport {
  if (!library) throw new Error("Local library unavailable");
  const token = randomUUID();
  const pathHintHash = createHash("sha256").update(realpathSync(selectedPath)).digest("hex");
  const storedProfiles = library.listImportSources(provider);
  const sourceProfiles = storedProfiles.map(({ id, provider: sourceProvider, name, lastImportedAt }) => ({
    id,
    provider: sourceProvider,
    name,
    lastImportedAt,
  }));
  const suggestedSourceId = storedProfiles.find((profile) => profile.pathHintHash === pathHintHash)?.id ?? (storedProfiles.length === 1 ? storedProfiles[0]!.id : undefined);
  const bookMatches = library.reviewImportBooks(preview.document, provider);
  const pending: PendingImport & { readonly pathHintHash: string } = {
    token,
    fileName: basename(selectedPath),
    provider,
    preview,
    sourceProfiles,
    bookMatches,
    newSourceId: randomUUID(),
    ...(suggestedSourceId ? { suggestedSourceId } : {}),
    suggestedSourceName: importSourceName(provider, basename(selectedPath, extname(selectedPath))),
    pathHintHash,
  };
  pendingImports.set(token, pending);
  const expiry = setTimeout(() => pendingImports.delete(token), 10 * 60 * 1_000);
  expiry.unref();
  return {
    token,
    fileName: pending.fileName,
    provider,
    preview,
    sourceProfiles,
    bookMatches,
    newSourceId: pending.newSourceId,
    ...(suggestedSourceId ? { suggestedSourceId } : {}),
    suggestedSourceName: pending.suggestedSourceName,
  };
}

async function inspectImportCopy(path: string, size: number, originalPath: string): Promise<{ provider: ImportProvider; preview: ImportPreview }> {
  const extension = extname(path).toLocaleLowerCase("en");
  if (extension === ".csv") {
    if (size > 16 * 1024 * 1024) throw new Error("CSV exceeds 16 MiB");
    const source = readFileSync(path, "utf8");
    if (looksLikeLetterboxdCsv(source)) {
      return { provider: "letterboxd", preview: parseLetterboxdExport([{ name: letterboxdFileName(basename(originalPath), source), text: source }]) };
    }
    return { provider: "goodreads", preview: parseGoodreadsCsv(source) };
  }
  if (extension === ".zip") return { provider: "letterboxd", preview: await parseLetterboxdArchive(readFileSync(path)) };
  if (extension === ".txt") {
    if (size > 16 * 1024 * 1024) throw new Error("Text file exceeds 16 MiB");
    const source = readFileSync(path, "utf8");
    // Kindle's separator is a line of ten "=", Tolino's and Boox's are dashes.
    if (/^={10}\s*$/mu.test(source)) return { provider: "kindle", preview: await parseKindleClippings(source) };
    if (looksLikeBooxExport(source)) return { provider: "boox", preview: await parseBooxExport(source) };
    if (looksLikeTolinoNotes(source)) return { provider: "tolino", preview: await parseTolinoNotes(source) };
    return { provider: "kindle", preview: await parseKindleClippings(source) };
  }
  if (extension === ".json") {
    if (size > MAX_LIBRARY_EXPORT_BYTES) throw new Error("Leaflogue export exceeds 64 MiB");
    return { provider: "portable", preview: parseLeaflogueJson(readFileSync(path, "utf8")) };
  }
  if (extension === ".lua") {
    if (size > 8 * 1024 * 1024) throw new Error("KOReader sidecar exceeds 8 MiB");
    // The sidecar's own folder name ("Title.sdr") is the title when the file has none.
    const sidecarPath = join(basename(dirname(originalPath)), basename(originalPath));
    return { provider: "koreader", preview: await parseKOReaderSidecars([{ path: sidecarPath, source: readFileSync(path, "utf8") }]) };
  }
  if (size < 100 || size > MAX_KOBO_FILE_BYTES) throw new Error("Database size is invalid");
  // A copied write-ahead log holds the reader's latest changes. Opening the
  // private copy read-write lets SQLite fold it in; queries stay read-only.
  const hasLog = existsSync(`${path}-wal`);
  const database = new DatabaseSync(path, { readOnly: !hasLog });
  try {
    database.exec("PRAGMA query_only = ON");
    const readonlyDatabase = database as unknown as ReadonlyDatabase;
    if (isPocketBookDatabase(readonlyDatabase)) {
      return { provider: "pocketbook", preview: await extractPocketBookDatabase(readonlyDatabase) };
    }
    return { provider: "kobo", preview: extractKoboDatabase(readonlyDatabase) };
  } finally {
    database.close();
  }
}

/**
 * Copy a database's `-wal` file beside its private copy when the reader left
 * one (PocketBook keeps recent highlights there until it checkpoints). The
 * log is refused unless it is a regular file within the same size limit.
 */
function copyWriteAheadLog(selectedPath: string, copyPath: string): void {
  const log = `${selectedPath}-wal`;
  let info;
  try {
    info = lstatSync(log);
  } catch {
    return;
  }
  if (!info.isFile() || info.size === 0 || info.size > MAX_KOBO_FILE_BYTES) return;
  copyFileSync(log, `${copyPath}-wal`);
}

async function createBackup(): Promise<BackupReceipt | undefined> {
  if (!lastFocusedWindow || !library || !libraryPath) throw new Error("Local library unavailable");
  const date = new Date().toISOString().slice(0, 10);
  const selected = await dialog.showSaveDialog(originWindow(), {
    title: "Back up Leaflogue",
    buttonLabel: "Save backup",
    defaultPath: `Leaflogue-backup-${date}.sqlite`,
    filters: [{ name: "Leaflogue backup", extensions: ["sqlite"] }],
  });
  if (selected.canceled || !selected.filePath) return undefined;
  assertSafeExportDestination(selected.filePath, libraryPath);
  const temporaryPath = `${selected.filePath}.${randomUUID()}.tmp`;
  try {
    await library.backupTo(temporaryPath);
    chmodSync(temporaryPath, 0o600);
    // Windows requires a writable handle for FlushFileBuffers/fsync.
    const descriptor = openSync(temporaryPath, "r+");
    try {
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporaryPath, selected.filePath);
    return { fileName: basename(selected.filePath) };
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}

async function exportLibrary(): Promise<LibraryExportReceipt | undefined> {
  if (!lastFocusedWindow || !library || !libraryPath) throw new Error("Local library unavailable");
  const date = new Date().toISOString().slice(0, 10);
  const selected = await dialog.showSaveDialog(originWindow(), {
    title: "Export Leaflogue library",
    buttonLabel: "Export library",
    defaultPath: `Leaflogue-library-${date}.json`,
    filters: [{ name: "Leaflogue library export", extensions: ["json"] }],
  });
  if (selected.canceled || !selected.filePath) return undefined;
  assertSafeExportDestination(selected.filePath, libraryPath);
  const counts = writeLibraryExport(selected.filePath, library);
  return { fileName: basename(selected.filePath), ...counts };
}

async function exportMarkdown(includeArchived: boolean): Promise<MarkdownExportReceipt | undefined> {
  if (!lastFocusedWindow || !library || !libraryPath) throw new Error("Local library unavailable");
  const selected = await dialog.showOpenDialog(originWindow(), {
    title: "Choose where to save the Markdown export",
    buttonLabel: "Export here",
    properties: ["openDirectory", "createDirectory"],
  });
  const parent = selected.filePaths[0];
  if (selected.canceled || !parent) return undefined;
  if (!statSync(parent).isDirectory()) throw new Error("Choose a folder");
  if (normalize(parent) === normalize(dirname(libraryPath))) throw new Error("Choose a folder outside Leaflogue's data folder");
  const document = createLibraryExport(library);
  return writeMarkdownExport(parent, includeArchived ? document : {
    ...document,
    books: document.books.filter(({ book }) => !book.archived),
    works: document.works.filter(({ work }) => !work.archived),
  });
}

async function restoreBackup(): Promise<RestoreReceipt | undefined> {
  if (!lastFocusedWindow || !libraryPath) throw new Error("Local library unavailable");
  const liveLibraryPath = libraryPath;
  const selected = await dialog.showOpenDialog(originWindow(), {
    title: "Restore a Leaflogue backup",
    buttonLabel: "Restore backup",
    properties: ["openFile"],
    filters: [{ name: "Leaflogue backup", extensions: ["sqlite", "db"] }],
  });
  const selectedPath = selected.filePaths[0];
  if (selected.canceled || !selectedPath) return undefined;
  assertSafeExportDestination(selectedPath, liveLibraryPath);
  const info = statSync(selectedPath);
  if (!info.isFile() || info.size < 100 || info.size > 2 * 1024 * 1024 * 1024) {
    throw new Error("Backup file size is invalid");
  }

  const stagedPath = `${liveLibraryPath}.restore`;
  const previousPath = `${liveLibraryPath}.previous`;
  const journalPath = `${liveLibraryPath}.restore-state.json`;
  recoverInterruptedRestore(liveLibraryPath);
  copyFileSync(selectedPath, stagedPath);
  chmodSync(stagedPath, 0o600);
  try {
    validateLibraryBackup(stagedPath);
  } catch (error) {
    rmSync(stagedPath, { force: true });
    throw error;
  }

  library?.close();
  library = undefined;
  try {
    rmSync(`${liveLibraryPath}-wal`, { force: true });
    rmSync(`${liveLibraryPath}-shm`, { force: true });
    library = replaceFileWithRollback({
      targetPath: liveLibraryPath,
      stagedPath,
      recoveryPath: previousPath,
      journalPath,
      activate: () => {
        const restored = new LocalLibrary(liveLibraryPath);
        restored.resetSyncStateAfterRestore();
        return restored;
      },
    });
    const receipt = {
      fileName: basename(selectedPath),
      booksRestored: library.listBooks({ includeArchived: true }).length,
      worksRestored: countWorksByMedium(library),
      databaseSchemaVersion: library.schemaVersion,
    } satisfies RestoreReceipt;
    pendingImports.clear();
    return receipt;
  } catch (error) {
    library?.close();
    library = undefined;
    if (!(error instanceof AggregateError) && existsSync(liveLibraryPath)) {
      library = new LocalLibrary(liveLibraryPath);
    }
    throw error;
  } finally {
    rmSync(stagedPath, { force: true });
  }
}

/** Films, shows, episodes, albums, songs and games in a restored library, so the message names every medium it holds. */
function countWorksByMedium(restored: LocalLibrary): RestoreReceipt["worksRestored"] {
  const counts: Partial<Record<WorkMedium, number>> = {};
  for (const { medium } of restored.listAllWorks({ includeArchived: true })) if (medium !== "book") counts[medium] = (counts[medium] ?? 0) + 1;
  return counts;
}

function recoverInterruptedRestore(liveLibraryPath: string): void {
  recoverInterruptedFileReplacement({
    targetPath: liveLibraryPath,
    stagedPath: `${liveLibraryPath}.restore`,
    recoveryPath: `${liveLibraryPath}.previous`,
    journalPath: `${liveLibraryPath}.restore-state.json`,
  });
}

function readRemoteConfig() {
  const config = loadRemoteConfig({ defaultConfigPath: remoteConfigPath() });
  return config?.provider === "sheets" ? google.attach(config) : config;
}

/** Sync is set up once a provider can be reached without asking the reader for anything. */
function syncConfigured(): boolean {
  try {
    return remoteConfigReady(readRemoteConfig());
  } catch {
    // A broken configuration still counts, so its error shows when sync runs.
    return true;
  }
}

function remoteConfigPath(): string {
  const defaultPath = desktopPaths.defaultConfigFile;
  if (process.env.LEAFLOGUE_CONFIG_FILE?.trim()) return defaultPath;
  const locatorPath = desktopPaths.configLocatorFile;
  try {
    const candidate = JSON.parse(readFileSync(locatorPath, "utf8")) as unknown;
    if (typeof candidate === "object" && candidate !== null && "path" in candidate) {
      const path = (candidate as { path: unknown }).path;
      if (typeof path === "string" && path.length <= 4_096 && isAbsolute(path) && !path.includes("\0")) return path;
    }
  } catch {
    // A missing or invalid locator falls back to the platform configuration directory.
  }
  return defaultPath;
}

async function saveRemote(value: unknown): Promise<RemoteConfigurationSummary | undefined> {
  if (authorizingGoogle) throw new Error("Finish Google sign-in first.");
  if (syncService.isRunning) throw new Error("Wait for synchronization to finish before changing the remote connection");
  if (!lastFocusedWindow || typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Remote setup is invalid");
  }
  const input = value as Record<string, unknown>;
  if (input.location !== "default" && input.location !== "choose") throw new Error("Remote setup is invalid");
  const setup = parseRemoteConnectionInput(input, readRemoteConfig);

  // Sync sends the whole library to this server, so a new server is confirmed
  // in a native dialog the renderer cannot answer for the reader.
  if (!await confirmSyncServer(setup)) return undefined;

  const platformPath = desktopPaths.defaultConfigFile;
  const environmentPath = process.env.LEAFLOGUE_CONFIG_FILE?.trim();
  const activePath = environmentPath || remoteConfigPath();
  let targetPath = environmentPath || platformPath;
  if (input.location === "choose") {
    if (environmentPath) {
      throw new Error("Configuration location is controlled by LEAFLOGUE_CONFIG_FILE");
    }
    const selected = await dialog.showSaveDialog(originWindow(), {
      title: "Choose Leaflogue configuration location",
      buttonLabel: "Save configuration",
      defaultPath: "leaflogue-config.json",
      filters: [{ name: "JSON configuration", extensions: ["json"] }],
    });
    if (selected.canceled || !selected.filePath) return undefined;
    targetPath = selected.filePath;
  }
  const previousConfigRetained = normalize(activePath) !== normalize(targetPath) && existsSync(activePath);
  const publishConfigLocation = environmentPath ? undefined : () => {
    const locatorPath = desktopPaths.configLocatorFile;
    if (normalize(targetPath) === normalize(platformPath)) {
      rmSync(locatorPath, { force: true });
    } else {
      const temporaryPath = `${locatorPath}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporaryPath, `${JSON.stringify({ path: targetPath })}\n`, { mode: 0o600, flag: "wx" });
        chmodSync(temporaryPath, 0o600);
        renameSync(temporaryPath, locatorPath);
      } finally {
        rmSync(temporaryPath, { force: true });
      }
    }
  };
  const config = writeRemoteConfig(targetPath, setup, { sourcePath: activePath, activate: publishConfigLocation });
  restartAppearanceWatcher();
  return { ...summarizeRemoteConfig(config), ...(previousConfigRetained ? { previousConfigRetained: true } : {}) };
}

function syncServerHost(provider: RemoteProviderId, url: string): string | undefined {
  if (provider === "sheets") return url;
  try {
    return `${provider}:${new URL(url).host}`;
  } catch {
    return undefined;
  }
}

/** Ask before pointing sync at a different provider or host; re-saving the same one asks nothing. */
async function confirmSyncServer(setup: Parameters<typeof writeRemoteConfig>[1]): Promise<boolean> {
  const nextUrl = remoteAddress(setup);
  const next = syncServerHost(setup.provider, nextUrl);
  // An unparseable URL is rejected by validation when it is written.
  if (!next || !lastFocusedWindow) return true;
  let current: string | undefined;
  try {
    const saved = readRemoteConfig();
    if (saved) current = syncServerHost(saved.provider, remoteAddress(saved));
  } catch {
    current = undefined;
  }
  if (current === next) return true;
  const host = setup.provider === "sheets" ? nextUrl : new URL(nextUrl).host;
  const { response } = await dialog.showMessageBox(originWindow(), {
    type: "question",
    title: "Sync with a new server?",
    message: `Sync your library with ${host}?`,
    detail: "When you choose Sync now, Leaflogue sends your books, passages, and notes to this server and receives changes from it. Continue only if you set this server up yourself.",
    buttons: ["Use this server", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

function describeRemote(): RemoteConfigurationSummary {
  try {
    return summarizeRemoteConfig(readRemoteConfig());
  } catch (error) {
    return {
      configured: false,
      problem: error instanceof Error ? error.message : "Leaflogue could not read its remote configuration.",
    };
  }
}

function describeAi(): AiConfigurationSummary {
  return summarizeAiConfig({ defaultConfigPath: remoteConfigPath() });
}

const MAX_ACTIVE_AI_REQUESTS = 4;
const aiRequests = new Map<string, AbortController>();
const aiDisclosures = new AiDisclosureLedger<ExplainPassageDisclosure>();

interface ExplainTarget {
  readonly bookId: BookId;
  readonly highlightId: HighlightId;
  readonly includeNotes: boolean;
}

/**
 * One way to ask for text whichever provider the reader chose: an API
 * provider over HTTPS, or a signed-in Claude Code or Codex subscription CLI.
 */
/**
 * One policy for every AI conversation: when a request may stray, a short
 * classifier answers first, and an out-of-scope request gets a fixed reply
 * instead of an answer on the reader's account.
 */
async function answerInScope(provider: AiRuntime, signal: AbortSignal, task: {
  readonly scope?: AiTextRequest; readonly outOfScope: string; readonly answer: AiTextRequest; readonly saveable: boolean;
}): Promise<PassageExplanation> {
  if (task.scope) {
    const verdict = await generateText(provider, { ...task.scope, signal });
    if (!companionInScope(verdict.text)) return { providerId: verdict.provider, model: verdict.model, explanation: task.outOfScope, saveable: false };
  }
  const response = await generateText(provider, { ...task.answer, signal });
  return { providerId: response.provider, model: response.model, explanation: parseCompanionAnswer(response.text), saveable: task.saveable };
}

type LocalRuntime = Exclude<AiRuntime, AiRuntimeProvider>;
type LocalRequest = { readonly system: string; readonly prompt: string; readonly signal?: AbortSignal; readonly mcp?: LocalCliMcp; readonly effort?: AiEffort; readonly onThought?: (text: string) => void };
/** The program that answers for each provider that runs on this computer. */
const LOCAL_RUNNERS: { readonly [R in LocalRuntime as R["id"]]: (runtime: R, request: LocalRequest) => Promise<string> } = {
  [CUSTOM_AGENT_PROVIDER_ID]: runCustomAgent,
  [LOCAL_CODEX_PROVIDER_ID]: runLocalCodex,
  [LOCAL_CLAUDE_PROVIDER_ID]: (runtime, request) => {
    const command = locateLocalClaude(runtime.command);
    if (!command) throw new AiFailure("not-found", "Claude Code was not found on this computer. Install it or choose where it is in Settings.");
    return runLocalClaude({ command, model: runtime.model, ...(runtime.configDirectory ? { configDirectory: runtime.configDirectory } : {}) }, request);
  },
};

async function generateText(provider: AiRuntime, request: AiTextRequest & { readonly mcp?: LocalCliMcp; readonly onThought?: (text: string) => void }): Promise<Omit<AiTextResponse, "provider"> & { readonly provider: string }> {
  if (!isLocalRuntime(provider)) return generateAiText(provider, request);
  // Every program on this computer gets the same request: instructions, prompt, a way to stop,
  // and, when the Assistant may use the library, Leaflogue's own MCP server for this answer.
  const effort = effectiveAiEffort(provider.id, provider.model, request.effort, "effort" in provider ? provider.effort : undefined);
  const local = { system: request.system ?? "", prompt: request.prompt, ...(request.signal ? { signal: request.signal } : {}), ...(request.mcp ? { mcp: request.mcp } : {}), ...(effort ? { effort } : {}), ...(request.onThought ? { onThought: request.onThought } : {}) };
  const run = LOCAL_RUNNERS[provider.id] as (runtime: LocalRuntime, request: LocalRequest) => Promise<string>;
  return { provider: provider.id, model: provider.model, text: await run(provider, local) };
}

/** One rule for what runs on this computer: the provider table's. */
function isLocalRuntime(runtime: AiRuntime): runtime is LocalRuntime { return isLocalAiProvider(runtime.id); }

function validateExplainTarget(bookId: unknown, highlightId: unknown, includeNotes: unknown): ExplainTarget {
  if (typeof bookId !== "string" || !isUuid(bookId) || typeof highlightId !== "string" || !isUuid(highlightId) ||
      typeof includeNotes !== "boolean") {
    throw new Error("AI request is invalid");
  }
  return { bookId: bookId as BookId, highlightId: highlightId as HighlightId, includeNotes };
}

function validateExplainRequest(value: unknown): ExplainPassageRequest {
  const input = annotationRecord(value);
  if (Object.keys(input).some((key) => !["requestId", "disclosureId", "followUp"].includes(key)) ||
      typeof input.requestId !== "string" || !isUuid(input.requestId) ||
      typeof input.disclosureId !== "string" || !isUuid(input.disclosureId)) {
    throw new Error("AI request is invalid");
  }
  if (input.followUp === undefined) return { requestId: input.requestId, disclosureId: input.disclosureId };
  const followUp = annotationRecord(input.followUp);
  if (Object.keys(followUp).some((key) => !["question", "history"].includes(key)) ||
      typeof followUp.question !== "string" || !Array.isArray(followUp.history)) {
    throw new Error("AI request is invalid");
  }
  const history = validateChatHistory(followUp.history);
  validateCompanionInput({ prompt: followUp.question, history });
  return { requestId: input.requestId, disclosureId: input.disclosureId, followUp: { question: followUp.question, history } };
}

/**
 * Collect exactly what an explanation would transmit. The renderer supplies
 * only identifiers, so no text can reach a provider that is not already a
 * passage of the reader's own library.
 */
function explainMaterial(request: ExplainTarget): ExplainPassageDisclosure {
  if (!library) throw new Error("Local library unavailable");
  const contents = library.getBookContents(request.bookId);
  if (!contents) {
    // A quote from a film, show, song or game: its work names the medium and who made it.
    const work = library.getWorkContents(request.bookId as WorkId);
    const quote = work?.highlights.find(({ id }) => id === request.highlightId);
    if (!work || !quote) throw new Error("That passage is no longer in your library");
    return explainPassageDisclosure({
      kind: workLabel(work.work).toLocaleLowerCase(),
      passage: quote.text,
      bookTitle: work.work.title,
      authors: work.work.authors,
      ...(work.work.description ? { description: work.work.description } : {}),
      ...(request.includeNotes ? { notes: quote.notes.map(({ markdown }) => markdown) } : {}),
    });
  }
  const highlight = contents.highlights.find(({ id }) => id === request.highlightId);
  if (!highlight) throw new Error("That passage is no longer in your library");
  return explainPassageDisclosure({
    passage: highlight.text,
    bookTitle: contents.book.title,
    authors: contents.book.authors,
    ...(contents.book.series ? { series: contents.book.series } : {}),
    ...(contents.book.seriesNumber ? { seriesNumber: contents.book.seriesNumber } : {}),
    ...(contents.book.publisher ? { publisher: contents.book.publisher } : {}),
    ...(contents.book.description ? { description: contents.book.description } : {}),
    ...(request.includeNotes ? { notes: highlight.notes.map(({ markdown }) => markdown) } : {}),
  });
}

function describeExplainTask(request: ExplainTarget, choice?: AiChoice): AiTaskDisclosure {
  const summary = describeAi();
  if (!summary.enabled) throw new Error("AI features are disabled");
  const connection = chosenAiConnection(summary, choice?.connectionId);
  if (!connection) throw new Error("An AI connection has not been set up");
  const model = choice?.model ?? connection.selectedModel;
  if (!connection.models.includes(model)) throw new Error("Selected AI model is unavailable");
  if (connection.credential === "missing") throw new Error("That AI connection has no key yet");
  const disclosure = explainMaterial(request);
  const disclosureId = aiDisclosures.issue({ connectionId: connection.id, model, material: disclosure });
  return {
    disclosureId,
    connectionId: connection.id,
    connectionLabel: connection.label,
    providerId: connection.provider,
    providerName: aiProviderName(connection.provider),
    model,
    trainsOnFreeTier: aiTrainsOnFreeTier(connection.provider),
    consented: connection.consented,
    bookTitle: disclosure.bookTitle,
    authors: disclosure.authors,
    ...(disclosure.series ? { series: disclosure.series } : {}),
    ...(disclosure.seriesNumber ? { seriesNumber: disclosure.seriesNumber } : {}),
    ...(disclosure.publisher ? { publisher: disclosure.publisher } : {}),
    ...(disclosure.description ? { description: disclosure.description } : {}),
    passage: disclosure.passage,
    notes: disclosure.notes,
  };
}

async function withAiRequest<T>(requestId: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (aiRequests.has(requestId)) throw new Error("That AI request is already running");
  if (aiRequests.size >= MAX_ACTIVE_AI_REQUESTS) throw new Error("Too many AI requests are already running");
  const controller = new AbortController();
  aiRequests.set(requestId, controller);
  // Every failure leaves with its code, so the renderer never guesses from the wording.
  try { return await run(controller.signal); } catch (error) { throw markAiFailure(error); } finally { aiRequests.delete(requestId); }
}

async function explainPassage(request: ExplainPassageRequest): Promise<PassageExplanation> {
  const bound = aiDisclosures.resolve(request.disclosureId);
  const provider = loadAiRuntime({ defaultConfigPath: remoteConfigPath() }, { connectionId: bound.connectionId, model: bound.model });
  return withAiRequest(request.requestId, async signal => {
    if (!request.followUp) {
      const response = await generateText(provider, { ...explainPassageRequest(bound.material), signal });
      return { providerId: response.provider, model: response.model, explanation: parseExplanation(response.text), saveable: true };
    }
    // Follow-ups reuse the web companion's bounded prompts, so both apps hold
    // the same conversation. Only the disclosed passage and book details go out.
    const { kind, passage, bookTitle, authors, series, seriesNumber, publisher, description } = bound.material;
    const input: CompanionInput = {
      primary: { ...(kind ? { kind } : {}), passage, bookTitle, authors, ...(series ? { series } : {}), ...(seriesNumber ? { seriesNumber } : {}), ...(publisher ? { publisher } : {}), ...(description ? { description } : {}) },
      prompt: request.followUp.question,
      history: request.followUp.history,
    };
    return answerInScope(provider, signal, {
      ...(companionNeedsScopeCheck(input) ? { scope: companionScopeRequest(input) } : {}),
      outOfScope: companionOutOfScope(input), answer: companionRequest(input), saveable: true,
    });
  });
}

function activeConfigPath(): string {
  return process.env.LEAFLOGUE_CONFIG_FILE?.trim() || remoteConfigPath();
}

function restartAppearanceWatcher(): void {
  stopAppearanceWatcher?.();
  const configPath = canonicalConfigPath(activeConfigPath());
  stopAppearanceWatcher = createAppearanceWatcher({
    configPath,
    resolveThemePath: () => resolveAppearanceFiles({ defaultConfigPath: remoteConfigPath() }).themePath,
    themesDirectory: join(dirname(configPath), "themes"),
    onChange: reloadAppearance,
  });
}

function readAppearance(): AppearanceConfiguration {
  return loadAppearanceConfig({ defaultConfigPath: remoteConfigPath() });
}

function describeAppearance(): AppearanceConfiguration {
  return appearanceState.describe(readAppearance());
}

function reloadAppearance(): void {
  const transition = appearanceState.reload(readAppearance());
  if (transition.activate) for (const window of windows) applyNativeAppearance(transition.configuration, nativeTheme, window);
  if (lastFocusedWindow && !lastFocusedWindow.webContents.isDestroyed()) {
    broadcast(APPEARANCE_CHANGED_CHANNEL, transition.configuration);
  }
}

async function openExternalLink(value: unknown): Promise<boolean> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const url = validateExternalUrl(value);
  const { response } = await dialog.showMessageBox(originWindow(), {
    type: "question",
    buttons: ["Open link", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: "Open this link in your browser?",
    detail: url.href,
  });
  if (response !== 0) return false;
  await shell.openExternal(url.href);
  return true;
}

async function exportTheme(themeId: unknown): Promise<ThemeExportReceipt | undefined> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const theme = typeof themeId === "string" ? describeAppearance().themes.find(({ id }) => id === themeId) : undefined;
  if (!theme) throw new Error("Theme is unavailable");
  const manifest = exportableThemeManifest(theme);
  const selected = await dialog.showSaveDialog(originWindow(), {
    title: "Export Leaflogue theme",
    buttonLabel: "Export theme",
    defaultPath: `${manifest.id}.json`,
    filters: [{ name: "Leaflogue theme", extensions: ["json"] }],
  });
  if (selected.canceled || !selected.filePath) return undefined;
  const configPath = canonicalConfigPath(activeConfigPath());
  if (normalize(selected.filePath) === normalize(configPath)) throw new Error("Choose a location other than the protected configuration file");
  writeThemeExport(selected.filePath, manifest);
  return { fileName: basename(selected.filePath), themeName: manifest.name };
}

async function exportWidget(id: unknown): Promise<WidgetExportReceipt | undefined> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const widget = typeof id === "string" ? loadDashboardLayouts({ defaultConfigPath: remoteConfigPath() }).widgets?.find((entry) => entry.id === id) : undefined;
  if (!widget) throw new Error("Custom widget is unavailable");
  const selected = await dialog.showSaveDialog(originWindow(), {
    title: "Export widget",
    buttonLabel: "Export widget",
    defaultPath: `${widget.id}${CUSTOM_WIDGET_FILE_EXTENSION}`,
    filters: [{ name: "Leaflogue widget", extensions: ["json"] }],
  });
  if (selected.canceled || !selected.filePath) return undefined;
  const filePath = selected.filePath.toLowerCase().endsWith(".json") ? selected.filePath : `${selected.filePath}${CUSTOM_WIDGET_FILE_EXTENSION}`;
  const configPath = canonicalConfigPath(activeConfigPath());
  if (normalize(filePath) === normalize(configPath)) throw new Error("Choose a location other than the protected configuration file");
  writeCustomWidgetExport(filePath, widget);
  return { fileName: basename(filePath), title: widget.title };
}

async function importWidgets(): Promise<WidgetImportReceipt | undefined> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const selected = await dialog.showOpenDialog(originWindow(), {
    title: "Import widgets",
    buttonLabel: "Import",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Leaflogue widget", extensions: ["json"] }],
  });
  if (selected.canceled || selected.filePaths.length === 0) return undefined;
  return importCustomWidgetFiles(activeConfigPath(), selected.filePaths);
}

async function importTheme(): Promise<AppearanceConfiguration | undefined> {
  if (!lastFocusedWindow) throw new Error("Application window unavailable");
  const selected = await dialog.showOpenDialog(originWindow(), {
    title: "Import a Leaflogue theme",
    buttonLabel: "Import theme",
    properties: ["openFile"],
    filters: [{ name: "Leaflogue theme", extensions: ["json"] }],
  });
  const sourcePath = selected.filePaths[0];
  if (selected.canceled || !sourcePath) return undefined;
  const appearance = importThemeFile(activeConfigPath(), sourcePath);
  appearanceState.save(appearance);
  for (const window of windows) applyNativeAppearance(appearance, nativeTheme, window);
  // Every window wears the same theme, not only the one where it was chosen.
  broadcast(APPEARANCE_CHANGED_CHANNEL, appearance);
  return appearance;
}

function saveAppearance(value: unknown): AppearanceConfiguration {
  const configPath = activeConfigPath();
  const appearance = writeAppearanceConfig(configPath, value as AppearanceSettingsInput);
  appearanceState.save(appearance);
  for (const window of windows) applyNativeAppearance(appearance, nativeTheme, window);
  // Every window wears the same theme, not only the one where it was chosen.
  broadcast(APPEARANCE_CHANGED_CHANNEL, appearance);
  return appearance;
}

async function checkRemote(): Promise<RemoteDatabaseStatus> {
  let config;
  try {
    config = readRemoteConfig();
  } catch {
    return { ...describeRemote(), reachable: false, initialized: false };
  }
  if (!config) {
    return {
      configured: false,
      reachable: false,
      initialized: false,
      problem: "Add a protected config file or LEAFLOGUE_DATABASE_URL first.",
    };
  }
  return { ...summarizeRemoteConfig(config), ...(await checkRemoteConnection(config, { releaseVersion: app.getVersion() })) };
}

async function initializeRemote(): Promise<RemoteDatabaseStatus> {
  if (syncService.isRunning) throw new Error("Wait for synchronization to finish before changing the remote schema");
  let config;
  try {
    config = readRemoteConfig();
  } catch {
    return { ...describeRemote(), reachable: false, initialized: false };
  }
  if (!config) {
    return {
      configured: false,
      reachable: false,
      initialized: false,
      problem: "Add a protected config file or LEAFLOGUE_DATABASE_URL first.",
    };
  }
  return { ...summarizeRemoteConfig(config), ...(await initializeRemoteConnection(config)) };
}
