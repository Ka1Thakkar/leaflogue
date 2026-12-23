import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { aiEffortLevels, aiModelName, aiProvider, aiProviderName } from "@leaflogue/ai";
import type { AiChoice, AiConfigurationSummary, AiConnectionSummary, AiEffort } from "@leaflogue/contracts";
import { Icon, PickerPopover, SlideMarker } from "@leaflogue/ui";
import { ProviderIcon } from "./ProviderIcon";
import styles from "./ai-choice-picker.module.css";

/**
 * Make a connection, model and effort the library's AI choice: the model and
 * effort are kept on the connection, then the connection is selected.
 */
export async function saveAiChoice(connection: AiConnectionSummary, model: string, enabled: boolean, effort: AiEffort | undefined = connection.selectedEffort): Promise<AiConfigurationSummary> {
  if (model !== connection.selectedModel || effort !== connection.selectedEffort) {
    await window.leaflogue.ai.saveConnection({ id: connection.id, provider: connection.provider, label: connection.label, model, effort: effort ?? null });
  }
  return window.leaflogue.ai.save({ enabled, selectedConnection: connection.id });
}

/** How a connection reads in a list: its name, and its provider when the name does not already say it. */
export function aiConnectionName(connection: Pick<AiConnectionSummary, "label" | "provider">): string {
  const provider = aiProviderName(connection.provider);
  return connection.label === provider ? provider : `${connection.label} · ${provider}`;
}

/** The letter that tells two accounts of one provider apart on their icons. */
function accountInitial(connection: AiConnectionSummary): string {
  return connection.label === aiProviderName(connection.provider) ? "" : (connection.label.trim()[0] ?? "").toLocaleUpperCase();
}

const EFFORT_NAMES: Readonly<Record<AiEffort, string>> = { low: "Low", medium: "Medium", high: "High" };

/** Which model answered, in the reader's words, "Haiku 5.5 · High effort", and through which account. */
export function aiChoiceDescription(connection: AiConnectionSummary, model: string, effort: AiEffort | undefined = connection.selectedEffort): { readonly model: string; readonly account: string } {
  const sent = aiEffortLevels(connection.provider, model).includes(effort as AiEffort) ? effort : undefined;
  return { model: [aiModelName(model), ...(sent ? [`${EFFORT_NAMES[sent]} effort`] : [])].join(" · "), account: aiConnectionName(connection) };
}

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

interface Row { readonly connection: AiConnectionSummary; readonly model: string }

/** A provider's mark, with the account's initial when the reader has several accounts with that provider. */
function ConnectionMark({ connection, badge }: { readonly connection: AiConnectionSummary; readonly badge: boolean }) {
  const initial = badge ? accountInitial(connection) : "";
  return <span className={styles.mark}>
    <ProviderIcon provider={connection.provider} />
    {initial && <span className={styles.badge} aria-hidden="true">{initial}</span>}
  </span>;
}

/** A subscription's CLI, which can say which models its account has; undefined for an API or where no CLI can run. */
const modelLister = (connection: AiConnectionSummary | undefined) =>
  connection && window.leaflogue.ai.listModels ? aiProvider(connection.provider)?.cli : undefined;

/** What a subscription's CLI has said: its last list, whether it stayed silent since, and whether it is being asked now. */
interface Report { readonly models?: readonly string[]; readonly silent?: boolean; readonly asking?: boolean }

/** The program and account a connection stands for, so what one account said is never shown for another. */
const accountKey = (connection: AiConnectionSummary) => JSON.stringify([connection.id,
  connection.claudeCommand, connection.claudeConfigDirectory, connection.codexCommand, connection.codexConfigDirectory]);

function useReportedModels() {
  const [reports, setReports] = useState<Readonly<Record<string, Report>>>({});
  function ask(connection: AiConnectionSummary | undefined, refresh = false) {
    if (!connection || !modelLister(connection)) return;
    const key = accountKey(connection);
    const note = (change: Report) => setReports((before) => ({ ...before, [key]: { ...before[key], ...change } }));
    note({ asking: true });
    void window.leaflogue.ai.listModels!(connection.id, refresh).catch(() => null)
      .then((models) => note({ asking: false, silent: !models, ...(models ? { models } : {}) }));
  }
  return { report: (connection: AiConnectionSummary): Report => reports[accountKey(connection)] ?? {}, ask };
}

/**
 * Which connection and model answer: the Assistant composer, Explain and
 * Settings share it. One button shows the account and model; it opens a
 * popover with the accounts down the side (so two subscriptions to one
 * provider sit next to each other, told apart by their initials), a search
 * across every account's models, and ⌘1–⌘9 for the first nine.
 *
 * A subscription's models come from its own CLI, asked when its list is
 * opened, or when a search starts for each one the reader has accepted; the
 * built-in list shows until it answers, and when it does not.
 *
 * The composer leaves out connections without a key; Settings lists them all,
 * since a key can be added after choosing.
 */
