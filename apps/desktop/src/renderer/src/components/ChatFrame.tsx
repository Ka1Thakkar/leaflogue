import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import styles from "./chat-frame.module.css";

/** One local scroll surface; the composer and provider controls never scroll away. Without controls there is no composer box. */
export function ChatFrame({ children, controls, revision }: { readonly children: ReactNode; readonly controls: ReactNode; readonly revision: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const bottom = () => { const element = viewport.current; if (element) element.scrollTop = element.scrollHeight; following.current = true; setAtEnd(true); };
  useLayoutEffect(() => { if (following.current) bottom(); }, [revision]);
  return <div className={styles.frame}>
    <div className={styles.messages} data-chat-scroll ref={viewport} onScroll={() => {
      const element = viewport.current;
      if (!element) return;
      following.current = element.scrollHeight - element.clientHeight - element.scrollTop < 64;
      setAtEnd(following.current);
    }}>{children}</div>
    {!atEnd && <button type="button" className={`ll-button-secondary ${styles.jump}`} onClick={bottom}>Jump to latest</button>}
    {controls !== null && controls !== undefined && controls !== false && <div className={styles.controls} data-chat-controls onSubmitCapture={() => { following.current = true; }}>{controls}</div>}
  </div>;
}
