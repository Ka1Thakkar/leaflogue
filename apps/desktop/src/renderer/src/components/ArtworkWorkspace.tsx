import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { ResolvedCoverImage } from "@leaflogue/contracts";
import styles from "./art-stage.module.css";

const ArtworkContext = createContext<{
  readonly publish: (art: ResolvedCoverImage | undefined) => void;
  /** Whether the page on show has published its work's art across the workspace. */
  readonly shown: boolean;
} | undefined>(undefined);

export function ArtworkWorkspace({ children }: { readonly children: ReactNode }) {
  const [art, setArt] = useState<ResolvedCoverImage>();
  const style = art ? artStyle(art) : undefined;
  return <ArtworkContext.Provider value={{ publish: setArt, shown: art !== undefined }}>
    <div data-artwork-workspace className={styles.workspace} style={style}>
      <div className={styles.stage} data-shared-art-stage aria-hidden="true" />
      {children}
    </div>
  </ArtworkContext.Provider>;
}

/** The custom properties a stage reads its art and tint from. */
export function artStyle(art: ResolvedCoverImage): CSSProperties {
  return { "--art": `url(${JSON.stringify(art.url)})`, "--tint": art.accent } as CSSProperties;
}

export function useWorkspaceArtwork(art: ResolvedCoverImage | undefined): boolean {
  const context = useContext(ArtworkContext);
  const publish = context?.publish;
  useEffect(() => {
    publish?.(art);
    return () => publish?.(undefined);
  }, [publish, art]);
  return publish !== undefined;
}

/**
 * The side panel's own art: its work's cover behind the panel alone, for
 * while the page beside it shows no work of its own (Writing, Threads,
 * Statistics…). When the page does, its art already spans both.
 */
export function PanelArtwork({ art }: { readonly art: ResolvedCoverImage | undefined }) {
  const shown = useContext(ArtworkContext)?.shown ?? false;
  if (!art || shown) return null;
  return <div className={`${styles.stage} ${styles.panelStage}`} data-panel-art-stage aria-hidden="true" style={artStyle(art)} />;
}
