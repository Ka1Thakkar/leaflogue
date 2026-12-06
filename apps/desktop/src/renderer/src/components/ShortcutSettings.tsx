import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  chordFromKeyPress, formatChord, reservedShortcutReason, resolveShortcuts, shortcutConflict, shortcutDefinition,
  type ShortcutBindings, type ShortcutId,
} from "@leaflogue/contracts";
import { settingAnchor } from "../palette/settings-index";
import { Keys, shortcutGroups } from "../shortcuts/HelpSheet";
import { useShortcuts } from "../shortcuts/ShortcutProvider";
import styles from "./shortcut-settings.module.css";

const MODIFIER_KEYS = new Set(["Meta", "Control", "Alt", "Shift", "AltGraph", "CapsLock", "Fn"]);

/** Keys the reader pressed that another action already has, waiting for them to choose. */
interface Clash {
  readonly id: ShortcutId;
  readonly chord: string;
  readonly other: ShortcutId;
}

/**
 * Settings › Keyboard shortcuts: every action with its keys. Choose the keys
 * to record new ones; Esc stops. Keys another action uses are never taken
 * silently: the reader swaps them, moves them here, or cancels.
 */
export function ShortcutSettings() {
  const { bindings, mac, save } = useShortcuts();
  const [recording, setRecording] = useState<ShortcutId>();
  const [clash, setClash] = useState<Clash>();
  const [notice, setNotice] = useState<{ readonly id: ShortcutId; readonly text: string }>();
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const show = (chord: string) => formatChord(chord, mac);
  const changed = Object.keys(bindings).some((id) => bindings[id as ShortcutId] !== shortcutDefinition(id as ShortcutId).keys);

  async function keep(next: ShortcutBindings, message: string) {
    setPending(true);
    setStatus("");
    try {
      await save(next);
      setStatus(message);
    } catch {
      setStatus("Your shortcuts couldn't be saved. Nothing was changed; try again.");
    } finally {
      setPending(false);
    }
  }

  /** Give an action these keys, unless another action has them: then ask. */
  function propose(id: ShortcutId, chord: string | null) {
    setRecording(undefined);
    setNotice(undefined);
    setClash(undefined);
    if (chord === bindings[id]) return;
    const other = chord === null ? undefined : shortcutConflict(bindings, id, chord);
    if (other && chord) { setClash({ id, chord, other }); return; }
    const label = shortcutDefinition(id).label;
    void keep({ ...bindings, [id]: chord }, chord === null ? `${label} has no shortcut now.` : `${label} is now ${show(chord)}.`);
  }

  function record(id: ShortcutId, event: ReactKeyboardEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (MODIFIER_KEYS.has(event.key)) return;
    if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      setRecording(undefined);
      setNotice(undefined);
      return;
    }
    const chord = chordFromKeyPress(event.nativeEvent, mac);
    const reason = chord ? reservedShortcutReason(chord, mac) : "Leaflogue can't use that key. Try a letter, number or symbol.";
    if (reason || !chord) { setNotice({ id, text: `${reason} Try other keys, or press Esc to stop.` }); return; }
    propose(id, chord);
  }

  function resolve(choice: "swap" | "move") {
    if (!clash) return;
    const { id, chord, other } = clash;
    const label = shortcutDefinition(id).label;
    const otherLabel = shortcutDefinition(other).label;
    const previous = bindings[id];
    setClash(undefined);
    if (choice === "swap" && previous) {
      void keep({ ...bindings, [id]: chord, [other]: previous }, `Swapped: ${label} is ${show(chord)} and ${otherLabel} is ${show(previous)}.`);
    } else {
      void keep({ ...bindings, [id]: chord, [other]: null }, `${label} is now ${show(chord)}. ${otherLabel} has no shortcut now.`);
    }
  }

  return (
    <section id="settings-shortcuts" className={`ui-panel ${styles.panel}`} aria-labelledby="settings-shortcuts-title" {...settingAnchor("shortcuts")}>
      <div className="ui-panel-head">
        <h2 id="settings-shortcuts-title" className="ui-label">Keyboard shortcuts</h2>
        <button type="button" className="ll-button-secondary" disabled={!changed || pending} onClick={() => { setClash(undefined); void keep(resolveShortcuts(), "Every shortcut is back to its original keys."); }}>
          Reset all
        </button>
      </div>
      <p className={`ui-sub ${styles.intro}`}>Choose the keys beside an action, then press the new ones. Esc stops without changing anything.</p>
      {shortcutGroups(true).map(({ group, shortcuts }) => (
        <div key={group} className={styles.group} role="group" aria-labelledby={`shortcut-group-${group.replace(/\s/gu, "-")}`}>
          <h3 id={`shortcut-group-${group.replace(/\s/gu, "-")}`} className="ui-label">{group}</h3>
          {shortcuts.map(({ id, label, keys: original }) => {
            const chord = bindings[id];
            const active = recording === id;
            return (
              <div key={id} className={styles.row} data-shortcut={id}>
                <span className={styles.label}>{label}</span>
                <button
                  type="button"
                  className={styles.record}
                  data-recording={active ? "" : undefined}
                  disabled={pending}
                  aria-label={active ? `Recording new keys for ${label}. Press Esc to stop.` : `${label}: ${chord ? show(chord) : "no shortcut"}. Change`}
                  onClick={() => { setClash(undefined); setNotice(undefined); setRecording(active ? undefined : id); }}
                  onKeyDown={active ? (event) => record(id, event) : undefined}
                  onBlur={active ? () => setRecording(undefined) : undefined}
                >
                  {active ? <span className={styles.prompt}>Press keys…</span> : <Keys chord={chord} mac={mac} />}
                </button>
                <span className={styles.actions}>
                  {chord !== original && <button type="button" className="ll-text-button" disabled={pending} onClick={() => propose(id, original)}>Reset</button>}
                  {chord && <button type="button" className="ll-text-button" disabled={pending} onClick={() => propose(id, null)}>Remove</button>}
                </span>
                {notice?.id === id && <p className={styles.notice} role="alert">{notice.text}</p>}
                {clash?.id === id && (
                  <div className={styles.clash} role="alert">
                    <p>
                      {show(clash.chord)} is already used for {shortcutDefinition(clash.other).label}.{" "}
                      {chord
                        ? `Swap them to give ${shortcutDefinition(clash.other).label} ${show(chord)}, or use ${show(clash.chord)} here and leave it without a shortcut.`
                        : `Use it here and ${shortcutDefinition(clash.other).label} will have no shortcut.`}
                    </p>
                    <div className={styles.choices}>
                      {chord && <button type="button" className="ll-button-secondary" onClick={() => resolve("swap")}>Swap them</button>}
                      <button type="button" className="ll-button-secondary" onClick={() => resolve("move")}>Use it here instead</button>
                      <button type="button" className="ll-text-button" onClick={() => setClash(undefined)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <p className={styles.status} role="status">{status}</p>
    </section>
  );
}