export function AiChoicePicker({ connections, value, onChange, disabled, compact = false, label = "Answer with", usableOnly = true, connectionProps }: {
  readonly connections: readonly AiConnectionSummary[];
  readonly value: AiChoice;
  readonly onChange: (choice: AiChoice) => void;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly label?: string;
  readonly usableOnly?: boolean;
  /** Extra attributes for the button, such as a Settings search anchor. */
  readonly connectionProps?: Readonly<Record<string, string>>;
}) {
  const usable = useMemo(() => usableOnly ? connections.filter(({ credential }) => credential !== "missing") : connections, [connections, usableOnly]);
  const current = usable.find(({ id }) => id === value.connectionId);
  const [open, setOpen] = useState(false);
  const [railId, setRailId] = useState(value.connectionId);
  const [query, setQuery] = useState("");
  // The row the reader moved to, by what it is: a list arriving late must not change what Enter picks.
  const [highlighted, setHighlighted] = useState<Row>();
  const { report, ask } = useReportedModels();
  const list = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const listId = useId();

  // An initial is only worth showing when a provider has more than one account.
  const shared = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { provider } of usable) counts.set(provider, (counts.get(provider) ?? 0) + 1);
    return (connection: AiConnectionSummary) => (counts.get(connection.provider) ?? 0) > 1;
  }, [usable]);

  const railed = usable.find(({ id }) => id === railId) ?? current ?? usable[0];
  const search = query.trim().toLocaleLowerCase();
  const inUse = (connection: AiConnectionSummary) => connection.id === value.connectionId ? value.model : connection.selectedModel;
  // The model in use stays listed when the CLI no longer offers it: the reader replaces it, never Leaflogue.
  const rowsOf = (connection: AiConnectionSummary): Row[] => {
    const models = report(connection).models ?? connection.models;
    const kept = inUse(connection);
    return (models.includes(kept) ? models : [...models, kept]).map((model) => ({ connection, model }));
  };
  const withdrawn = ({ connection, model }: Row) => report(connection).models?.includes(model) === false;
  const rows: Row[] = search
    // Models by name or ID; the accounts are on the rail.
    ? usable.flatMap(rowsOf).filter(({ model }) => `${aiModelName(model)} ${model}`.toLocaleLowerCase().includes(search))
    : railed ? rowsOf(railed) : [];
  // Until the reader moves: the first match of a search, or the model in use.
  const moved = highlighted ? rows.findIndex(({ connection, model }) => connection.id === highlighted.connection.id && model === highlighted.model) : -1;
  const active = moved >= 0 ? moved : search ? 0 : Math.max(0, rows.findIndex(({ connection, model }) => model === inUse(connection)));

  function browse(connection: AiConnectionSummary | undefined) {
    setRailId(connection?.id ?? "");
    setQuery("");
    setHighlighted(undefined);
    ask(connection);
  }

  function find(text: string) {
    // A search covers every account, so each accepted one is asked as it starts; answers already given are remembered.
    if (!search && text.trim()) for (const connection of usable) if (connection.consented) ask(connection);
    setQuery(text);
    setHighlighted(undefined);
  }

  function show(next: boolean) {
    if (next) browse(current ?? usable[0]);
    setOpen(next);
  }

  // How hard the chosen model thinks, for a model that has the setting.
  const efforts = current ? aiEffortLevels(current.provider, value.model) : [];
  const effort = efforts.length ? value.effort ?? current?.selectedEffort : undefined;
  const choose = (next: AiChoice) => onChange({ ...next, ...(next.effort ? { effort: next.effort } : {}) });

  function pick(row: Row | undefined) {
    if (!row) return;
    setOpen(false);
    // A different connection brings its own effort; the same one keeps the reader's.
    const kept = row.connection.id === value.connectionId ? effort : row.connection.selectedEffort;
    if (row.connection.id !== value.connectionId || row.model !== value.model) choose({ connectionId: row.connection.id, model: row.model, ...(kept ? { effort: kept } : {}) });
  }

  function move(to: number) {
    const next = Math.min(Math.max(to, 0), rows.length - 1);
    setHighlighted(rows[next]);
    list.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) { event.preventDefault(); pick(rows[Number(event.key) - 1]); return; }
    if (event.key === "ArrowDown") { event.preventDefault(); move(active + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); move(active - 1); }
    else if (event.key === "Home" && event.target === list.current) { event.preventDefault(); move(0); }
    else if (event.key === "End" && event.target === list.current) { event.preventDefault(); move(rows.length - 1); }
    else if (event.key === "Enter" && (event.target as HTMLElement).getAttribute("role") === "combobox") { event.preventDefault(); pick(rows[active]); }
  }

  const cli = modelLister(railed);
  const heard = railed ? report(railed) : {};
  const name = current ? `${aiConnectionName(current)}, ${aiModelName(value.model)}${effort ? `, ${EFFORT_NAMES[effort]} effort` : ""}` : "Choose a model";
  const trigger = <button type="button" {...connectionProps} className={`${styles.trigger} ${compact ? styles.compact : ""}`} disabled={disabled || usable.length === 0}
    aria-label={`${label}: ${name}`} title={name} data-ai-choice="">
    {current && <ConnectionMark connection={current} badge={shared(current)} />}
    <span className={styles.triggerText}>
      {!compact && current && <span className={styles.triggerAccount}>{aiConnectionName(current)}</span>}
      <span className={styles.triggerModel}>{current ? aiModelName(value.model) : "Choose a model"}{effort && <span className={styles.triggerEffort}> · {EFFORT_NAMES[effort]}</span>}</span>
    </span>
    <Icon name="chevron-down" aria-hidden="true" />
  </button>;

  return <PickerPopover label={label} trigger={trigger} open={open} onOpenChange={show} className={styles.popup} align="start" side={compact ? "top" : "bottom"}
    onOpenAutoFocus={(event) => { event.preventDefault(); searchBox.current?.focus(); }}>
    <div className={styles.panel} onKeyDown={onKeyDown}>
      {usable.length > 1 && <div className={styles.rail} role="group" aria-label="Accounts">
        <SlideMarker />
        {usable.map((connection) => <button type="button" key={connection.id} className={styles.railItem}
          aria-pressed={!search && connection.id === railed?.id} data-current={connection.id === value.connectionId ? "" : undefined}
          aria-label={aiConnectionName(connection)} title={`${aiConnectionName(connection)}${connection.credential === "missing" ? " (no key yet)" : ""}`}
          onClick={() => browse(connection)}>
          <ConnectionMark connection={connection} badge={shared(connection)} />
        </button>)}
      </div>}
      <div className={styles.main}>
        <input ref={searchBox} className={styles.search} type="text" role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined} aria-label="Search models" placeholder="Search models…"
          value={query} onChange={(event) => find(event.target.value)} />
        {!search && railed && <div className={styles.heading}>
          <p>{aiConnectionName(railed)}{railed.credential === "missing" && <span className={styles.warning}> · no key yet</span>}</p>
          {cli && <button type="button" className={styles.refresh} aria-label={`Ask ${cli.program} for its models again`} title={`Ask ${cli.program} for its models again`}
            // Not `disabled`, which would drop keyboard focus out of the picker.
            aria-disabled={heard.asking === true} onClick={() => { if (!heard.asking) ask(railed, true); }}><Icon name="sync" size={13} aria-hidden="true" /></button>}
        </div>}
        {/* Always there for a subscription, so a screen reader hears the words arrive. */}
        {!search && cli && <p className={styles.note} role="status">
          {heard.silent ? `${cli.program} didn’t list its models. ${heard.models ? "These are from the last time it did." : "These are the usual ones."}` : ""}
        </p>}
        <div ref={list} id={listId} className={styles.list} role="listbox" aria-label="Models" tabIndex={-1}>
          {rows.map((row, index) => {
            const chosen = row.connection.id === value.connectionId && row.model === value.model;
            return <div key={`${row.connection.id}\u0000${row.model}`} id={`${listId}-${index}`} role="option" aria-selected={chosen}
              data-index={index} data-connection={row.connection.id} data-value={row.model} data-active={index === active ? "" : undefined}
              className={styles.option} title={row.model} onMouseMove={() => { if (moved !== index) setHighlighted(row); }} onClick={() => pick(row)}>
              {search && <ConnectionMark connection={row.connection} badge={shared(row.connection)} />}
              <span className={styles.optionText}>
                <span>{aiModelName(row.model)}</span>
                {search && usable.length > 1 && <small>{aiConnectionName(row.connection)}</small>}
                {withdrawn(row) && <small>{aiProvider(row.connection.provider)?.cli?.program} doesn’t offer this now</small>}
              </span>
              {chosen && <Icon name="check" className={styles.check} aria-hidden="true" />}
              {index < 9 && <kbd className={styles.shortcut} aria-hidden="true">{MAC ? "⌘" : "Ctrl "}{index + 1}</kbd>}
            </div>;
          })}
          {!rows.length && <p className={styles.empty}>No models match “{query.trim()}”.</p>}
        </div>
        {efforts.length > 0 && current && <div className={styles.effort} role="radiogroup" aria-label={`Effort for ${aiModelName(value.model)}`}>
          <SlideMarker />
          <span className={styles.effortLabel} aria-hidden="true">Effort</span>
          {([undefined, ...efforts] as const).map((level) => <button type="button" key={level ?? "auto"} role="radio" aria-checked={effort === level}
            className={styles.effortOption} title={level ? `${EFFORT_NAMES[level]} effort` : "The model's own default"}
            onClick={() => { if (effort !== level) choose({ connectionId: value.connectionId, model: value.model, ...(level ? { effort: level } : {}) }); }}>
            {level ? EFFORT_NAMES[level] : "Auto"}
          </button>)}
        </div>}
      </div>
    </div>
  </PickerPopover>;
}
