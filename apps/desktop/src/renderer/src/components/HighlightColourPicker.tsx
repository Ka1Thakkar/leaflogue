import { HIGHLIGHT_COLOURS } from "@leaflogue/contracts";
import { Menu, MenuItem } from "@leaflogue/ui";
import { useState } from "react";
import type { Highlight } from "@leaflogue/contracts";
import { Check } from "./icons";
import { useHighlightPalette, highlightColour, updateHighlightColour } from "./highlight-colours";
import styles from "./highlight-colours.module.css";

/**
 * The colour a quote was kept in, as the dot that starts its source strip.
 * Where the quote can be changed, the dot is also the way to change it.
 */
export function HighlightColourDot({ highlight, readOnly, onSaved, onError }: {
  readonly highlight: Highlight;
  readonly readOnly: boolean;
  readonly onSaved?: () => void | Promise<void>;
  readonly onError: (message: string) => void;
}) {
  const [choice, setChoice] = useState<{ revision: number; colour: typeof HIGHLIGHT_COLOURS[number] }>();
  const selected = choice?.revision === highlight.revision ? choice.colour : highlightColour(highlight);
  const palette = useHighlightPalette();
  const name = `${palette[selected].name} highlight`;
  async function save(colour: typeof HIGHLIGHT_COLOURS[number]) {
    onError(""); setChoice({ revision: highlight.revision, colour });
    try { await updateHighlightColour(highlight, colour); await onSaved?.(); }
    catch { setChoice(undefined); onError("The colour could not be saved. Refresh and try again."); }
  }
  const dot = <span className={styles.dot} style={{ background: palette[selected].ink }} />;
  if (readOnly) return <span className={styles.dotHolder} role="img" aria-label={name} title={name}>{dot}</span>;
  return (
    <Menu label="Highlight colour" trigger={
      <button type="button" className={styles.dotHolder} aria-label={`Highlight colour: ${palette[selected].name}`} title={name}>{dot}</button>
    }>
      {HIGHLIGHT_COLOURS.map((colour) => (
        <MenuItem key={colour} onSelect={() => { if (colour !== selected) void save(colour); }}>
          <span className={styles.dot} style={{ background: palette[colour].ink }} aria-hidden="true" />
          {palette[colour].name}
          {colour === selected && <Check size={15} aria-label="Current colour" style={{ marginLeft: "auto" }} />}
        </MenuItem>
      ))}
    </Menu>
  );
}
