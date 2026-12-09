import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Cloud, Database, HardDrive, Leaf } from "../components/icons";
import { REMOTE_PROVIDER_IDS, describeRemoteProvider, remoteSetupInput, type RemoteConfigurationSummary, type RemoteDatabaseStatus, type RemoteProviderId, type RemoteProviderDescription, type SystemCapabilities } from "@leaflogue/contracts";
import { useConfirm } from "./Confirm";
import { useModalDialog } from "./dismiss";
import styles from "./setup.module.css";
import { InlineError } from "./shared";
import { useAction } from "./useAction";

type StorageChoice = "local" | RemoteProviderId;
const PROVIDER_ICONS: Readonly<Record<RemoteProviderDescription["icon"], typeof HardDrive>> = { database: Database, cloud: Cloud };

export function FirstRunSetup({ capabilities, onComplete }: {
  readonly capabilities: SystemCapabilities;
  readonly onComplete: (capabilities: SystemCapabilities) => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<StorageChoice>("local");
  const [connection, setConnection] = useState("");
  const [summary, setSummary] = useState<RemoteConfigurationSummary>();
  const [status, setStatus] = useState<RemoteDatabaseStatus>();
  const remote = choice === "local" ? undefined : describeRemoteProvider(choice);
  const { pending, setPending, error, setError, run } = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  // First-run setup must be finished, so Escape and the backdrop do nothing.
  const modal = useModalDialog(true, () => undefined, { dismissible: false });
  useEffect(() => heading.current?.focus(), [step]);

  async function finish() {
    await run(async () => {
      onComplete(await window.leaflogue.system.completeSetup());
    }, "Leaflogue could not record setup completion. Your library and saved connection were not removed.");
  }

  async function saveRemote() {
    setPending(true);
    setError("");
    setStatus(undefined);
    if (choice === "local") return;
    try {
      const saved = await window.leaflogue.remote.save(remoteSetupInput(choice, connection, "default"));
      if (!saved) return;
      setSummary(saved);
      setConnection("");
      try { setStatus(await window.leaflogue.remote.check()); } catch { /* The saved redacted review remains useful offline. */ }
      setStep(3);
    } catch {
      setError("Leaflogue could not save or verify that connection. Check the URL and try again.");
    } finally {
      setPending(false);
    }
  }

  async function initializeSchema() {
    if (!remote?.initialize || !await confirm({ title: "Initialize schema?", message: remote.initialize.confirm, confirmLabel: "Initialize schema" })) return;
    setPending(true);
    setError("");
    try { setStatus(await window.leaflogue.remote.initialize()); }
    catch { setError("Leaflogue could not initialize this database. No local reading data was changed."); }
    finally { setPending(false); }
  }

  return (
    <dialog {...modal} className={styles.wizard} aria-labelledby="setup-title">
        <div className={styles.brand}><Leaf size={18} aria-hidden="true" />Leaflogue</div>
        <ol className={styles.progress} aria-label="Setup progress">
          {[0, 1, 2, 3].map((item) => <li key={item} aria-current={item === step ? "step" : undefined} className={item <= step ? styles.reached : undefined}><span>{item + 1}</span></li>)}
        </ol>
        <div className={styles.step} key={step}>
          {step === 0 && (
            <>
              <h1 id="setup-title" ref={heading} tabIndex={-1}>Your library starts on this computer.</h1>
              <p className={styles.lead}>Books, passages, and notes use a private SQLite file. Online sync is optional and can be configured now or later in Settings.</p>
              <dl className={styles.paths}>
                <div><dt>Config</dt><dd><code>{capabilities.storagePaths.configFile}</code></dd></div>
                <div><dt>Library</dt><dd><code>{capabilities.storagePaths.libraryFile}</code></dd></div>
                <div><dt>Cache</dt><dd><code>{capabilities.storagePaths.cacheDirectory}</code></dd></div>
                <div><dt>State</dt><dd><code>{capabilities.storagePaths.stateDirectory}</code></dd></div>
              </dl>
            </>
          )}
          {step === 1 && (
            <>
              <h1 id="setup-title" ref={heading} tabIndex={-1}>Would you like a remote library?</h1>
              <fieldset className={styles.choices}>
                <legend className="sr-only">Remote library choice</legend>
                <Choice icon={HardDrive} title="Local only" copy="Use SQLite on this computer. Add a remote later." value="local" selected={choice} onSelect={setChoice} />
                {REMOTE_PROVIDER_IDS.map((id) => {
                  const provider = describeRemoteProvider(id);
                  return <Choice key={id} icon={PROVIDER_ICONS[provider.icon]} title={provider.label} copy={provider.choice} value={id} selected={choice} onSelect={setChoice} />;
                })}
              </fieldset>
            </>
          )}
          {step === 2 && remote && (
            <>
              <h1 id="setup-title" ref={heading} tabIndex={-1}>Connect without exposing credentials.</h1>
              <p className={styles.lead}>{remote.setupLead}</p>
              <label className="ll-label">{remote.connection.label}
                <input autoFocus className="ll-field" type={remote.connection.secret ? "password" : "url"} autoComplete="off" spellCheck={false} value={connection} onChange={(event) => setConnection(event.target.value)} placeholder={remote.connection.placeholder} />
              </label>
            </>
          )}
          {step === 3 && (
            <>
              <h1 id="setup-title" ref={heading} tabIndex={-1}>Ready for your library.</h1>
              <dl className={styles.review}>
                <div><dt>Local library</dt><dd>{capabilities.storagePaths.libraryFile}</dd></div>
                <div><dt>Remote sync</dt><dd>{choice === "local" ? "Not configured" : `${remote?.label} · ${summary?.host ?? "saved in protected config"}`}</dd></div>
                {status && <div><dt>Connection</dt><dd>{status.problem ?? (status.initialized ? `Schema ${status.schemaVersion} ready` : status.reachable ? "Connected; schema not initialized" : "Saved; currently offline")}</dd></div>}
              </dl>
              {remote?.initialize && status?.reachable && !status.initialized && !status.problem && (
                <button type="button" className="ll-button-secondary" disabled={pending} onClick={() => void initializeSchema()}>Initialize schema</button>
              )}
            </>
          )}
        </div>
        <InlineError>{error}</InlineError>
        <footer className={styles.actions}>
          {step > 0 && <button type="button" className="ll-button-secondary" disabled={pending} onClick={() => { setError(""); setStep((current) => current - 1); }}><ArrowLeft size={16} aria-hidden="true" />Back</button>}
          {step === 0 && <button type="button" className={styles.later} disabled={pending} onClick={() => void finish()}>Set up later</button>}
          <span />
          {step === 0 && <button type="button" className="ll-button" onClick={() => setStep(1)}>Continue<ArrowRight size={16} aria-hidden="true" /></button>}
          {step === 1 && <button type="button" className="ll-button" onClick={() => setStep(choice === "local" ? 3 : 2)}>Continue<ArrowRight size={16} aria-hidden="true" /></button>}
          {step === 2 && <button type="button" className="ll-button" disabled={pending || !connection.trim()} onClick={() => void saveRemote()}>{pending ? "Checking…" : "Save and check"}<ArrowRight size={16} aria-hidden="true" /></button>}
          {step === 3 && <button type="button" className="ll-button" disabled={pending} onClick={() => void finish()}>{pending ? "Finishing…" : "Open Leaflogue"}<Check size={16} aria-hidden="true" /></button>}
        </footer>
      {confirmDialog}
    </dialog>
  );
}

function Choice({ icon: Icon, title, copy, value, selected, onSelect }: {
  readonly icon: typeof HardDrive;
  readonly title: string;
  readonly copy: string;
  readonly value: StorageChoice;
  readonly selected: StorageChoice;
  readonly onSelect: (value: StorageChoice) => void;
}) {
  return <label className={styles.choice}><input type="radio" name="setup-storage" checked={selected === value} onChange={() => onSelect(value)} /><Icon size={20} aria-hidden="true" /><span><strong>{title}</strong><small>{copy}</small></span></label>;
}
