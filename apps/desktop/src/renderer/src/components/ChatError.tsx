import type { ReactNode } from "react";
import { readAiFailure, type AiFailureCode } from "@leaflogue/ai";
import styles from "./chat-frame.module.css";
import { ipcErrorMessage } from "../ipc-error";

/** What each kind of failure means to the reader; the main process decides the kind. */
const HEADINGS: Readonly<Record<AiFailureCode, string>> = {
  "signed-out": "This connection needs you to sign in again",
  "not-found": "This connection's program isn't on this computer",
  timeout: "The reply took too long",
  cancelled: "The reply was stopped",
  "rate-limit": "This connection has reached its limit for now",
  failed: "The reply couldn't be completed",
};

/** Keep transport diagnostics available without making them the conversation. */
export function ChatError({ message, actions }: { readonly message: string; readonly actions?: ReactNode }) {
  const { code, detail } = readAiFailure(ipcErrorMessage(message));
  return <div className={styles.error} role="alert">
    <strong>{HEADINGS[code]}</strong>
    <p>{code === "signed-out" ? "Sign in again with the account used by this connection, or choose another connection below." : detail.slice(0, 200)}</p>
    {actions && <div>{actions}</div>}
    <details><summary>Technical details</summary><pre>{detail}</pre></details>
  </div>;
}
