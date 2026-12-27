import { aiModelName, aiProvider, aiProviderName as providerName, aiTrainsOnFreeTier, isLocalAiProvider, LOCAL_CLAUDE_PROVIDER_ID, type AiConnectionField } from "@leaflogue/ai";
import { chosenAiConnection, CONVEX_MUTATION_CONTRACT_VERSION, IMPORT_PROVIDER_NAMES, type BackgroundSettings, type ConnectedReader, type ReaderApproval, CONVEX_SCHEMA_VERSION, DEFAULT_ASSISTANT_ACCESS, describeRemoteProvider, isRemoteProviderId, LIBRARY_BEING_READ, REMOTE_PROVIDER_IDS, remoteSetupInput, WORK_MEDIA, type RemoteProviderId, type RestoreReceipt, type SyncBackendUpdate } from "@leaflogue/contracts";
import { getWorkAdapter } from "@leaflogue/domain";
import { AiChoicePicker, aiConnectionName, saveAiChoice } from "./AiChoicePicker";

import { Select, SelectItem } from "@leaflogue/ui";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { ArchiveRestore, Check, Download, FolderOpen, LogOut, Network, Palette, RefreshCw, Save, Sparkles, Upload, UserRound, Usb } from "../components/icons";
import { BUILT_IN_THEMES, themeAccents } from "@leaflogue/appearance";
import { Icon, type IconName } from "@leaflogue/ui";
import type {
  AiChoice,
  AiConfigurationSummary,
  AiConnectionSummary,
  AiProviderOption,
  LocalClaudeStatus,
  McpConfiguration,
  AppearanceConfiguration,
  AppearanceMode,
  ArtworkStrength,
  RemoteConfigurationSummary,
  ThemeDefinition,
  RemoteDatabaseStatus,
  SystemCapabilities,
  UpdateStatus,
  UpdateChannelName,
  UpdateSettings,
} from "@leaflogue/contracts";
import { activateAppearance } from "../appearance";
import { useDesktop, useHost } from "../host";
import { isMac } from "../shortcuts/keys";
import { setNavigationBlocker } from "../router";
import { focusSetting, SETTINGS, settingAnchor, settingRequests, settingsSections, type SettingRequest, type SettingsSectionId } from "../palette/settings-index";
import { APPEARANCE_SAVED_EVENT } from "../palette/actions";
import { describeSyncProgress, describeSyncResult, describeSyncStatus, useSyncStatus } from "../sync-status";
import { useConfirm } from "./Confirm";
import { ExportLibrary } from "./Library";
import { ShortcutSettings } from "./ShortcutSettings";
import { LibrarySettings } from "./LibrarySettings";
import { countOf, InlineError, Loading } from "./shared";
import styles from "./settings.module.css";
import { ipcErrorMessage } from "../ipc-error";

/** Stands in for a saved secret, which the interface never receives. */
const SAVED_SECRET = "•••••••••••••••• Saved — leave blank to keep";

function credentialLabel(credential: AiConnectionSummary["credential"] | undefined): string {
  if (credential === "saved") return "saved in protected config";
  if (credential === "environment") return "provided by environment";
  if (credential === "local") return "uses your subscription sign-in";
  return "not configured";
}

const SECTION_ICONS: Readonly<Record<SettingsSectionId, IconName>> = {
  "settings-appearance": "palette",
  "settings-shortcuts": "keyboard",
  "settings-library": "library",
  "settings-imports": "import",
  "settings-sync": "cloud",
  "settings-account": "profile",
  "settings-mcp": "threads",
  "settings-ai": "explain",
  "settings-data": "database",
};

/**
 * Settings, laid over whatever page is open: its sections listed on the
 * left, the chosen one on the right. Every section stays mounted while
 * another is shown, so a half-filled form survives a look elsewhere.
 */
/** Whether the windows open at quit come back at the next launch. Saved by the main process, which reopens them. */
function WindowRestoreSetting() {
  const [restore, setRestore] = useState<boolean>();
  const [error, setError] = useState("");
  useEffect(() => { void window.leaflogue.windows!.restoration().then(setRestore).catch(() => setError("This setting could not be read.")); }, []);
  return <div className={styles.row}>
    <div><label htmlFor="settings-window-restore">Restore windows after restart</label><small className="ui-sub">Reopen the windows you had open, where you left them, the next time Leaflogue starts.</small>{error && <small role="alert" className="ll-inline-error">{error}</small>}</div>
    <span className={styles.rowSwitch}><input id="settings-window-restore" type="checkbox" role="switch" {...settingAnchor("window-restore")} checked={restore ?? false} disabled={restore === undefined} onChange={(event) => { setError(""); void window.leaflogue.windows!.restoration(event.target.checked).then(setRestore).catch(() => setError("This setting could not be saved.")); }} /></span>
  </div>;
}

