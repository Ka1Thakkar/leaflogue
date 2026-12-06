import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";

/** Leaflogue's accents, in the app's order. Their colours live in styles/accents.css. */
export const ACCENTS = [
  { id: "blue", name: "Blue" },
  { id: "red", name: "Red" },
  { id: "gold", name: "Yellow" },
  { id: "green", name: "Green" },
  { id: "purple", name: "Purple" },
] as const;
export type AccentId = (typeof ACCENTS)[number]["id"];

/** With nothing chosen the site wears red, the Salon's own colour. */
const DEFAULT_ACCENT: AccentId = "red";
const STORAGE_KEY = "leaflogue-accent";
const eventName = "leaflogue-docs-accent";
let memoryAccent: AccentId = DEFAULT_ACCENT;

const isAccent = (value: unknown): value is AccentId => ACCENTS.some(accent => accent.id === value);
const read = (): AccentId => {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isAccent(value) ? value : memoryAccent;
  } catch { return memoryAccent; }
};
const subscribe = (notify: () => void) => {
  window.addEventListener("storage", notify);
  window.addEventListener(eventName, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(eventName, notify);
  };
};

function choose(accent: AccentId) {
  memoryAccent = accent;
  try { localStorage.setItem(STORAGE_KEY, accent); } catch { /* The current page still changes when storage is unavailable. */ }
  document.documentElement.dataset.accent = accent;
  window.dispatchEvent(new Event(eventName));
}

/**
 * A swatch in the header that opens Leaflogue's five accents. Choosing one
 * recolours the whole site (and its app screenshots), and is remembered.
 */
export default function AccentPicker() {
  const accent = useSyncExternalStore(subscribe, read, () => DEFAULT_ACCENT);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const current = ACCENTS.find(item => item.id === accent) ?? ACCENTS[1];

  useEffect(() => { document.documentElement.dataset.accent = accent; }, [accent]);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) {
        setOpen(false);
        if (event instanceof KeyboardEvent) button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  // Arrow keys move through the swatches, as in any radio group.
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = ACCENTS.findIndex(item => item.id === accent);
    const next = ACCENTS[(index + step + ACCENTS.length) % ACCENTS.length]!;
    choose(next.id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>(`[data-accent-option="${next.id}"]`)?.focus());
  };

  return <div className="salon-accent" ref={root}>
    <button ref={button} type="button" className="salon-accent-toggle" aria-expanded={open} aria-controls={panelId}
      aria-label={`Accent colour: ${current.name}`} title="Accent colour" onClick={() => setOpen(value => !value)}>
      <span className="salon-accent-dot" aria-hidden="true" />
    </button>
    {open && <div className="salon-accent-panel" id={panelId}>
      <p className="salon-accent-label" id={`${panelId}-label`}>Accent</p>
      <div role="radiogroup" aria-labelledby={`${panelId}-label`} onKeyDown={move}>
        {ACCENTS.map(item => <button key={item.id} type="button" role="radio" aria-checked={item.id === accent} tabIndex={item.id === accent ? 0 : -1}
          data-accent-option={item.id} className="salon-accent-option" title={item.name} onClick={() => choose(item.id)}>
          <span className="salon-accent-swatch" aria-hidden="true" /><span className="salon-accent-name">{item.name}</span>
        </button>)}
      </div>
    </div>}
  </div>;
}
