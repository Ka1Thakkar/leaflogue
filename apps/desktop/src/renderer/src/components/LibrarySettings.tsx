import { useEffect, useState } from "react";
import type { SubtitleSettings } from "@leaflogue/contracts";
import { Select, SelectItem } from "@leaflogue/ui";
import { settingAnchor } from "../palette/settings-index";
import { ipcErrorMessage } from "../ipc-error";
import { setContainedDisplay, useContainedDisplay, type ContainedDisplay } from "./library-display";
import { keepOnlineSources, setKeepOnlineSources } from "./online-sources";
import { InlineError } from "./shared";
import styles from "./settings.module.css";

const SAVED_KEY = "•••••••••••••••• Saved — leave blank to keep";

/** How the library lists episodes and songs, and, in the desktop app, what online lookups keep and use. */
export function LibrarySettings({ desktop }: { readonly desktop: boolean }) {
  const display = useContainedDisplay();
  return (
    <section id="settings-library" className={`ui-panel ${styles.library}`} aria-labelledby="settings-library-title">
      <div className="ui-panel-head"><h2 id="settings-library-title" className="ui-label">Library</h2></div>
      <label className="ll-label">Episodes and songs
        <Select {...settingAnchor("library-contained")} className="ll-field" aria-label="Episodes and songs" value={display} onValueChange={(value) => setContainedDisplay(value as ContainedDisplay)}>
          <SelectItem value="with-parent">On their show&apos;s or album&apos;s page</SelectItem>
          <SelectItem value="separate">Also on their own in the library</SelectItem>
        </Select>
      </label>
      <p className="ui-sub">A song on no album always has its own place in the library. Quotes and reflections show on both pages either way.</p>
      {desktop && <OnlineLookups />}
    </section>
  );
}

function OnlineLookups() {
  const [keep, setKeep] = useState(keepOnlineSources);
  const [settings, setSettings] = useState<SubtitleSettings>();
  const [apiKey, setApiKey] = useState("");
  const [language, setLanguage] = useState("en");
  const [clear, setClear] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const subtitles = window.leaflogue.subtitles;
  useEffect(() => {
    let active = true;
    subtitles?.describe().then((next) => { if (active) { setSettings(next); setLanguage(next.language); } }, () => undefined);
    return () => { active = false; };
  }, [subtitles]);

  return <>
    <h3 className="ui-label">Lyrics and subtitles found online</h3>
    <label className={styles.checkRow}>
      <input type="checkbox" role="switch" {...settingAnchor("online-keep")} checked={keep} onChange={(event) => { setKeep(event.target.checked); setKeepOnlineSources(event.target.checked); }} />
      Keep them on this computer
    </label>
    <p className="ui-sub">{keep
      ? "Kept lyrics and subtitles open offline. They stay on this computer and never sync."
      : "Lyrics are fetched again each time you open them, and nothing found online is saved. Lyrics and subtitles you import or paste are still kept."}</p>
    <form className={styles.subtitleForm} onSubmit={async (event) => {
      event.preventDefault();
      if (!subtitles || pending) return;
      setPending(true); setError(""); setStatus("");
      try {
        const next = await subtitles.save({ language: language.trim().toLowerCase(), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), ...(clear ? { clearApiKey: true } : {}) });
        setSettings(next); setApiKey(""); setClear(false);
        setStatus("Subtitle settings saved.");
      } catch (failed) {
        setError(ipcErrorMessage(failed, "Leaflogue could not save those subtitle settings."));
      } finally {
        setPending(false);
      }
    }}>
      <p className="ui-sub">Subtitles come from OpenSubtitles with your own free API key, from opensubtitles.com/consumers. It is kept in this computer&apos;s protected config and sent only to OpenSubtitles.</p>
      <div className={styles.subtitleFields}>
        <label className="ll-label">OpenSubtitles API key
          <input {...settingAnchor("subtitles-key")} className="ll-field" type="password" autoComplete="off" spellCheck={false} maxLength={200} value={apiKey} disabled={!subtitles || clear}
            placeholder={settings?.key === "saved" ? SAVED_KEY : settings?.key === "environment" ? "From OPENSUBTITLES_API_KEY" : "Paste your key"} onChange={(event) => setApiKey(event.target.value)} />
        </label>
        <label className="ll-label">Language
          <input {...settingAnchor("subtitles-language")} className="ll-field" autoComplete="off" spellCheck={false} maxLength={5} pattern="[a-zA-Z]{2}(-[a-zA-Z]{2})?" title="A two-letter language code, such as en or fr" value={language} disabled={!subtitles} onChange={(event) => setLanguage(event.target.value)} />
        </label>
      </div>
      {settings?.key === "saved" && <label className={styles.checkRow}><input type="checkbox" checked={clear} disabled={Boolean(apiKey)} onChange={(event) => setClear(event.target.checked)} />Remove saved key</label>}
      <div className={styles.buttons}><button className="ll-button-secondary" disabled={!subtitles || pending}>{pending ? "Saving…" : "Save subtitle settings"}</button></div>
      {status && <p role="status" className="ui-sub">{status}</p>}
      <InlineError>{error}</InlineError>
    </form>
  </>;
}
