/** Small text and calendar helpers the statistics and widgets share. */

/** Long passages and notes are cut here for the dashboard; the work's page has the rest. */
const EXCERPT = 280;

/** A passage cut at a word near the limit, with an ellipsis when it was cut. */
export function excerpt(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= EXCERPT) return trimmed;
  const cut = trimmed.slice(0, EXCERPT);
  const space = cut.lastIndexOf(" ");
  // The ellipsis stands in for a stop or comma it lands on, so it never reads as "green.…".
  return `${(space > EXCERPT * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:…]+$/u, "")}…`;
}

/** The reader's own calendar day, in this computer's time zone, as `YYYY-MM-DD`. */
export function dayKey(at: number | Date): string {
  const date = typeof at === "number" ? new Date(at) : at;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
