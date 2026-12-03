import { formatChord, SHORTCUT_GROUPS, SHORTCUTS, type ShortcutGroup } from "@leaflogue/contracts";
import { useHost } from "../host";
import { openSetting } from "../palette/settings-index";
import { SheetDialog } from "../components/shared";
import { useShortcuts } from "./ShortcutProvider";
import styles from "./shortcuts.module.css";

type Shortcut = (typeof SHORTCUTS)[number];

/** Keys as a key cap, or a quiet "None" for an action without any. */
export function Keys({ chord, mac }: { readonly chord: string | null; readonly mac: boolean }) {
  return chord ? <kbd className={styles.keys}>{formatChord(chord, mac)}</kbd> : <span className={styles.none}>None</span>;
}

/** The shortcuts this app offers, by group: the desktop app has a few the web app can't. */
export function shortcutGroups(desktop: boolean): readonly { readonly group: ShortcutGroup; readonly shortcuts: readonly Shortcut[] }[] {
  return SHORTCUT_GROUPS.map((group) => ({
    group,
    shortcuts: SHORTCUTS.filter((shortcut: Shortcut) => shortcut.group === group && (desktop || !("host" in shortcut))),
  })).filter(({ shortcuts }) => shortcuts.length > 0);
}

/** Every shortcut and its keys now, opened with ⌘/ (Ctrl+/). */
export function HelpSheet({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { bindings, mac, customisable } = useShortcuts();
  const desktop = useHost().kind === "desktop";
  return (
    <SheetDialog open={open} title="Keyboard shortcuts" onClose={onClose} className={styles.sheet}>
      <div className={styles.groups}>
        {shortcutGroups(desktop).map(({ group, shortcuts }) => (
          <section key={group} className={styles.group} aria-label={group}>
            <h3 className="ui-label">{group}</h3>
            <dl className={styles.list}>
              {shortcuts.map((shortcut) => (
                <div key={shortcut.id} className={styles.row}>
                  <dt>{shortcut.label}</dt>
                  <dd><Keys chord={bindings[shortcut.id]} mac={mac} /></dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {customisable && (
        <p className={styles.foot}>
          To change them, go to{" "}
          <button type="button" className="ll-text-button" onClick={() => { onClose(); openSetting({ id: "shortcuts" }); }}>Settings › Keyboard shortcuts</button>.
        </p>
      )}
    </SheetDialog>
  );
}
