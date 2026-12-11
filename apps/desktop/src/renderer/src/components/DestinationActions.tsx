import { useState } from "react";
/** `destination` may be read at click time, for a place that moves without re-rendering, like a reading position. */
export function DestinationActions({ destination: to }: { readonly destination: string | (() => string) }) {
  const destination = () => typeof to === "string" ? to : to();
  const [status, setStatus] = useState("");
  return <span className="ll-destination-links">
    {window.leaflogue.windows
      ? <button type="button" className="ll-text-button" onClick={() => { void window.leaflogue.windows!.open(destination()).catch(() => setStatus("Window could not be opened")); }}>Open in New Window</button>
      : <a href={typeof to === "string" ? to : window.location.hash} onClick={(event) => { event.currentTarget.href = destination(); }} target="_blank" rel="noopener noreferrer">Open in New Tab</a>}
    {/* The desktop app's pages have no address another app can open, so only the web offers a link to copy. */}
    {!window.leaflogue.windows && <button type="button" className="ll-text-button" onClick={() => { const url = new URL(window.location.href); url.hash = destination(); void navigator.clipboard.writeText(url.href).then(() => setStatus("Link copied"), () => setStatus("Link could not be copied")); }}>Copy link</button>}
    <span role="status" className="ll-muted">{status}</span>
  </span>;
}
