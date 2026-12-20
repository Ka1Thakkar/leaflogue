import { HIGHLIGHT_COLOURS } from "@leaflogue/contracts";
import { Menu, MenuItem } from "@leaflogue/ui";
import { useState } from "react";
import type { Highlight } from "@leaflogue/contracts";
import { Check } from "./icons";
import { useHighlightPalette, highlightColour, updateHighlightColour } from "./highlight-colours";
import styles from "./highlight-colours.module.css";

type Colour = typeof HIGHLIGHT_COLOURS[number];

/** A quote's colour, shown at once when changed and saved behind; one choice for every control that changes it. */
export interface ColourChoice {
  readonly selected: Colour;
  readonly choose: (colour: Colour) => void;
}

export function useHighlightColourChoice(highlight: Highlight, onSaved: () => void | Promise<void>, onError: (message: string) => void): ColourChoice {
  const [choice, setChoice] = useState<{ revision: number; colour: Colour }>();
  const selected = choice?.revision === highlight.revision ? choice.colour : highlightColour(highlight);
  async function save(colour: Colour) {
    onError(""); setChoice({ revision: highlight.revision, colour });
    try { await updateHighlightColour(highlight, colour); await onSaved(); }
    catch { setChoice(undefined); onError("The colour could not be saved. Refresh and try again."); }
  }
  return { selected, choose: (colour) => { if (colour !== selected) void save(colour); } };
}

/** The colours to choose from, as items of whichever menu holds them. */
export function HighlightColourItems({ colour }: { readonly colour: ColourChoice }) {
  const palette = useHighlightPalette();
  return HIGHLIGHT_COLOURS.map((option) => (
    <MenuItem key={option} onSelect={() => colour.choose(option)}>
      <span className={styles.dot} style={{ background: palette[option].ink }} aria-hidden="true" />
      {palette[option].name}
      {option === colour.selected && <Check size={15} aria-label="Current colour" style={{ marginLeft: "auto" }} />}
    </MenuItem>
  ));
}

/**
 * The colour a quote was kept in, as the dot that starts its source strip.
 * Given a choice, the dot is also a way to change it.
 */
export function HighlightColourDot({ highlight, colour }: { readonly highlight: Highlight; readonly colour?: ColourChoice }) {
  const palette = useHighlightPalette();
  const selected = colour?.selected ?? highlightColour(highlight);
  const name = `${palette[selected].name} highlight`;
  const dot = <span className={styles.dot} style={{ background: palette[selected].ink }} />;
  if (!colour) return <span className={styles.dotHolder} role="img" aria-label={name} title={name}>{dot}</span>;
  return (
    <Menu label="Highlight colour" trigger={
      <button type="button" className={styles.dotHolder} aria-label={`Highlight colour: ${palette[selected].name}`} title={name}>{dot}</button>
    }>
      <HighlightColourItems colour={colour} />
    </Menu>
  );
}
