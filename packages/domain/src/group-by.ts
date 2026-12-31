/**
 * Rows by key, each group in the order the rows came. `Map.groupBy` does the
 * same, but a host's Convex deployment is type-checked against ES2022.
 */
export function groupBy<T>(rows: Iterable<T>, keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
