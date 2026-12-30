/**
 * `next`, with every item that reads the same as before kept as the very
 * object it was. A list read again after one edit then redraws the one card
 * that changed rather than all of them, and none when nothing did.
 */
export function keepUnchanged<Item extends { readonly id: string }>(previous: readonly Item[] | undefined, next: readonly Item[]): readonly Item[] {
  if (!previous?.length) return next;
  const known = new Map(previous.map((item) => [item.id, item]));
  const kept = next.map((item) => {
    const before = known.get(item.id);
    return before && JSON.stringify(before) === JSON.stringify(item) ? before : item;
  });
  return kept.length === previous.length && kept.every((item, index) => item === previous[index]) ? previous : kept;
}
