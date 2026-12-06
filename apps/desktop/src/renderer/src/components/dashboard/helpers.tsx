import type { KeyboardEvent, ReactNode } from "react";

export function hourName(hour: number): string {
  const time = (value: number) => new Date(2000, 0, 1, value % 24).toLocaleTimeString(undefined, { hour: "numeric" });
  return `${time(hour)} – ${time(hour + 1)}`;
}

export function sub(text: string): ReactNode {
  return <span className="ui-sub">{text}</span>;
}

/** Escape answers the inner dialog without also ending dashboard customisation. */
export function keepEscapeInside(event: KeyboardEvent) {
  if (event.key === "Escape") event.stopPropagation();
}