export function SettingsPage({ capabilities, onLibraryReplaced, onConfigLocationChanged, onClose }: {
  readonly capabilities?: SystemCapabilities;
  readonly onLibraryReplaced: () => void;
  readonly onConfigLocationChanged: () => void;
  /** Close the overlay and return to the page beneath. */
  readonly onClose: () => void;
}) {
  const host = useHost();
  const desktop = host.kind === "desktop";
  const sections = settingsSections(host);
  const [section, setSection] = useState<SettingsSectionId>(sections[0]!.id);
  const [aiDirty, setAiDirty] = useState(false);
  const [remoteDirty, setRemoteDirty] = useState(false);
  const dirty = aiDirty || remoteDirty;
  const dialog = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dirty) return;
    const message = "Leave Settings? Your unsaved changes will be discarded.";
    const clearBlocker = setNavigationBlocker(() => window.confirm(message));
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      clearBlocker();
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty]);
  useEffect(() => {
    const element = dialog.current;
    // On a phone Settings is a page among the others: the tab bar stays above it and in reach.
    // Elsewhere it is a modal window over the page.
    const phone = window.matchMedia?.("(max-width: 640px)").matches ?? false;
    if (element && !element.open) { if (phone) element.show?.(); else element.showModal?.(); }
    // Start at the settings themselves, not on a ringed section button.
    pane.current?.focus({ preventScroll: true });
    return () => { if (element?.open) element.close(); };
  }, []);
  // A section shown alone needs no disclosure of its own: open each one, and keep it open.
  useEffect(() => {
    pane.current?.querySelectorAll<HTMLDetailsElement>(`details.${styles.section}`).forEach((details) => { details.open = true; });
  });
  // The palette asks for a control by name: show its section, then bring it into view and focus it.
  const [request, setRequest] = useState<SettingRequest>();
  settingRequests.useReceiver((next) => {
    const target = SETTINGS.find(({ id }) => id === next.id)?.section;
    if (target) setSection(target);
    setRequest(next);
  });
  useEffect(() => {
    if (!request) return;
    return focusSetting(request);
  }, [request]);
  const current = sections.find(({ id }) => id === section) ?? sections[0]!;
  const hide = (id: SettingsSectionId) => id !== current.id;
  return (
    <dialog
      ref={dialog}
      className={styles.overlay}
      aria-labelledby="settings-title"
      data-settings-overlay=""
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      // A dialog opened without a modal sends no cancel on Escape; close it the same way.
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && !event.currentTarget.matches(":modal")) { event.preventDefault(); onClose(); } }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className={styles.frame}>
        <nav className={styles.nav} aria-label="Settings sections">
          <h1 id="settings-title" className={styles.navTitle}>Settings</h1>
          {sections.map(({ id, label }) => (
            <button key={id} type="button" className={styles.navItem} aria-current={id === current.id ? "page" : undefined} onClick={() => { setSection(id); pane.current?.scrollTo?.({ top: 0 }); }}>
              <Icon name={SECTION_ICONS[id]} size={16} />
              <span>{label}</span>
            </button>
          ))}
          <p className={styles.navNote}>{desktop ? "Saved to your config file on this computer. You can also edit it by hand." : "Saved with your library, wherever you sign in."}</p>
        </nav>
        <div className={styles.main}>
          <header className={styles.head}>
            <nav className="ui-crumbs" aria-label="Breadcrumb"><span>Settings</span><span aria-hidden="true">/</span><span aria-current="page">{current.label}</span></nav>
            <button type="button" className="ll-icon-button" aria-label="Close settings" title="Close settings (Esc)" onClick={onClose}><Icon name="close" size={17} /></button>
          </header>
          <div
            ref={pane}
            tabIndex={-1}
            className={styles.pane}
            // A section's own heading no longer folds it away.
            onClickCapture={(event) => { if ((event.target as Element).closest(`summary.${styles.sectionHeading}`)) event.preventDefault(); }}
          >
            <div hidden={hide("settings-appearance")}><AppearancePanel configFile={capabilities?.storagePaths.configFile} /></div>
            {desktop && <div hidden={hide("settings-shortcuts")}><ShortcutSettings /></div>}
            <div hidden={hide("settings-library")}><LibrarySettings desktop={desktop} /></div>
            <div hidden={hide("settings-imports")}><AutomaticImportPanel /></div>
            {desktop
              ? <div id="settings-sync" hidden={hide("settings-sync")}><RemoteSection onConfigLocationChanged={onConfigLocationChanged} onDirtyChange={setRemoteDirty} /></div>
              : <div hidden={hide("settings-account")}><AccountPanel /></div>}
            {desktop && <div hidden={hide("settings-mcp")}><McpPanel /></div>}
            <div id="settings-ai" hidden={hide("settings-ai")}><AiSection onDirtyChange={setAiDirty} /></div>
            {desktop && (
              <section id="settings-data" hidden={hide("settings-data")} className={`ui-panel ${styles.dataPanel}`} aria-labelledby="settings-data-title">
                <div className="ui-panel-head"><h2 id="settings-data-title" className="ui-label">Backups and your data</h2></div>
                <div className={styles.grid}>
                  <BackupPanel onLibraryReplaced={onLibraryReplaced} />
                  <section className={styles.panel}><Download size={20} aria-hidden="true" /><div {...settingAnchor("export")}><h2>Your data</h2><ExportLibrary /></div></section>
                  {capabilities && <UpdatesPanel currentVersion={capabilities.appVersion} />}
                </div>
                {capabilities && (
                  <details className={`ll-disclosure ${styles.storage}`} {...settingAnchor("storage-locations")}>
                    <summary>Storage locations</summary>
                    <dl>
                      <div><dt>Config</dt><dd><code>{capabilities.storagePaths.configFile}</code></dd></div>
                      <div><dt>Library</dt><dd><code>{capabilities.storagePaths.libraryFile}</code></dd></div>
                      <div><dt>Cache</dt><dd><code>{capabilities.storagePaths.cacheDirectory}</code></dd></div>
                      <div><dt>State</dt><dd><code>{capabilities.storagePaths.stateDirectory}</code></dd></div>
                    </dl>
                  </details>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** The web app's signed-in account, and the way out of it. */
function AccountPanel() {
  const host = useHost();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const account = host.kind === "web" ? host.account : undefined;
  const deployment = host.kind === "web" && host.deployment ? new URL(host.deployment).host : undefined;
  const session = window.leaflogue.session;
  return (
    <section id="settings-account" className={`ui-panel ${styles.account}`} aria-labelledby="settings-account-title">
      <div className="ui-panel-head"><h2 id="settings-account-title" className="ui-label"><UserRound size={13} aria-hidden="true" /> Account</h2></div>
      <div className={styles.row}>
        <div>
          <span>{account ? `Signed in as ${account}.` : "Signed in."}</span>
          {deployment && <span className="ui-sub">Your library is on {deployment}.</span>}
        </div>
        <div className={styles.inline}>
          <button type="button" {...settingAnchor("sign-out")} className="ll-button-secondary" disabled={pending || !session} onClick={async () => {
            setPending(true); setMessage("");
            try { await session?.signOut(); }
            catch { setMessage("Leaflogue could not sign you out. Try again."); setPending(false); }
          }}><LogOut size={15} aria-hidden="true" />{pending ? "Signing out…" : "Sign out"}</button>
          {session?.changeDeployment && (
            <button type="button" {...settingAnchor("change-deployment")} className="ll-button-secondary" disabled={pending} onClick={async () => {
              setPending(true); setMessage("");
              try { await session.changeDeployment?.(); }
              catch { setMessage("Leaflogue could not sign you out. Try again."); setPending(false); }
            }}>Use a different deployment</button>
          )}
        </div>
      </div>
      {message && <div className={styles.row}><p className="ll-inline-error" role="alert">{message}</p></div>}
    </section>
  );
}

const BUILT_IN_IDS: ReadonlySet<string> = new Set(BUILT_IN_THEMES.map(({ id }) => id));
/**
 * The accents the chosen theme offers, as swatches in the mode on show. The
 * theme's own comes first and is saved as "default", so another theme then
 * opens in its own accent; any other choice carries across themes that offer it.
 */
function AccentChoice({ appearance, disabled, onChoose }: { readonly appearance: AppearanceConfiguration; readonly disabled: boolean; readonly onChoose: (accent: string) => void }) {
  const accents = themeAccents(appearance.themes.find(({ id }) => id === appearance.themeId));
  if (!accents.length) return null;
  const mode = document.documentElement.dataset.appearance === "dark" ? "dark" : "light";
  const current = accents.find(({ id }) => id === appearance.accent) ?? accents[0]!;
  return (
    <div className={styles.row} role="radiogroup" aria-labelledby="settings-accent" {...settingAnchor("accent")}>
      <div><span id="settings-accent">Accent</span></div>
      <div className={styles.accents}>
        {accents.map((accent, index) => (
          <label key={accent.id} className={styles.accent} title={accent.name}>
            <input type="radio" name="Accent" value={accent.id} disabled={disabled} checked={current.id === accent.id} aria-label={`${accent.name}${index === 0 ? " (theme default)" : ""}`} onChange={() => onChoose(index === 0 ? "default" : accent.id)} />
            <span aria-hidden="true" style={{ background: accent[mode] }} />
          </label>
        ))}
        <span className="ui-sub">{current.name}{current.id === accents[0]!.id ? " · theme default" : ""}</span>
      </div>
    </div>
  );
}

const ARTWORK_OPTIONS: readonly { readonly value: ArtworkStrength; readonly title: string; readonly body: string }[] = [
  { value: "subtle", title: "Subtle", body: "A soft wash of the artwork behind the top of the page. Quiet enough for long sessions." },
  { value: "immersive", title: "Immersive", body: "The artwork fills the top of the window, and the bar and sidebar turn see-through." },
];

/** A theme as two small swatches, dark beside light, drawn in its own colours. */
function ThemeSwatch({ theme }: { readonly theme: ThemeDefinition }) {
  return (
    <span className={styles.swatch} aria-hidden="true">
      {(["dark", "light"] as const).map((mode) => (
        <span key={mode} style={{ background: theme[mode].paper }}>
          <i style={{ background: theme[mode].ink, width: "58%" }} />
          <i style={{ background: theme[mode].chart ?? theme[mode].pen, width: "38%" }} />
          <i style={{ background: theme[mode].highlighter, width: "24%" }} />
          <b style={{ background: theme[mode].ruled, borderColor: theme[mode].controlBorder }} />
        </span>
      ))}
    </span>
  );
}

/** The appearance problem split into the reasons the theme folder's files were skipped, and anything else. */
function splitProblems(problem: string | undefined): { readonly skipped: readonly string[]; readonly other: readonly string[] } {
  const parts = problem ? problem.split("; ") : [];
  return {
    skipped: parts.filter((part) => part.startsWith("Skipped ") || part.startsWith("Only the first ")),
    other: parts.filter((part) => !part.startsWith("Skipped ") && !part.startsWith("Only the first ")),
  };
}

function AppearancePanel({ configFile }: { readonly configFile?: string }) {
  const desktop = useDesktop();
  const [appearance, setAppearance] = useState<AppearanceConfiguration | null>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    window.leaflogue.appearance.describe().then((result) => {
      if (!active) return;
      setAppearance(result);
      setMessage(result.problem ?? "");
    }, () => {
      if (!active) return;
      setAppearance(null);
      setMessage("Leaflogue could not read the appearance configuration. The current safe theme was kept.");
    });
    const stop = window.leaflogue.appearance.onChanged((result) => {
      setAppearance(result);
      setMessage(result.problem ?? "Appearance reloaded from the protected configuration.");
    });
    // A theme or mode chosen from the palette while Settings is open.
    const saved = (event: Event) => setAppearance((event as CustomEvent<AppearanceConfiguration>).detail);
    window.addEventListener(APPEARANCE_SAVED_EVENT, saved);
    return () => { active = false; stop(); window.removeEventListener(APPEARANCE_SAVED_EVENT, saved); };
  }, []);

  async function save(themeId: string, mode: AppearanceMode, choice: { readonly artwork?: ArtworkStrength; readonly accent?: string; readonly frosted?: boolean; readonly reduceMotion?: boolean } = {}) {
    setPending(true);
    setMessage("");
    try {
      const result = await window.leaflogue.appearance.save({ themeId, mode, ...choice });
      setAppearance(result);
      activateAppearance(result);
      setMessage(desktop ? "Appearance saved to the protected configuration file." : "Appearance saved.");
    } catch {
      setMessage("Leaflogue could not save that appearance. The current theme was kept.");
    } finally {
      setPending(false);
    }
  }

  async function transfer(action: "import" | "export") {
    if (!appearance) return;
    setPending(true);
    setMessage("");
    try {
      if (action === "export") {
        const receipt = await window.leaflogue.appearance.exportTheme(appearance.themeId);
        if (receipt) setMessage(`Exported ${receipt.themeName} to ${receipt.fileName}.`);
      } else {
        const result = await window.leaflogue.appearance.importTheme();
        if (result) {
          setAppearance(result);
          activateAppearance(result);
          const name = result.themes.find(({ id }) => id === result.themeId)?.name ?? "the theme";
          setMessage(result.problem ?? `Imported ${name} and made it your theme.`);
        }
      }
    } catch {
      setMessage(action === "export"
        ? "Leaflogue could not export that theme. No file was written."
        : "That theme could not be imported. It must be a complete Leaflogue theme with readable contrast. Your current theme was kept.");
    } finally {
      setPending(false);
    }
  }

  const problems = splitProblems(appearance?.problem);
  const themesFolder = configFile ? configFile.replace(/[^/\\]+$/u, "themes") : "the themes folder beside your config file";
  const fromFolder = appearance?.themes.filter(({ id }) => !BUILT_IN_IDS.has(id)).length ?? 0;
  async function openFolder() {
    try {
      await window.leaflogue.appearance.openThemesFolder();
    } catch {
      setMessage("Leaflogue could not open the themes folder.");
    }
  }
  return (
    <section id="settings-appearance" className={`ui-panel ${styles.appearance}`} aria-labelledby="settings-appearance-title">
      <div className="ui-panel-head">
        <h2 id="settings-appearance-title" className="ui-label"><Palette size={13} aria-hidden="true" /> Appearance</h2>
      </div>
      {appearance === undefined ? (
        <div className={styles.row}><Loading>Reading appearance…</Loading></div>
      ) : appearance === null ? (
        <div className={styles.row}><p role="alert" className="ll-inline-error">{message}</p></div>
      ) : (
        <>
          <div className={styles.row}>
            <div><label htmlFor="settings-mode">Mode</label></div>
            <Select id="settings-mode" {...settingAnchor("appearance-mode")} className="ll-field" aria-label="Appearance mode" value={appearance.mode} disabled={pending} onValueChange={(value) => void save(appearance.themeId, value as AppearanceMode)}>
              <SelectItem value="system">Follow this device</SelectItem>
              <SelectItem value="light">Light</SelectItem>
              <SelectItem value="dark">Dark</SelectItem>
            </Select>
          </div>
          <AccentChoice appearance={appearance} disabled={pending} onChoose={(accent) => void save(appearance.themeId, appearance.mode, { accent })} />
          <div className={styles.row}>
            <div><label htmlFor="settings-frosted">Frosted bars</label><small className="ui-sub">The header and sidebar let the artwork and page show through, softly blurred. Off, they sit on the theme’s solid colours.</small></div>
            <span className={styles.rowSwitch}><input id="settings-frosted" type="checkbox" role="switch" {...settingAnchor("frosted")} checked={appearance.frosted} disabled={pending} onChange={(event) => void save(appearance.themeId, appearance.mode, { frosted: event.target.checked })} /></span>
          </div>
          <div className={styles.row}>
            <div><label htmlFor="settings-reduce-motion">Reduce motion</label><small className="ui-sub">Pages, dialogs and menus appear without animating. Leaflogue already does this when your system asks for less motion.</small></div>
            <span className={styles.rowSwitch}><input id="settings-reduce-motion" type="checkbox" role="switch" {...settingAnchor("reduce-motion")} checked={appearance.reduceMotion} disabled={pending} onChange={(event) => void save(appearance.themeId, appearance.mode, { reduceMotion: event.target.checked })} /></span>
          </div>
          {window.leaflogue.windows && <WindowRestoreSetting />}
          <fieldset className={styles.artwork} disabled={pending} {...settingAnchor("artwork")}>
            <legend className="ui-label">Artwork <span className={styles.legendNote}>how much a cover or poster colours the page around it</span></legend>
            <div className={styles.artworkOptions}>
              {ARTWORK_OPTIONS.map(({ value, title, body }) => (
                <label key={value} className={styles.artworkOption} data-option={value} data-current={appearance.artwork === value ? "" : undefined}>
                  <input type="radio" name="Artwork" value={value} checked={appearance.artwork === value} onChange={() => void save(appearance.themeId, appearance.mode, { artwork: value })} />
                  <span className={styles.artworkPreview} aria-hidden="true"><span /><span /><span /></span>
                  <span><span>{appearance.artwork === value && <Check size={14} className={styles.check} aria-hidden="true" />}<strong>{title}</strong>{value === "subtle" && <span className={styles.default}>Default</span>}</span><small>{body}</small></span>
                </label>
              ))}
            </div>
            <p className="ui-sub">If your system asks for reduced transparency, the artwork becomes a plain tinted band. Highlight colours never change.</p>
          </fieldset>
          {desktop && (
          <div className={styles.row}>
            <div>
              <span>Themes folder</span>
              <span className="ui-sub">Put a theme&apos;s .json file here and it appears below straight away.</span>
            </div>
            <div className={styles.inline}>
              <code className={styles.path}>{themesFolder}</code>
              <button type="button" {...settingAnchor("themes-folder")} className="ll-button-secondary" onClick={() => void openFolder()}><FolderOpen size={15} aria-hidden="true" />Open folder</button>
            </div>
          </div>
          )}
          <fieldset className={styles.themes} disabled={pending} {...settingAnchor("theme")}>
            <legend className="ui-label">Theme <span className={styles.legendNote}>{desktop ? `${countOf(appearance.themes.length, "theme")} · ${BUILT_IN_IDS.size} built in, ${fromFolder} from your folder · watching for changes` : countOf(appearance.themes.length, "theme")}</span></legend>
            <div className={styles.themeGrid}>
              {appearance.themes.map((theme) => {
                const current = theme.id === appearance.themeId;
                return (
                  <label key={theme.id} className={styles.themeCard} data-current={current ? "" : undefined}>
                    <input type="radio" name="Theme" aria-label={theme.name} value={theme.id} checked={current} onChange={() => void save(theme.id, appearance.mode)} />
                    <ThemeSwatch theme={theme} />
                    <span className={styles.themeName}>
                      <strong>{theme.name}</strong>
                      {current && <span className="ui-chip" data-tone="accent">In use</span>}
                    </span>
                    <span className="ui-sub">{BUILT_IN_IDS.has(theme.id) ? "Built in" : "From your folder"}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {problems.skipped.length > 0 && (
            <div className={styles.skipped} role="alert">
              <span className="ui-chip" data-tone="mark">Skipped</span>
              <ul>{problems.skipped.map((line) => <li key={line}>{line.replace(/^Skipped /u, "")}</li>)}</ul>
              <p className="ui-sub">Theme files must be private to you (<code>chmod 600</code>), under 32 KB, not a link, and readable in both light and dark.</p>
            </div>
          )}
          {desktop && <div className={styles.row}>
            <div>
              <span>Share a theme</span>
              <span className="ui-sub">Save the theme in use as a file, or bring one in from another computer.</span>
            </div>
            <div className={styles.inline}>
              <button type="button" {...settingAnchor("theme-import")} className="ll-button-secondary" disabled={pending} onClick={() => void transfer("import")}><Upload size={15} aria-hidden="true" />Import theme</button>
              <button type="button" {...settingAnchor("theme-export")} className="ll-button-secondary" disabled={pending} onClick={() => void transfer("export")}><Download size={15} aria-hidden="true" />Export theme</button>
            </div>
          </div>}
        </>
      )}
      {appearance && problems.other.length > 0 && (
        <div className={styles.row}><p className="ll-inline-error" role="alert">{problems.other.join(" ")}</p></div>
      )}
      {appearance && message && message !== appearance.problem && (
        <div className={styles.row}><p className={styles.status} role="status">{message}</p></div>
      )}
    </section>
  );
}

// Checked against the backup code: a backup is a copy of the library database.
// Reader state lives beside it (<library>.epubs/, <library>.calibre.json), and
// reader display settings and app settings live outside the database.
const BACKUP_KEEPS = "your books, films, shows, music and games, quotes, reflections, tags, collections, threads, and history";

/** "2 books, 1 film and 3 songs": every medium the restored library holds, not only its books. */
function restoredSummary(result: RestoreReceipt): string {
  const parts = [
    ...(result.booksRestored || !result.worksRestored ? [countOf(result.booksRestored, "book")] : []),
    ...WORK_MEDIA.flatMap((medium) => {
      const count = medium === "book" ? 0 : result.worksRestored?.[medium] ?? 0;
      return count ? [countOf(count, getWorkAdapter(medium).label.toLocaleLowerCase())] : [];
    }),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? countOf(0, "book");
}
const BACKUP_LEAVES_OUT = "book files, links to files and Calibre, reading positions, bookmarks, and reader settings";

/**
 * Readers approved for automatic import, and a way to stop each, in a
 * section of their own. A browser that can't connect drives is told where
 * automatic import works instead.
 */
function AutomaticImportPanel() {
  const desktop = useHost().kind === "desktop";
  const { listApprovals, removeApproval } = window.leaflogue.imports;
  const [approvals, setApprovals] = useState<readonly ReaderApproval[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!listApprovals) return;
    let active = true;
    listApprovals().then((list) => { if (active) setApprovals(list); }, () => { if (active) setError("Leaflogue couldn't list the readers that import automatically."); });
    return () => { active = false; };
  }, [listApprovals]);
  return (
    <section id="settings-imports" className={`ui-panel ${styles.imports}`} aria-labelledby="settings-imports-title">
      <div className="ui-panel-head"><h2 id="settings-imports-title" className="ui-label"><Usb size={13} aria-hidden="true" /> Automatic import</h2></div>
      <div className={styles.readers} {...settingAnchor("auto-import")}>
        {listApprovals && removeApproval
          ? <ApprovedReaders approvals={approvals} setApprovals={setApprovals} error={error} setError={setError} />
          : !desktop && <p className="ui-sub">This browser can't keep an e-reader's drive connected. In Chrome or Edge, connect your Kobo, Kindle, PocketBook, Tolino or KOReader drive, or a folder of Boox exports, on the Import page to import from it automatically.</p>}
        <InlineError>{error}</InlineError>
      </div>
      {desktop && <BackgroundSettingsRows />}
      {/* Forgetting a drive or folder also stops it importing automatically. */}
      <RememberedDrives desktop={desktop} onForgotten={(id) => setApprovals((current) => current?.filter(({ readerId }) => readerId !== id))} />
    </section>
  );
}

const REMEMBERED_TEXT = {
  web: {
    anchor: "remembered-drives", title: "Drives this browser remembers", listError: "Leaflogue couldn't list the drives this browser remembers.",
    empty: "None yet. Connect a reader's drive or a folder of Boox exports on the Import page.",
    intro: "Forgetting one stops it importing automatically. Connect it again on the Import page whenever you like.",
  },
  desktop: {
    anchor: "watched-folders", title: "Watched Boox folders", listError: "Leaflogue couldn't list the folders it watches.",
    empty: "None yet. Choose Watch a Boox folder on the Import page to import new exports from a folder by themselves.",
    intro: "Forgetting one stops it importing. Its highlights stay in your library.",
  },
} as const;

/** The drives this browser remembers (web) or the Boox folders being watched (desktop), and a way to forget each. */
function RememberedDrives({ desktop, onForgotten }: { readonly desktop: boolean; readonly onForgotten: (id: string) => void }) {
  const text = REMEMBERED_TEXT[desktop ? "desktop" : "web"];
  const { listRememberedReaders, forgetReader } = window.leaflogue.imports;
  const [drives, setDrives] = useState<readonly ConnectedReader[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!listRememberedReaders) return;
    let active = true;
    listRememberedReaders().then((list) => { if (active) setDrives(list); }, () => { if (active) setError(text.listError); });
    return () => { active = false; };
  }, [listRememberedReaders, text]);
  if (!listRememberedReaders || !forgetReader) return null;
  const named = (drive: ConnectedReader) => drive.kind === "koreader" ? `KOReader on ${drive.label}` : drive.label;
  return (
    <div className={styles.readers} {...settingAnchor(text.anchor)}>
      <h3>{text.title}</h3>
      {drives === undefined ? (!error && <Loading>{desktop ? "Loading folders…" : "Loading drives…"}</Loading>) : drives.length === 0 ? (
        <p className="ui-sub">{text.empty}</p>
      ) : (<>
      <p className="ui-sub">{text.intro}</p>
      <ul className={styles.approvals} aria-label={text.title}>
        {drives.map((drive) => (
          <li key={drive.id}>
            <div><strong>{named(drive)}</strong><span className="ui-sub">{IMPORT_PROVIDER_NAMES[drive.kind]}</span></div>
            <button type="button" className="ll-button-secondary" aria-label={`Forget ${named(drive)}`} onClick={async () => {
              setError("");
              try {
                await forgetReader(drive.id);
                setDrives((current) => current?.filter(({ id }) => id !== drive.id));
                onForgotten(drive.id);
              } catch { setError(`Leaflogue couldn't forget ${named(drive)}.`); }
            }}>Forget</button>
          </li>
        ))}
      </ul>
      </>)}
      <InlineError>{error}</InlineError>
    </div>
  );
}

/** Desktop: keep importing with no window open, and from when you log in. Both start off. */
function BackgroundSettingsRows() {
  const background = window.leaflogue.windows?.background;
  const [settings, setSettings] = useState<BackgroundSettings>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!background) return;
    let active = true;
    background().then((current) => { if (active) setSettings(current); }, () => { if (active) setError("These settings could not be read."); });
    return () => { active = false; };
  }, [background]);
  if (!background) return null;
  const place = isMac() ? "menu bar" : "tray";
  // The switch moves at once and moves back if the change can't be saved.
  const change = (patch: Partial<Record<keyof BackgroundSettings, boolean>>) => {
    setError("");
    const before = settings;
    setSettings((current) => current && { ...current, ...patch });
    background(patch).then(setSettings, () => { setSettings(before); setError("This setting could not be saved."); });
  };
  return (
    <div className={styles.background}>
      <div className={styles.row}>
        <div><label htmlFor="settings-keep-running">Keep running in the {place}</label><small className="ui-sub">When you close Leaflogue's windows, it stays in the {place} and keeps importing from approved readers. Quit it from there.</small></div>
        <span className={styles.rowSwitch}><input id="settings-keep-running" type="checkbox" role="switch" {...settingAnchor("keep-running")} checked={settings?.keepRunning ?? false} disabled={!settings} onChange={(event) => change({ keepRunning: event.target.checked })} /></span>
      </div>
      {settings?.openAtLogin !== undefined && (
        <div className={styles.row}>
          <div><label htmlFor="settings-open-at-login">Open in the background when you log in</label><small className="ui-sub">Leaflogue starts in the {place}, without a window, so readers import from the moment you plug them in.</small></div>
          <span className={styles.rowSwitch}><input id="settings-open-at-login" type="checkbox" role="switch" {...settingAnchor("open-at-login")} checked={settings.openAtLogin} onChange={(event) => change({ openAtLogin: event.target.checked })} /></span>
        </div>
      )}
      <InlineError>{error}</InlineError>
    </div>
  );
}

