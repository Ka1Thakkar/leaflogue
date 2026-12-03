/** Whether keys read as ⌘ and ⌥ here. The desktop app names its platform; a browser has only its own word for it. */
export function isMac(): boolean {
  const platform = document.documentElement.dataset.platform;
  if (platform) return platform === "darwin";
  return /mac|iphone|ipad/iu.test(navigator.platform ?? "");
}

const TYPING = 'input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
/** Inputs that take no typing: their keys are free for shortcuts. */
const NOT_TYPED = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/**
 * Whether a key press lands where someone is typing: a text field, a text
 * area, or editable text. Works on elements from the
 * reader's own document as well as the app's.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as (Element & { closest?: Element["closest"] }) | null;
  const field = element?.closest?.(TYPING);
  if (!field) return false;
  if (field.tagName === "INPUT") {
    const input = field as HTMLInputElement;
    return !NOT_TYPED.has(input.type) && !input.readOnly && !input.disabled;
  }
  return true;
}
