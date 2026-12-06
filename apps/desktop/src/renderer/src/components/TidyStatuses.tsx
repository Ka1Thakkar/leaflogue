import { useState } from "react";
import type { BookId, ReadingStatus, Work } from "@leaflogue/contracts";
import { getWorkAdapter, type StatusSuggestion } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { countOf } from "./shared";
import { offerUndo } from "./undo";
import { announceAnnotationsChanged } from "./annotations-changed";
import styles from "./tidy-statuses.module.css";

const statusCount = (count: number) => `${count.toLocaleString()} ${count === 1 ? "status" : "statuses"}`;

const REASONS: Record<StatusSuggestion["reason"], string> = {
  "writing-while-unread": "Has quotes or reflections, but is marked as not started",
  "quiet-in-progress": "In progress, with nothing new for six months",
};

export interface StatusChange { readonly work: Work; readonly to: ReadingStatus }

/**
 * Set several works' statuses, with one Undo that puts each back. Works that
 * changed meanwhile are skipped and counted; `done` runs once either way.
 */
export async function applyStatusChanges(changes: readonly StatusChange[], done: () => void): Promise<number> {
  const applied: { id: BookId; from: ReadingStatus; revision: number }[] = [];
  let failed = 0;
  for (const { work, to } of changes) {
    if (!work.status || work.status === to) continue;
    try {
      const change = await window.leaflogue.works.setStatus({ id: work.id, status: to, expectedRevision: work.revision });
      if (change.changed) applied.push({ id: work.id, from: work.status, revision: change.work.revision });
    } catch { failed += 1; }
  }
  announceAnnotationsChanged();
  done();
  if (applied.length) offerUndo({
    message: `${statusCount(applied.length)} changed`,
    undo: async () => {
      let refused = 0;
      for (const { id, from, revision } of applied) {
        try { await window.leaflogue.works.setStatus({ id, status: from, expectedRevision: revision }); } catch { refused += 1; }
      }
      announceAnnotationsChanged();
      done();
      if (refused) throw new Error(`${refused} not restored`);
    },
    failed: "Some works changed again before Undo, so they kept their new status.",
  });
  return failed;
}

/** The suggested changes, each with its own status to choose and a box to leave it out. */
export function TidyStatuses({ suggestions, works, onDone }: {
  readonly suggestions: readonly StatusSuggestion[];
  readonly works: ReadonlyMap<string, Work>;
  readonly onDone: () => void;
}) {
  const [chosen, setChosen] = useState<ReadonlyMap<string, ReadingStatus | null>>(() => new Map(suggestions.map(({ id, to }) => [id, to])));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const included = suggestions.filter(({ id }) => chosen.get(id));
  const set = (id: string, to: ReadingStatus | null) => setChosen((current) => new Map(current).set(id, to));

  async function apply() {
    setPending(true);
    const failed = await applyStatusChanges(included.flatMap(({ id }) => {
      const work = works.get(id); const to = chosen.get(id);
      return work && to ? [{ work, to }] : [];
    }), onDone);
    setPending(false);
    if (failed) setError(`${countOf(failed, "work")} changed elsewhere and kept ${failed === 1 ? "its" : "their"} status.`);
  }

  return <div className={styles.tidy}>
    <p className="ll-muted">Statuses your quotes and reflections disagree with. Change any suggestion, or untick it to leave that work as it is.</p>
    <ul className={styles.list}>
      {suggestions.map((suggestion, index) => {
        const adapter = getWorkAdapter(suggestion.medium);
        // Suggestions come grouped by reason; each group opens with why.
        const heading = suggestion.reason !== suggestions[index - 1]?.reason ? suggestion.reason : undefined;
        const to = chosen.get(suggestion.id);
        const word = (status: ReadingStatus) => adapter.statuses.find(({ value }) => value === status)?.label ?? status;
        return <li key={suggestion.id} className={styles.row} data-off={to ? undefined : ""}>
          {heading && <p className={styles.reason}>{REASONS[heading]}</p>}
          <label className={styles.pick}>
            <input type="checkbox" checked={Boolean(to)} onChange={(event) => set(suggestion.id, event.target.checked ? suggestion.to : null)} />
            <span><strong>{suggestion.title}</strong><small>{adapter.label} · {word(suggestion.from)}</small></span>
          </label>
          <Select className={`ll-field ${styles.status}`} aria-label={`New status for ${suggestion.title}`} value={to ?? suggestion.to} disabled={!to || pending}
            onValueChange={(value) => set(suggestion.id, value as ReadingStatus)}>
            {adapter.statuses.filter(({ value }) => value !== suggestion.from).map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </Select>
        </li>;
      })}
    </ul>
    {error && <p className="ll-inline-error" role="alert">{error}</p>}
    <div className={styles.actions}>
      <button type="button" className="ll-button" disabled={!included.length || pending} onClick={() => void apply()}>
        {included.length ? `Change ${statusCount(included.length)}` : "Nothing chosen"}
      </button>
    </div>
  </div>;
}