function ApprovedReaders({ approvals, setApprovals, error, setError }: {
  readonly approvals: readonly ReaderApproval[] | undefined;
  readonly setApprovals: (update: (current: readonly ReaderApproval[] | undefined) => readonly ReaderApproval[] | undefined) => void;
  readonly error: string;
  readonly setError: (error: string) => void;
}) {
  const { removeApproval } = window.leaflogue.imports;
  return (
    <>
      <p className="ui-sub">When an approved reader is connected while Leaflogue is open, its new highlights are imported. Approve a reader on the Import page, after importing from it.</p>
      {approvals === undefined ? (!error && <Loading>Loading readers…</Loading>) : approvals.length === 0 ? (
        <p className="ui-sub">No readers import automatically.</p>
      ) : (
        <ul className={styles.approvals} aria-label="Readers that import automatically">
          {approvals.map((approval) => (
            <li key={approval.readerId}>
              <div>
                <strong>{approval.label}</strong>
                <span className="ui-sub">
                  {IMPORT_PROVIDER_NAMES[approval.kind]}{approval.sourceName ? ` · into ${approval.sourceName}` : " · its source is no longer in this library"}
                  {approval.lastImportedAt ? ` · last imported ${new Date(approval.lastImportedAt).toLocaleString()}` : ""}
                </span>
              </div>
              <button type="button" className="ll-button-secondary" aria-label={`Stop importing from ${approval.label} automatically`} onClick={async () => {
                setError("");
                try {
                  await removeApproval?.(approval.readerId);
                  setApprovals((current) => current?.filter(({ readerId }) => readerId !== approval.readerId));
                } catch { setError("That reader could not be removed."); }
              }}>Stop</button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function BackupPanel({ onLibraryReplaced }: { readonly onLibraryReplaced: () => void }) {
  const [confirm, confirmDialog] = useConfirm();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return (
    <section className={styles.panel}>
      <ArchiveRestore size={20} aria-hidden="true" />
      <div>
        <h2>Backups</h2>
        <dl className={styles.backupScope} aria-label="What a backup holds">
          <dt>Included</dt>
          <dd>Books, films, shows, music and games with their details and links, quotes, reflections, tags, collections, threads, and history, which your statistics are built from.</dd>
          <dt>Not included</dt>
          <dd>The book files themselves, links to book files and your Calibre library, reading positions, bookmarks, reader display settings, and app settings or saved keys. Keep your book files safe separately.</dd>
        </dl>
        <div className={styles.buttons}>
          <button {...settingAnchor("backup-create")} className="ll-button-secondary" disabled={pending} onClick={async () => {
            setPending(true); setMessage(""); setError("");
            try {
              const result = await window.leaflogue.backups.create();
              if (result) setMessage(`Backup saved as ${result.fileName}. It has ${BACKUP_KEEPS}, but not ${BACKUP_LEAVES_OUT}.`);
            } catch { setError("Leaflogue could not create that backup."); }
            finally { setPending(false); }
          }}><Save size={16} aria-hidden="true" />Create backup</button>
          <button {...settingAnchor("backup-restore")} className="ll-button-secondary" disabled={pending} onClick={async () => {
            if (!await confirm({ title: "Restore this backup?", message: "This replaces your local library with the selected backup. Leaflogue validates it first and keeps the current library if validation fails. Book files, file and Calibre links, reading positions, bookmarks, and reader settings aren't in backups, so they stay as they are on this computer.", confirmLabel: "Choose backup", destructive: true })) return;
            setPending(true); setMessage(""); setError("");
            try {
              const result = await window.leaflogue.backups.restore();
              if (result) {
                setMessage(`Restored ${restoredSummary(result)} from ${result.fileName}. ${BACKUP_LEAVES_OUT[0]!.toLocaleUpperCase()}${BACKUP_LEAVES_OUT.slice(1)} aren't in backups, so they stay as they were on this computer.`);
                onLibraryReplaced();
              }
            } catch (caught) {
              setError(ipcErrorMessage(caught) === LIBRARY_BEING_READ ? LIBRARY_BEING_READ : "That backup could not be restored. Your current library was kept.");
            }
            finally { setPending(false); }
          }}><ArchiveRestore size={16} aria-hidden="true" />Restore backup</button>
        </div>
        <p role="status" className={styles.status}>{message}</p>
        <InlineError>{error}</InlineError>
        {confirmDialog}
      </div>
    </section>
  );
}

const RELEASES_URL = "https://github.com/Ka1Thakkar/leaflogue/releases";

const CHANNEL_NAMES: Readonly<Record<UpdateChannelName, string>> = { stable: "stable", beta: "beta" };

function updateMessage(status: UpdateStatus, channel: UpdateChannelName): string {
  switch (status.state) {
    case "up-to-date": return `Leaflogue ${status.currentVersion} is the latest version.`;
    case "available": return status.downgrade
      ? `Leaflogue ${status.version} is the current ${CHANNEL_NAMES[channel]} release. It is older than this version.`
      : `Leaflogue ${status.version} is available.`;
    case "failed": return status.problem === "network"
      ? "Leaflogue could not reach GitHub to check for updates. Try again later."
      : "An update was found, but it did not pass Leaflogue's signature check, so it was not used.";
    case "unavailable":
      if (status.reason === "flatpak") return "Your software centre keeps Leaflogue up to date.";
      if (status.reason === "not-appimage") return "This copy cannot update itself. Download new versions from the releases page.";
      if (status.reason === "unsupported-installation") return "For in-app updates, move Leaflogue to Applications on Mac or use the Windows installer. Portable archives use manual updates.";
      if (status.reason === "development") return "Updates are turned off in development builds.";
      if (status.reason === "policy") return "Updates are turned off on this computer.";
      return "This build cannot check for updates.";
  }
}

/** Manual, signed updates (ADR 0007): nothing is checked or downloaded until the reader asks. */
function UpdatesPanel({ currentVersion }: { readonly currentVersion: string }) {
  const [confirm, confirmDialog] = useConfirm();
  const [status, setStatus] = useState<UpdateStatus>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<UpdateSettings>();
  // The channel row and its mismatch note only show when the channel can change here.
  const channel = settings && !settings.channelLocked ? settings.channel : undefined;
  const buildChannel = channel && settings?.buildChannel;
  useEffect(() => {
    let active = true;
    window.leaflogue.updates.describe().then((described) => {
      if (!active) return;
      setSettings(described);
      if (described.available) setStatus(described.available);
    }, () => undefined);
    return () => { active = false; };
  }, []);
  return (
    <section className={styles.panel}>
      <RefreshCw size={20} aria-hidden="true" />
      <div>
        <h2>Updates</h2>
        <p className={styles.status}>Version {currentVersion}</p>
        {settings?.policy && (
          <p className={styles.status}>{settings.policy === "invalid"
            ? "Updates are off because this computer's update policy couldn't be read."
            : "Updates on this computer are managed by your organisation or whoever installed Leaflogue."}</p>
        )}
        {settings && (
          <label className={styles.checkRow}>
            <input type="checkbox" {...settingAnchor("updates-automatic")} checked={settings.automaticCheck} disabled={settings.automaticCheckLocked} onChange={async (event) => {
              const enabled = event.target.checked;
              setError("");
              try { setSettings(await window.leaflogue.updates.setAutomaticCheck(enabled)); }
              catch { setError("Leaflogue could not save that setting."); }
            }} />
            Check for updates automatically once a day
          </label>
        )}
        {channel && (
          <div className={styles.row}>
            <div><label htmlFor="settings-update-channel">Update channel</label><small className="ui-sub">Stable gets finished releases. Beta gets new features a few weeks early, with rougher edges.</small></div>
            <Select id="settings-update-channel" {...settingAnchor("updates-channel")} className="ll-field" aria-label="Update channel" value={channel} disabled={pending}
              onValueChange={async (value) => {
                const next = value as UpdateChannelName;
                setPending(true); setError("");
                try {
                  const result = await window.leaflogue.updates.setChannel(next);
                  setSettings(result.settings);
                  setStatus(result.status);
                } catch { setError("Leaflogue couldn't switch channel. Wait for any check or update to finish, then try again."); }
                finally { setPending(false); }
              }}>
              <SelectItem value="stable">Stable</SelectItem>
              <SelectItem value="beta">Beta</SelectItem>
            </Select>
          </div>
        )}
        {/* Routine checks never go backwards, so a build ahead of its saved channel stays until that channel catches up. */}
        {channel && buildChannel && channel !== buildChannel && (
          <p className={styles.status}>
            This build is {CHANNEL_NAMES[buildChannel]} but your saved channel is {CHANNEL_NAMES[channel]}. You'll move to {CHANNEL_NAMES[channel]} with its next release that's newer than this one.
          </p>
        )}
        <div className={styles.buttons}>
          <button {...settingAnchor("updates-check")} className="ll-button-secondary" disabled={pending} onClick={async () => {
            setPending(true); setError("");
            try { setStatus(await window.leaflogue.updates.check()); }
            catch { setError("Leaflogue could not check for updates."); }
            finally { setPending(false); }
          }}><RefreshCw size={16} aria-hidden="true" />Check for updates</button>
          {status?.state === "available" && (
            <button className="ll-button-secondary" disabled={pending} onClick={async () => {
              if (!await confirm(status.downgrade ? {
                title: `Go back to Leaflogue ${status.version}?`,
                message: "Leaflogue downloads it, checks that it was signed by Leaflogue, and restarts. An older version may not open a library this version has already upgraded. If it can't, restore the backup Leaflogue saved before the upgrade, or switch back to this channel.",
                confirmLabel: "Install and restart",
              } : {
                title: `Install Leaflogue ${status.version}?`,
                message: "Leaflogue downloads the update, checks that it was signed by Leaflogue, and restarts. Your library stays in its data folder. A newer version may upgrade its format; back up first.",
                confirmLabel: "Install and restart",
              })) return;
              setPending(true); setError("");
              try { await window.leaflogue.updates.install(); }
              catch { setError("The update could not be installed. Your current version is unchanged."); setPending(false); }
            }}><Download size={16} aria-hidden="true" />Install and restart</button>
          )}
          {(status?.state === "available" || (status?.state === "unavailable" && status.reason === "not-appimage")) && (
            <button className="ll-button-secondary" onClick={() => {
              void window.leaflogue.system.openExternal(status.state === "available" ? status.notesUrl : RELEASES_URL).catch(() => undefined);
            }}>{status.state === "available" ? "What's new" : "Open releases"}</button>
          )}
        </div>
        <p role="status" className={styles.status}>{pending && status?.state === "available" ? "Downloading and checking the update…" : status ? updateMessage(status, channel ?? "stable") : ""}</p>
        <InlineError>{error}</InlineError>
        {confirmDialog}
      </div>
    </section>
  );
}

/** A connection being added (no id) or changed in the Settings form. */
interface ConnectionDraft {
  readonly id?: string;
  readonly provider: string;
  readonly label: string;
  readonly model: string;
  readonly apiKey: string;
  readonly clearSavedApiKey: boolean;
  readonly models: string;
  readonly endpoint: string;
  readonly agentCommand: string;
  readonly agentArgs: string;
  /** A subscription CLI's program and account folder, whichever CLI the provider is. */
  readonly command: string;
  readonly configDirectory: string;
}

/** A blank draft for a provider, starting from its catalog. */
function newDraft(option: AiProviderOption): ConnectionDraft {
  return { provider: option.id, label: "", model: option.defaultModel, models: option.models.join("\n"), endpoint: "", agentCommand: "", agentArgs: "", apiKey: "", clearSavedApiKey: false, command: "", configDirectory: "" };
}

/** The fields a provider's connection asks for, as the catalog describes it. */
const connectionFields = (provider: string) => new Set<AiConnectionField>(aiProvider(provider)?.fields ?? []);

function draftFor(connection: AiConnectionSummary): ConnectionDraft {
  return {
    id: connection.id, provider: connection.provider, label: connection.label, model: connection.selectedModel,
    models: connection.models.join("\n"), endpoint: connection.endpoint ?? "", agentCommand: connection.agentCommand ?? "", agentArgs: (connection.agentArgs ?? []).join("\n"),
    apiKey: "", clearSavedApiKey: false,
    command: connection.claudeCommand ?? connection.codexCommand ?? "", configDirectory: connection.claudeConfigDirectory ?? connection.codexConfigDirectory ?? "",
  };
}

function AiSection({ onDirtyChange }: { readonly onDirtyChange: (dirty: boolean) => void }) {
  // On the web, provider keys live in the server's environment, never in a browser.
  const desktop = useDesktop();
  const [confirm, confirmDialog] = useConfirm();
  const [config, setConfig] = useState<AiConfigurationSummary>();
  const [enabled, setEnabled] = useState(false);
  const [choice, setChoice] = useState<AiChoice>({ connectionId: "", model: "" });
  const [draft, setDraft] = useState<ConnectionDraft>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const apply = useCallback((result: AiConfigurationSummary) => {
    const chosen = chosenAiConnection(result);
    setConfig(result);
    setEnabled(result.enabled);
    setChoice({ connectionId: chosen?.id ?? "", model: chosen?.selectedModel ?? "", ...(chosen?.selectedEffort ? { effort: chosen.selectedEffort } : {}) });
  }, []);
  useEffect(() => {
    void window.leaflogue.ai.describe().then(apply, () => {
      setConfig({ enabled: false, connections: [], providers: [], assistant: DEFAULT_ASSISTANT_ACCESS });
      setMessage("Leaflogue could not read the AI provider catalog.");
    });
  }, [apply]);
  const chosen = config ? chosenAiConnection(config, choice.connectionId) : undefined;
  useEffect(() => {
    const saved = config ? chosenAiConnection(config) : undefined;
    onDirtyChange(Boolean(draft || (config && (enabled !== config.enabled || choice.connectionId !== (saved?.id ?? "") || choice.model !== (saved?.selectedModel ?? "") || choice.effort !== saved?.selectedEffort))));
    return () => onDirtyChange(false);
  }, [choice, config, draft, enabled, onDirtyChange]);

  async function run(action: () => Promise<AiConfigurationSummary>, done: string): Promise<boolean> {
    setPending(true); setMessage("");
    try {
      apply(await action());
      window.dispatchEvent(new Event("leaflogue:ai-saved"));
      setMessage(done);
      return true;
    } catch (error) {
      setMessage(ipcErrorMessage(error, "Leaflogue could not save those AI settings.").slice(0, 400));
      return false;
    } finally { setPending(false); }
  }

  async function saveDefaults(): Promise<void> {
    if (!chosen) return;
    if (enabled && aiTrainsOnFreeTier(chosen.provider) && !await confirm({
      title: `Use ${providerName(chosen.provider)}?`,
      message: `${providerName(chosen.provider)} may use free-tier prompts and responses to improve its products, and free-tier requests are rate limited.`,
      confirmLabel: `Continue with ${providerName(chosen.provider)}`,
    })) return;
    await run(() => saveAiChoice(chosen, choice.model, enabled, choice.effort), "AI preferences saved.");
  }

  async function saveDraft(next: ConnectionDraft): Promise<void> {
    // Send only what this provider uses, as its catalog entry lists it.
    const fields = connectionFields(next.provider);
    const cli = aiProvider(next.provider)?.cli;
    const models = next.models.split(/\r?\n/u).map(model => model.trim()).filter(Boolean);
    const saved = await run(async () => (await window.leaflogue.ai.saveConnection({
      ...(next.id ? { id: next.id } : {}),
      provider: next.provider,
      label: next.label,
      model: fields.has("models") ? (models.includes(next.model) ? next.model : models[0] ?? "") : next.model,
      ...(desktop && fields.has("models") ? { models } : {}),
      ...(desktop && fields.has("endpoint") ? { endpoint: next.endpoint.trim() } : {}),
      ...(fields.has("agentCommand") ? { agentCommand: next.agentCommand.trim() } : {}),
      ...(fields.has("agentArgs") ? { agentArgs: next.agentArgs.split(/\r?\n/u).filter(Boolean) } : {}),
      ...(fields.has("apiKey") && next.apiKey.trim() ? { apiKey: next.apiKey } : {}),
      ...(fields.has("apiKey") && next.clearSavedApiKey ? { clearSavedApiKey: true } : {}),
      ...(desktop && cli ? { [cli.commandKey]: next.command.trim() || null, [cli.directoryKey]: next.configDirectory.trim() || null } : {}),
    })).summary, desktop ? "Connection saved. Keys are never shown again." : "Connection saved.");
    if (saved) setDraft(undefined);
  }

  return (
    <details className={styles.section}>
      <summary className={styles.sectionHeading}>
        <Sparkles size={20} aria-hidden="true" />
        <div><h2 id="ai-settings-title">Optional AI</h2></div>
      </summary>
      <div className={styles.sectionBody} aria-labelledby="ai-settings-title">
      {config === undefined ? (
        <Loading>Reading configuration…</Loading>
      ) : config.connections.length === 0 ? (
        <p className="ll-muted">{desktop
          ? "No provider catalog is configured. Add validated providers and visible models to the protected config file before enabling AI."
          : "This server has no AI provider set up. Whoever runs it can add a provider key to its environment."}</p>
      ) : (
        <>
          <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void saveDefaults(); }}>
            <label className={styles.switchRow}>
              <span><strong>Enable AI features</strong><small>Explains a passage you choose and answers questions about it. Nothing is sent until you ask.</small></span>
              <input type="checkbox" role="switch" {...settingAnchor("ai-enabled")} aria-label="Enable AI features" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            </label>
            {!desktop ? (<div className={styles.fields}>
              <span className="ll-label">Answer with, unless you switch in the sidebar</span>
              <AiChoicePicker connections={config.connections} value={choice} onChange={setChoice} disabled={pending} label="Default AI connection" usableOnly={false} connectionProps={settingAnchor("ai-provider")} />
            </div>) : <p className="ll-muted" {...settingAnchor("ai-provider")}>{chosen
              ? `Answers with ${aiConnectionName(chosen)} · ${aiModelName(chosen.selectedModel)}. Switch it from the Assistant tab in the side panel; it changes everywhere.`
              : "Add a connection below, then choose it from the Assistant tab in the side panel."}</p>}
            <div className={styles.formActions}>
              <button className="ll-button-secondary" disabled={pending || !chosen || !choice.model}>Save AI settings</button>
            </div>
          </form>
          {desktop && window.leaflogue.ai.saveAssistantAccess && (
            <fieldset className={styles.fields} aria-label="What the Assistant may do">
              <legend className="ll-label">What the Assistant may do</legend>
              {([
                ["library", "assistant-library", "Look things up in your library", "Reads your works, quotes, reflections and threads when a question needs them."],
                ["appState", "assistant-app-state", "Know what you're looking at", "Is told the page, the work and the quote in hand, so \"this\" means what you see. Names and ids only."],
                ["suggestions", "assistant-suggestions", "Suggest changes", "Can suggest keeping a quote, adding to a thread, tagging, a status or opening a page. Nothing changes until you confirm."],
              ] as const).map(([key, anchor, label, detail]) => (
                <label key={key} className={styles.switchRow}>
                  <span><strong>{label}</strong><small>{detail}</small></span>
                  <input type="checkbox" role="switch" {...settingAnchor(anchor)} aria-label={label} checked={config.assistant[key]} disabled={pending}
                    onChange={(event) => void run(() => window.leaflogue.ai.saveAssistantAccess!({ ...config.assistant, [key]: event.target.checked }), "Saved.")} />
                </label>
              ))}
            </fieldset>
          )}
          <ul className={styles.connections} aria-label="AI connections" tabIndex={-1} {...settingAnchor("ai-connections")}>
            {config.connections.map((connection) => (
              <li key={connection.id} className={styles.connection}>
                <div>
                  <strong>{aiConnectionName(connection)}</strong>
                  <small>{!desktop && `${connection.selectedModel} · `}{connection.provider === LOCAL_CLAUDE_PROVIDER_ID && desktop
                    ? <LocalClaudeStatusLine connectionId={connection.id} />
                    : aiProvider(connection.provider)?.kind === "agent" ? "user-defined executable" : credentialLabel(connection.credential)}{connection.consented ? " · terms accepted" : ""}</small>
                </div>
                {(desktop || connection.models.length > 1) && <button className="ll-button-secondary" disabled={pending} onClick={() => setDraft(draftFor(connection))}>Edit</button>}
                {desktop && connection.removable && <button className="ll-button-secondary" disabled={pending} onClick={() => void run(() => window.leaflogue.ai.removeConnection(connection.id), "Connection removed.")}>Remove</button>}
              </li>
            ))}
          </ul>
          {desktop && !draft && config.providers.length > 0 && (
            <button className="ll-button-secondary" disabled={pending} onClick={() => {
              const option = config.providers.find(({ id }) => id === LOCAL_CLAUDE_PROVIDER_ID) ?? config.providers[0]!;
              setDraft(newDraft(option));
            }}>Add connection</button>
          )}
          {draft && <ConnectionForm draft={draft} providers={config.providers} credential={config.connections.find(({ id }) => id === draft.id)?.credential}
            desktop={desktop} pending={pending} onChange={setDraft} onCancel={() => setDraft(undefined)} onSave={(next) => void saveDraft(next)} />}
        </>
      )}
      {message && <p className={styles.status} role="status">{message}</p>}
      {confirmDialog}
      </div>
    </details>
  );
}

/** Whether a Claude Code connection's program is installed and signed in, checked when shown. */
function LocalClaudeStatusLine({ connectionId }: { readonly connectionId: string }) {
  const [status, setStatus] = useState<LocalClaudeStatus>();
  useEffect(() => {
    let active = true;
    void window.leaflogue.ai.localClaude(connectionId).then((next) => { if (active) setStatus(next); }, () => { if (active) setStatus({ state: "missing" }); });
    return () => { active = false; };
  }, [connectionId]);
  if (!status) return <>checking Claude Code…</>;
  if (status.state === "missing") return <>Claude Code not found on this computer</>;
  if (status.state === "signed-out") return <>signed out: run <code>claude</code> in a terminal to sign in</>;
  return <>signed in{status.plan ? ` (${status.plan} plan)` : ""}</>;
}

function ConnectionForm({ draft, providers, credential, desktop, pending, onChange, onCancel, onSave }: {
  readonly draft: ConnectionDraft;
  readonly providers: readonly AiProviderOption[];
  readonly credential?: AiConnectionSummary["credential"];
  readonly desktop: boolean;
  readonly pending: boolean;
  readonly onChange: (draft: ConnectionDraft) => void;
  readonly onCancel: () => void;
  readonly onSave: (draft: ConnectionDraft) => void;
}) {
  const option = providers.find(({ id }) => id === draft.provider);
  // The form shows what this provider's catalog entry asks for, and nothing else.
  const fields = connectionFields(draft.provider);
  const cli = aiProvider(draft.provider)?.cli;
  const local = isLocalAiProvider(draft.provider);
  const update = (change: Partial<ConnectionDraft>) => onChange({ ...draft, ...change });
  // What the form still needs before it can be saved. On the desktop a provider that lists its own models needs
  // them; one with a fixed list needs a choice. The web server only ever picks a model.
  const incomplete = desktop
    ? (fields.has("models") ? !draft.models.trim() : !draft.model) || !draft.label.trim() || (fields.has("agentCommand") && !draft.agentCommand.trim())
    : !draft.model;
  return (
    <form className={styles.form} aria-label={draft.id ? "Edit AI connection" : "Add AI connection"} onSubmit={(event) => { event.preventDefault(); onSave(draft); }}>
      <div className={styles.fields}>
        {!draft.id && <label className="ll-label">Provider<Select className="ll-field" aria-label="Connection provider" value={draft.provider} onValueChange={(provider) => {
          const next = providers.find(({ id }) => id === provider);
          if (next) onChange({ ...newDraft(next), label: draft.label });
        }}>{providers.map((item) => <SelectItem value={item.id} key={item.id}>{providerName(item.id)}{isLocalAiProvider(item.id) ? "" : " · API key"}</SelectItem>)}</Select></label>}
        {desktop && <label className="ll-label">Name<input className="ll-field" aria-label="Connection name" value={draft.label} maxLength={60} placeholder={local ? "Personal, Work…" : providerName(draft.provider)} onChange={(event) => update({ label: event.target.value })} /></label>}
        {!desktop && <label className="ll-label">Model<Select className="ll-field" aria-label="Connection model" value={draft.model} onValueChange={(model) => update({ model })}>{option?.models.map((item) => <SelectItem value={item} key={item}>{item}</SelectItem>)}</Select></label>}
        {desktop && fields.has("apiKey") && <label className="ll-label">API key <span className="ll-muted">({credentialLabel(credential)})</span><input className="ll-field" aria-label="AI API key" type="password" value={draft.apiKey} autoComplete="off" spellCheck={false}
          placeholder={credential === "saved" ? SAVED_SECRET : "Paste a key"} onChange={(event) => update({ apiKey: event.target.value, clearSavedApiKey: false })} /></label>}
        {desktop && fields.has("models") && <label className="ll-label">Available models<textarea className="ll-field" aria-label="Available models" rows={3} value={draft.models} spellCheck={false} placeholder="One exact model ID per line" onChange={event => update({ models: event.target.value })} /><small className="ll-muted">One model ID per line. Choose the model for each conversation in the Assistant.</small></label>}
        {desktop && fields.has("endpoint") && <label className="ll-label">API endpoint<input className="ll-field" aria-label="AI endpoint" value={draft.endpoint} placeholder="https://your-provider.example/v1" onChange={event => update({ endpoint: event.target.value })} /></label>}
        {desktop && fields.has("agentCommand") && <>
          <label className="ll-label">Executable<input className="ll-field" aria-label="Agent executable" value={draft.agentCommand} placeholder="~/.local/bin/my-agent-wrapper" onChange={event => update({ agentCommand: event.target.value })} /></label>
          <label className="ll-label">Arguments<textarea className="ll-field" aria-label="Agent arguments" value={draft.agentArgs} rows={2} placeholder="One literal argument per line" onChange={event => update({ agentArgs: event.target.value })} /></label>
          <p className="ll-muted">Connect a program you trust. It runs with your user account and may access your files. Leaflogue sends one JSON object on stdin with <code>version: 1</code>, <code>system</code>, <code>prompt</code> and <code>model</code>; the program must write its answer as plain text on stdout. Use a wrapper for agents with another protocol.</p>
        </>}
        {desktop && cli && <>
          <label className="ll-label">{cli.account} folder <span className="ll-muted">(optional)</span><input className="ll-field" aria-label={`${cli.account} folder`} value={draft.configDirectory} spellCheck={false} placeholder={`Default ${cli.folder}`} onChange={(event) => update({ configDirectory: event.target.value })} /></label>
          <label className="ll-label">{cli.program} location <span className="ll-muted">(optional)</span><input className="ll-field" aria-label={`${cli.program} location`} value={draft.command} spellCheck={false} placeholder="Found automatically" onChange={(event) => update({ command: event.target.value })} /></label>
          <p className="ll-muted">Uses your signed-in {cli.program} account. Leave the folder blank for {cli.folder}, or enter another account’s folder, such as {cli.folder}_personal. Paths beginning with ~/ work for folders and executables. Leaflogue sends the selected passage and conversation for an answer.</p>
        </>}
      </div>
      <div className={styles.formActions}>
        {desktop && fields.has("apiKey") && credential === "saved" && <label className={styles.checkRow}><input type="checkbox" checked={draft.clearSavedApiKey} disabled={Boolean(draft.apiKey)} onChange={(event) => update({ clearSavedApiKey: event.target.checked })} />Remove saved key</label>}
        <button type="button" className="ll-button-secondary" onClick={onCancel}>Cancel</button>
        <button className="ll-button" disabled={pending || incomplete}>Save connection</button>
      </div>
    </form>
  );
}

/** Steps only one provider needs, shown beside its form. A provider without them shows none. */
const PROVIDER_GUIDES: Partial<Record<RemoteProviderId, {
  readonly setup?: () => ReactElement;
  readonly upgrade?: (props: { readonly backendUpdate: SyncBackendUpdate; readonly version: string }) => ReactElement;
}>> = {
  convex: { setup: ConvexSetupGuide, upgrade: ConvexUpgradeGuide },
  sheets: { setup: SheetsSetupGuide },
};

function SheetsSetupGuide() {
  return <div className={styles.workflow}>
    <h3>Google Sheets setup</h3>
    <ol>
      <li>Copy the script and manifest from the setup guide and deploy a private API executable for a new, empty spreadsheet. Use the same Google Cloud project for the script and desktop OAuth client.</li>
      <li>Replace <code>/edit</code> and everything after the spreadsheet ID with <code>#</code> and your deployment ID. Save this same link on each desktop.</li>
      <li>Choose Connect Google, select your desktop client JSON and sign in. Check the connection, initialize once, then choose Sync now.</li>
    </ol>
    <p className="ll-muted">Manual sync for small libraries. Google grants access to spreadsheets in your account. Use only your own script. Tabs are generated previews. Edits there won’t sync back. Deleted text remains in the hidden history.</p>
    <button className="ll-button-secondary" onClick={() => { void window.leaflogue.system.openExternal("https://leaflogue.ka1thakkar.com/sync/google-sheets/"); }}>Setup guide and script</button>
  </div>;
}

function ConvexUpgradeGuide({ backendUpdate, version: safeVersion }: { readonly backendUpdate: SyncBackendUpdate; readonly version: string }) {
  return (
    <section className={styles.syncProgress} aria-label="Backend upgrade guidance">
        <h3>{backendUpdate.updateDesktop ? "Your desktop app needs an update" : "Your backend needs an update"}</h3>
        <p>Installed backend: schema {backendUpdate.installedSchema ?? "unknown"}, contract {backendUpdate.installedContract ?? "unknown"}. This app supports schema {backendUpdate.requiredSchema}, contract {backendUpdate.requiredContract}.</p>
        <p>Your local database upgrades automatically when the desktop app opens. Convex is a separate upgrade, performed once by the deployment owner. Queued edits, including highlight colours, remain saved on this device.</p>
        {backendUpdate.updateDesktop ? <p>Install a desktop version that supports this newer backend before syncing.</p> : <>
          <p>Using someone else’s hosted backend? Ask its administrator to upgrade. If you own the deployment:</p>
          <ol><li>Download <code>Leaflogue-Convex-{safeVersion}.tar.gz</code> and its checksum from the matching release and verify them.</li>
          <li>Extract the bundle and select your existing Convex project.</li>
          <li>For production, sign in with the Convex CLI and run <code>CONVEX_DEPLOYMENT=prod:YOUR_PRODUCTION_DEPLOYMENT ./leaflogue-convex-{safeVersion}/deploy.sh --production</code>. For development omit <code>--production</code>.</li>
          <li>Choose Check connection, then Sync now. Do not create a replacement project or reset your library.</li></ol>
        </>}
        <p>Nothing is exchanged until the backend and this app match. Once they do, your films, shows, music and games sync with their credits, episodes, tracks and related works.</p>
        <button className="ll-button-secondary" onClick={() => { void window.leaflogue.system.openExternal("https://leaflogue.ka1thakkar.com/sync/convex/#upgrading-an-existing-deployment"); }}>Upgrade instructions</button>
        <button className="ll-button-secondary" onClick={() => { void window.leaflogue.system.openExternal(backendUpdate.updateDesktop ? RELEASES_URL : `${RELEASES_URL}/tag/v${safeVersion}`); }}>{backendUpdate.updateDesktop ? "Desktop releases" : "Matching release"}</button>
      </section>
  );
}

function ConvexSetupGuide() {
  return (
    <div className={styles.workflow}>
          <h3>Convex setup</h3>
          <ol>
            <li>Download and verify the Convex backend bundle attached to the GitHub release that matches this desktop.</li>
            <li>Extract it and run <code>./leaflogue-convex-VERSION/deploy.sh</code> (add <code>--production</code> for production).</li>
            <li>Create the sync key once with <code>npx convex env set LEAFLOGUE_SYNC_KEY "$(openssl rand -base64 32)"</code>. Add <code>--prod</code> to the environment commands for production.</li>
            <li>Paste the deployment URL and that key above, save, and choose <strong>Check connection</strong>, then <strong>Sync now</strong>. Use the same URL and key on every desktop.</li>
          </ol>
          <p className="ll-muted">The key lets a desktop sync this library and run Leaflogue's bounded compatibility steps. Deploying code, arbitrary functions, and environment changes stay with the Convex CLI. To cut off a lost device, set a new key and enter it on the desktops you keep.</p>
        </div>
  );
}

function RemoteSection({ onConfigLocationChanged, onDirtyChange }: {
  readonly onConfigLocationChanged: () => void;
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const [config, setConfig] = useState<RemoteConfigurationSummary>();
  const [status, setStatus] = useState<RemoteDatabaseStatus>();
  const [pending, setPending] = useState(false);
  const [provider, setProvider] = useState<RemoteProviderId>(REMOTE_PROVIDER_IDS[0] ?? "postgres");
  const description = describeRemoteProvider(provider);
  const [value, setValue] = useState("");
  const [location, setLocation] = useState<"default" | "choose">("default");
  const [message, setMessage] = useState("");
  const [syncKey, setSyncKey] = useState("");
  const [desktopVersion, setDesktopVersion] = useState("");
  useEffect(() => { void window.leaflogue.system.getCapabilities().then((next) => setDesktopVersion(next.appVersion)).catch(() => undefined); }, []);
  const syncStatus = useSyncStatus();
  const syncing = syncStatus?.state === "syncing";
  const progress = syncStatus?.progress ? describeSyncProgress(syncStatus.progress) : undefined;
  useEffect(() => {
    void window.leaflogue.remote.describe().then((result) => {
      setConfig(result);
      if (result.provider) setProvider(result.provider);
    }, () => setConfig({ configured: false, problem: "Leaflogue could not read its remote configuration." }));
  }, []);
  const savedProviderSelected = config?.configured === true && config.provider === provider && value.trim() === "";
  useEffect(() => {
    onDirtyChange(Boolean(value.trim()) || Boolean(syncKey.trim()) || Boolean(config?.configured && config.provider !== provider));
    return () => onDirtyChange(false);
  }, [config, onDirtyChange, provider, syncKey, value]);
  const savedDescription = config?.provider ? describeRemoteProvider(config.provider) : undefined;
  const SetupGuide = PROVIDER_GUIDES[provider]?.setup;
  const UpgradeGuide = config?.provider ? PROVIDER_GUIDES[config.provider]?.upgrade : undefined;
  const syncResult = syncStatus?.lastResult;
  const backendUpdate = (syncResult?.status === "failed" ? syncResult.problem.backendUpdate : undefined) ?? status?.backendUpdate ??
    (status?.mutationContractVersion !== undefined && status.mutationContractVersion < CONVEX_MUTATION_CONTRACT_VERSION ? { installedContract: status.mutationContractVersion, installedSchema: status.schemaVersion, requiredContract: CONVEX_MUTATION_CONTRACT_VERSION, requiredSchema: CONVEX_SCHEMA_VERSION, updateDesktop: false } : undefined);
  const safeVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u.test(desktopVersion) ? desktopVersion : "VERSION";
  const keyNeeded = Boolean(description.syncKey) && !(config?.provider === provider && config.syncKeySaved);
  const failed = (problem: string): RemoteDatabaseStatus => ({ ...config, configured: config?.configured ?? false, reachable: false, initialized: false, problem });
  return (
    <details className={styles.section}>
      <summary className={styles.sectionHeading}>
        <Network size={20} aria-hidden="true" />
        <div><h2 id="remote-library-title">Remote library</h2>{config?.configured && <p className="ll-muted">{savedDescription?.label} · {config.host}</p>}{syncing && <p className="ll-muted">{progress ? `${progress.phase} ${progress.counts}` : "Syncing…"}</p>}</div>
      </summary>
      <div className={styles.sectionBody} aria-labelledby="remote-library-title">
      {config?.configured && syncStatus && <section className={styles.syncProgress} aria-label="Synchronization status">
        <strong>{syncing ? progress?.phase ?? "Syncing…" : describeSyncStatus(syncStatus).label}</strong>
        {syncing && <progress aria-label="Sync progress" />}
        <p role="status">{syncing ? progress?.counts ?? "Waiting for the sync provider…" : describeSyncStatus(syncStatus).detail}</p>
        {syncing && <small className="ll-muted">The remote total is not known yet; received changes update as each batch finishes.</small>}
      </section>}
      {UpgradeGuide && backendUpdate && <UpgradeGuide backendUpdate={backendUpdate} version={safeVersion} />}
      {config === undefined ? (
        <Loading>Reading configuration…</Loading>
      ) : config.configured ? (
        <dl className={styles.record}>
          <div><dt>Server</dt><dd>{config.host}</dd></div>
          {savedDescription && <div><dt>{savedDescription.detail.label}</dt><dd>{config[savedDescription.detail.summaryField] || savedDescription.detail.fallback}</dd></div>}
          <div><dt>Loaded from</dt><dd>{config.source === "environment" ? "Environment" : "Protected config file"}</dd></div>
          <div><dt>Transport</dt><dd>{config.transport === "tls" ? "TLS requested" : "Database URL setting"}</dd></div>
        </dl>
      ) : (
        null
      )}
      <form className={styles.form} onSubmit={async (event) => {
        event.preventDefault();
        setPending(true); setStatus(undefined); setMessage("");
        try {
          const result = await window.leaflogue.remote.save(remoteSetupInput(provider, value, location, syncKey));
          if (result) {
            setConfig(result);
            onConfigLocationChanged();
            setValue("");
            setSyncKey("");
            setMessage(result.previousConfigRetained
              ? "Connection and shared settings saved at the new location. The previous protected config file remains in place for recovery; remove it manually when it is no longer needed."
              : "Connection saved. Credentials are never returned to the interface.");
          }
        } catch { setMessage("Leaflogue could not save that connection. Check the URL and chosen location."); }
        finally { setPending(false); }
      }}>
        <div className={styles.fields}>
          <label className="ll-label">Database provider<Select className="ll-field" {...settingAnchor("sync-provider")} value={provider} onValueChange={(value) => { if (isRemoteProviderId(value)) setProvider(value); setValue(""); setStatus(undefined); }}>{REMOTE_PROVIDER_IDS.map((id) => <SelectItem key={id} value={id}>{describeRemoteProvider(id).label}</SelectItem>)}</Select></label>
          <label className={`ll-label ${styles.wide}`}>{description.connection.label}<input className="ll-field" {...settingAnchor("sync-url")} type={description.connection.secret ? "password" : "url"} value={value} required={!savedProviderSelected} autoComplete="off" spellCheck={false} placeholder={savedProviderSelected ? SAVED_SECRET : description.connection.placeholder} onChange={(event) => setValue(event.target.value)} /></label>
          {description.syncKey && (
            <label className={`ll-label ${styles.wide}`}>{description.syncKey.label}<input className="ll-field" {...settingAnchor("sync-key")} type="password" value={syncKey} required={keyNeeded} minLength={description.syncKey.minLength} autoComplete="off" spellCheck={false} placeholder={keyNeeded ? description.syncKey.placeholder : SAVED_SECRET} onChange={(event) => setSyncKey(event.target.value)} /></label>
          )}
        </div>
        <fieldset className={styles.choices} {...settingAnchor("sync-location")}>
          <legend className="ll-label">Save configuration</legend>
          <label className={styles.checkRow}><input type="radio" name="config-location" checked={location === "default"} onChange={() => setLocation("default")} />Leaflogue configuration directory</label>
          <label className={styles.checkRow}><input type="radio" name="config-location" checked={location === "choose"} onChange={() => setLocation("choose")} />Choose another file</label>
        </fieldset>
        <div className={styles.formActions}><button className="ll-button-secondary" disabled={pending || !(value.trim() || (savedProviderSelected && description.syncKey && syncKey.trim()))}>Save connection</button></div>
      </form>
      {message && <p className={styles.status} role="status">{message}</p>}
      {SetupGuide && <SetupGuide />}
      {(config?.problem || status?.problem) && <p className="ll-inline-error" role="alert">{status?.problem ?? config?.problem}</p>}
      {status?.reachable && !status.problem && (
        <p className={styles.status} role="status">
          {status.initialized ? `Connected. Leaflogue schema ${status.schemaVersion} is ready.` : "Connected. This database has not been initialized for Leaflogue."}
        </p>
      )}
      <div className={styles.formActions}>
        {provider === "sheets" && savedProviderSelected && (["connect", "disconnect"] as const).map(action =>
          <button key={action} className="ll-button-secondary" disabled={pending || syncing} onClick={async () => {
            if (action === "disconnect" && !await confirm({ title: "Disconnect Google?", message: "Remove this spreadsheet’s credentials from this computer. Your local library and spreadsheet will stay intact.", confirmLabel: "Disconnect" })) return;
            setPending(true); setStatus(undefined); setMessage("");
            try {
              if (!await window.leaflogue.remote.google(action)) {
                setMessage("Google connection unchanged. Check the desktop client file, account and system credential store.");
              } else if (action === "connect") {
                setStatus(await window.leaflogue.remote.check());
              } else setMessage("Google disconnected on this computer.");
            } catch { setMessage("Could not change the Google connection."); }
            finally { setPending(false); }
          }}>{action === "connect" ? "Connect Google" : "Disconnect Google"}</button>)}
        <button {...settingAnchor("sync-check")} className="ll-button-secondary" disabled={pending || !savedProviderSelected} onClick={async () => {
          setPending(true); setStatus(undefined);
          try { setStatus(await window.leaflogue.remote.check()); }
          catch { setStatus(failed("Leaflogue could not check the remote database.")); }
          finally { setPending(false); }
        }}>Check connection</button>
        {description.initialize && (
          <button className="ll-button-secondary" disabled={pending || !savedProviderSelected} onClick={async () => {
            if (!description.initialize || !await confirm({ title: "Initialize schema?", message: description.initialize.confirm, confirmLabel: "Initialize schema" })) return;
            setPending(true); setStatus(undefined);
            try { setStatus(await window.leaflogue.remote.initialize()); }
            catch { setStatus(failed("Leaflogue could not initialize the remote database.")); }
            finally { setPending(false); }
          }}>Initialize schema</button>
        )}
        {(!description.syncKey || (savedProviderSelected && config?.syncKeySaved)) && (
          <button {...settingAnchor("sync-now")} className="ll-button" disabled={pending || syncing || !savedProviderSelected} onClick={async () => {
            setPending(true); setStatus(undefined); setMessage("");
            try {
              let result = await window.leaflogue.sync.run();
              if (result.status === "migration-review-required") {
                const reason = result.migration.reviewReason === "oversized"
                  ? "This older attached reflection is larger than Leaflogue's current sync limit."
                  : "This passage has more attached reflections than Leaflogue can safely sync.";
                if (await confirm({ title: "Keep as a reflection on the book?", message: `${reason} Keep its complete text as a reflection on the whole book and continue?`, confirmLabel: "Keep and continue" })) {
                  result = await window.leaflogue.sync.run({ confirmDetachNoteId: result.migration.reviewNoteId });
                }
              }
              setMessage(describeSyncResult(result));
            } catch { setMessage("Leaflogue could not start synchronization."); }
            finally { setPending(false); }
          }}>{syncing ? "Syncing…" : "Sync now"}</button>
        )}
      </div>
      {confirmDialog}
      </div>
    </details>
  );
}



function McpPanel() {
  const [configuration, setConfiguration] = useState<McpConfiguration>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const supported = !!window.leaflogue.system.describeMcp && !!window.leaflogue.system.configureMcp;
  useEffect(() => {
    if (!supported) return;
    let active = true;
    void window.leaflogue.system.describeMcp!().then(value => { if (active) setConfiguration(value); }, () => { if (active) setError("Could not read MCP settings."); });
    return () => { active = false; };
  }, [supported]);
  if (!supported) return null;
  return <details id="settings-mcp" className={styles.section}>
    <summary className={styles.sectionHeading}><Network size={18} aria-hidden="true" /><span>Local MCP · Agent access</span></summary>
    <div className={styles.sectionBody}>
      <h2>Connect an agent to your reading</h2>
      <p>Allow local MCP clients to search your quotes and read your books, films, shows, music and games, reflections, and threads. Access is read-only and off by default.</p>
      <p>A cloud-based agent may send returned passages and reflections to its provider. Enable this only for clients you trust. Disabling blocks further reads, but cannot retract information already returned.</p>
      <label><input type="checkbox" role="switch" {...settingAnchor("mcp-enabled")} aria-label="Enable local MCP access" checked={configuration?.enabled ?? false} disabled={pending || !configuration} onChange={event => {
        const enabled = event.target.checked;
        const previous = configuration;
        setConfiguration(current => current ? { ...current, enabled } : current);
        setPending(true); setError("");
        void window.leaflogue.system.configureMcp!(enabled).then(setConfiguration, () => { setConfiguration(previous); setError("Could not save MCP settings."); }).finally(() => setPending(false));
      }} /> Enable local MCP access</label>
      <label><input type="checkbox" role="switch" {...settingAnchor("mcp-suggestions")} aria-label="Let agents suggest changes" checked={configuration?.suggestions ?? false} disabled={pending || !configuration?.enabled} onChange={event => {
        const suggestions = event.target.checked;
        const previous = configuration;
        setConfiguration(current => current ? { ...current, suggestions } : current);
        setPending(true); setError("");
        void window.leaflogue.system.configureMcp!(true, suggestions).then(setConfiguration, () => { setConfiguration(previous); setError("Could not save MCP settings."); }).finally(() => setPending(false));
      }} /> Let agents suggest changes</label>
      <p className="ll-muted">Off by default. When on, an agent can suggest keeping a quote, adding to a thread, tagging, or a status. Suggestions wait under the bell at the top of Leaflogue; nothing changes until you confirm one.</p>
      {configuration && <>
        <p role="status">{pending ? "Saving MCP access…" : !configuration.enabled ? "Agent access is disabled." : configuration.suggestions ? "Agents can read and suggest changes for you to confirm." : "Read-only agent access is enabled."}</p>
        <label>Client configuration<textarea aria-label="MCP client configuration" readOnly rows={10} value={configuration.clientConfiguration} style={{ width: "100%", fontFamily: "var(--font-mono)", fontSize: 12 }} /></label>
        <p>Copy this entry into your client's MCP settings, then restart or reconnect the client. It launches this installation using stdio; no network listener or separate server is required.</p>
      </>}
      <InlineError>{error}</InlineError>
    </div>
  </details>;
}
