/** A local calendar day (`YYYY-MM-DD`) as a date at local midnight. */
export function parseDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, (month ?? 1) - 1, date ?? 1);
}

export function formatDay(day: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return parseDay(day).toLocaleDateString(undefined, options);
}
