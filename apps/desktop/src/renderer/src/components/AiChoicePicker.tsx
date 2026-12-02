import { aiModelName, aiProviderName } from "@leaflogue/ai";
import type { AiChoice, AiConfigurationSummary, AiConnectionSummary } from "@leaflogue/contracts";
import { Select, SelectItem } from "@leaflogue/ui";
import { ProviderIcon } from "./ProviderIcon";
import styles from "./ai-choice-picker.module.css";

/** How a connection reads in a list: its name, and its provider when the name does not already say it. */
/** Make a connection and model the library's AI choice: the model is kept on the connection, then the connection is selected. */
export async function saveAiChoice(connection: AiConnectionSummary, model: string, enabled: boolean): Promise<AiConfigurationSummary> {
  if (model !== connection.selectedModel) await window.leaflogue.ai.saveConnection({ id: connection.id, provider: connection.provider, label: connection.label, model });
  return window.leaflogue.ai.save({ enabled, selectedConnection: connection.id });
}

export function aiConnectionName(connection: Pick<AiConnectionSummary, "label" | "provider">): string {
  const provider = aiProviderName(connection.provider);
  return connection.label === provider ? provider : `${connection.label} · ${provider}`;
}

/**
 * Which connection and model answer: the Assistant composer and Settings share
 * it. The composer leaves out connections without a key; Settings lists them
 * all, since a key can be added after choosing.
 */
export function AiChoicePicker({ connections, value, onChange, disabled, compact = false, label = "Answer with", usableOnly = true, connectionProps }: {
  readonly connections: readonly AiConnectionSummary[];
  readonly value: AiChoice;
  readonly onChange: (choice: AiChoice) => void;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly label?: string;
  readonly usableOnly?: boolean;
  /** Extra attributes for the connection select, such as a Settings search anchor. */
  readonly connectionProps?: Readonly<Record<string, string>>;
}) {
  const usable = usableOnly ? connections.filter(({ credential }) => credential !== "missing") : connections;
  const connection = usable.find(({ id }) => id === value.connectionId);
  return (
    <div className={`${styles.picker} ${compact ? styles.compact : ""}`} role="group" aria-label={label}>
      <Select className={styles.select} {...connectionProps} aria-label="AI connection" aria-description={connection ? aiConnectionName(connection) : undefined} title={connection ? aiConnectionName(connection) : "Choose connection"} valueLabel={compact && connection ? <ProviderIcon provider={connection.provider} /> : undefined} value={value.connectionId} disabled={disabled} onValueChange={(connectionId) => {
        const next = usable.find(({ id }) => id === connectionId);
        if (next) onChange({ connectionId, model: next.selectedModel });
      }}>
        {usable.map((item) => <SelectItem value={item.id} key={item.id}><span className={styles.connectionOption}><ProviderIcon provider={item.provider} />{aiConnectionName(item)}</span></SelectItem>)}
      </Select>
      <Select className={styles.select} aria-label="AI model" value={value.model} disabled={disabled || !connection} onValueChange={(model) => onChange({ connectionId: value.connectionId, model })}>
        {connection?.models.map((model) => <SelectItem value={model} key={model} title={model}>{aiModelName(model)}</SelectItem>)}
      </Select>
    </div>
  );
}
