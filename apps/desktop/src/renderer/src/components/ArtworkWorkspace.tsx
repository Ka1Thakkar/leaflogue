import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { ResolvedCoverImage } from "@leaflogue/contracts";
import styles from "./art-stage.module.css";

const ArtworkContext = createContext<((art: ResolvedCoverImage | undefined) => void) | undefined>(undefined);

export function ArtworkWorkspace({ children }: { readonly children: ReactNode }) {
  const [art, setArt] = useState<ResolvedCoverImage>();
  const style = art ? { "--art": `url(${JSON.stringify(art.url)})`, "--tint": art.accent } as CSSProperties : undefined;
  return <ArtworkContext.Provider value={setArt}>
    <div data-artwork-workspace className={styles.workspace} style={style}>
      <div className={styles.stage} data-shared-art-stage aria-hidden="true" />
      {children}
    </div>
  </ArtworkContext.Provider>;
}

export function useWorkspaceArtwork(art: ResolvedCoverImage | undefined): boolean {
  const publish = useContext(ArtworkContext);
  useEffect(() => {
    publish?.(art);
    return () => publish?.(undefined);
  }, [publish, art]);
  return publish !== undefined;
}
