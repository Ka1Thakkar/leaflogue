import type { ReactNode } from "react";
import styles from "./chat-frame.module.css";

/** Keep transport diagnostics available without making them the conversation. */
export function ChatError({ message, actions }: { readonly message: string; readonly actions?: ReactNode }) {
  const signedOut = /failed to authenticate|cannot be renewed|not logged in|signed out|token.{0,30}expired/iu.test(message);
  const clean = message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u, "");
  return <div className={styles.error} role="alert">
    <strong>{signedOut ? "This connection needs you to sign in again" : "The reply couldn't be completed"}</strong>
    <p>{signedOut ? "Sign in again with the account used by this connection, or choose another connection below." : clean.slice(0, 200)}</p>
    {actions && <div>{actions}</div>}
    <details><summary>Technical details</summary><pre>{message}</pre></details>
  </div>;
}
