import type { AiProviderId, AiRuntimeProvider } from "./ai";
import type { AiEffort } from "./effort";

/** How a connection reaches its model: a provider's API with a key, a subscription CLI the reader signed in to, or the reader's own program. */
export type AiProviderKind = "api" | "subscription" | "agent";
/** What a connection of this provider asks for, beyond its name and model. */
export type AiConnectionField = "apiKey" | "endpoint" | "models" | "command" | "configDirectory" | "agentCommand" | "agentArgs";
/** A brand mark the app can draw (Simple Icons slugs). */
export type AiProviderBrand = "claude" | "openai" | "googlegemini" | "mistralai" | "x" | "deepseek";

export interface AiModelOption { readonly id: string; readonly label?: string }

/** Everything Leaflogue knows about one provider, in one place. */
export interface AiProviderDescriptor {
  readonly id: string;
  readonly name: string;
  readonly kind: AiProviderKind;
  readonly fields: readonly AiConnectionField[];
  readonly brand?: AiProviderBrand;
  /** Its free tier may use what is sent to improve its products; readers are told first. */
  readonly trainsOnFreeTier?: boolean;
  /** The environment variable that holds an API provider's key. */
  readonly keyVariable?: string;
  /** Models Leaflogue offers: fixed for a subscription, a ready-made start for some APIs. */
  readonly models?: readonly AiModelOption[];
  readonly defaultModel?: string;
  readonly capabilities?: readonly string[];
  /** A subscription CLI: its program's name, account folder, and the connection input keys that hold them. */
  readonly cli?: { readonly program: string; readonly account: string; readonly folder: string; readonly commandKey: "claudeCommand" | "codexCommand"; readonly directoryKey: "claudeConfigDirectory" | "codexConfigDirectory" };
}

const API_FIELDS: readonly AiConnectionField[] = Object.freeze(["apiKey", "models"]);
const CLI_FIELDS: readonly AiConnectionField[] = Object.freeze(["command", "configDirectory"]);
const DEFAULT_MODEL: AiModelOption = { id: "default", label: "Account default" };

export const LOCAL_CLAUDE_PROVIDER_ID = "claude-local";
export const LOCAL_CODEX_PROVIDER_ID = "codex-local";
/** User-selected executable: one JSON request on stdin, one plain-text answer on stdout. */
export const CUSTOM_AGENT_PROVIDER_ID = "custom-agent";

/**
 * Every provider. API keys come from the desktop's protected config or the
 * key variables; a server reads them only from its own environment. Review
 * Gemini's free-tier models when releasing.
 */
const AI_PROVIDERS: readonly AiProviderDescriptor[] = Object.freeze([
  { id: "gemini", name: "Google Gemini", kind: "api", fields: API_FIELDS, brand: "googlegemini", trainsOnFreeTier: true, keyVariable: "GEMINI_API_KEY",
    // Models the free tier serves reliably; newer previews are often busy or slow.
    models: [{ id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" }, { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite" }, { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" }, { id: "gemini-flash-lite-latest", label: "Gemini Flash-Lite (latest)" }],
    defaultModel: "gemini-2.5-flash", capabilities: ["chat", "structured-output"] },
  { id: "openai", name: "OpenAI", kind: "api", fields: API_FIELDS, brand: "openai", keyVariable: "OPENAI_API_KEY" },
  { id: "anthropic", name: "Anthropic", kind: "api", fields: API_FIELDS, brand: "claude", keyVariable: "ANTHROPIC_API_KEY" },
  { id: "mistral", name: "Mistral", kind: "api", fields: API_FIELDS, brand: "mistralai", keyVariable: "MISTRAL_API_KEY" },
  { id: "xai", name: "xAI", kind: "api", fields: API_FIELDS, brand: "x", keyVariable: "XAI_API_KEY" },
  { id: "deepseek", name: "DeepSeek", kind: "api", fields: API_FIELDS, brand: "deepseek", keyVariable: "DEEPSEEK_API_KEY" },
  { id: "openai-compatible", name: "OpenAI-compatible", kind: "api", fields: ["apiKey", "models", "endpoint"], keyVariable: "LEAFLOGUE_AI_OPENAI_COMPATIBLE_KEY" },
  // The reader's own signed-in Claude Code on this computer, desktop only: no key, no endpoint, and servers never offer it.
  // "default" leaves the choice to the CLI. A subscription's models here are only the fallback for when its CLI
  // does not list its own; review them when releasing.
  { id: LOCAL_CLAUDE_PROVIDER_ID, name: "Claude subscription", kind: "subscription", fields: CLI_FIELDS, brand: "claude",
    cli: { program: "Claude Code", account: "Claude", folder: "~/.claude", commandKey: "claudeCommand", directoryKey: "claudeConfigDirectory" },
    models: [DEFAULT_MODEL, { id: "claude-opus-5-6" }, { id: "claude-sonnet-5-6" }, { id: "claude-fable-5-2" }, { id: "claude-haiku-5-5" },
      { id: "claude-opus-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-opus-5" }, { id: "claude-sonnet-5" }, { id: "claude-haiku-4-5-20251001" },
      { id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }, { id: "fable", label: "Fable" }, { id: "haiku", label: "Haiku" }],
    defaultModel: "default", capabilities: ["chat"] },
  { id: LOCAL_CODEX_PROVIDER_ID, name: "Codex subscription", kind: "subscription", fields: CLI_FIELDS, brand: "openai",
    cli: { program: "Codex", account: "Codex", folder: "~/.codex", commandKey: "codexCommand", directoryKey: "codexConfigDirectory" },
    models: [DEFAULT_MODEL, { id: "gpt-6.3-astra" }, { id: "gpt-6.2-sol" }, { id: "gpt-6.2-astra" }, { id: "gpt-6.1-sol" },
      { id: "gpt-6.1-terra" }, { id: "gpt-6-sol" }, { id: "gpt-6-astra" }, { id: "gpt-6-luna" }],
    defaultModel: "default", capabilities: ["chat"] },
  { id: CUSTOM_AGENT_PROVIDER_ID, name: "Custom local agent", kind: "agent", fields: ["models", "agentCommand", "agentArgs"], models: [{ id: "default" }], defaultModel: "default", capabilities: ["chat"] },
] satisfies readonly AiProviderDescriptor[]);

const BY_ID: ReadonlyMap<string, AiProviderDescriptor> = new Map(AI_PROVIDERS.map((provider) => [provider.id, provider]));

/** A provider's description, or undefined for an id Leaflogue doesn't know. */
export function aiProvider(id: string): AiProviderDescriptor | undefined { return BY_ID.get(id); }

const modelIds = (id: string): readonly string[] => Object.freeze((BY_ID.get(id)?.models ?? []).map((model) => model.id));
const apiProviders = AI_PROVIDERS.filter((provider) => provider.kind === "api");

// Derived views, kept for the callers that read them.
export const AI_PROVIDER_KEY_VARIABLES: Readonly<Record<AiProviderId, string>> = Object.freeze(Object.fromEntries(apiProviders.map((provider) => [provider.id, provider.keyVariable!])) as Record<AiProviderId, string>);

/** The endpoint for an OpenAI-compatible provider (for example a self-hosted model server). */
export const AI_OPENAI_COMPATIBLE_ENDPOINT_VARIABLE = "LEAFLOGUE_AI_OPENAI_COMPATIBLE_ENDPOINT";

export const AI_PROVIDER_IDS: readonly AiProviderId[] = Object.freeze(apiProviders.map((provider) => provider.id as AiProviderId));

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === "string" && BY_ID.get(value)?.kind === "api";
}

/** A model ID as providers spell them: letters, digits, dots, dashes, underscores, slashes, colons. */
export function isAiModelId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(value);
}

/**
 * Whether a connection may use a model. An API connection uses only the models
 * listed for it. A subscription's CLI decides what it runs, and its models come
 * and go, so any well-formed ID is passed on and the CLI has the last word.
 */
export function acceptsAiModel(provider: string, listed: readonly string[], model: unknown): model is string {
  return BY_ID.get(provider)?.kind === "subscription" ? isAiModelId(model) : typeof model === "string" && listed.includes(model);
}

/** An API provider's ready-made catalog, so a free Google AI Studio key works with no model typed in. */
export interface AiProviderDefaults {
  readonly models: readonly string[];
  readonly defaultModel: string;
  readonly capabilities: readonly string[];
  readonly apiKeyEnv: string;
}

export const DEFAULT_AI_PROVIDERS: Readonly<Partial<Record<AiProviderId, AiProviderDefaults>>> = Object.freeze(Object.fromEntries(apiProviders
  .filter((provider) => provider.models?.length)
  .map((provider) => [provider.id, Object.freeze({ models: modelIds(provider.id), defaultModel: provider.defaultModel!, capabilities: Object.freeze([...(provider.capabilities ?? [])]), apiKeyEnv: provider.keyVariable! })])));

export function aiTrainsOnFreeTier(provider: string): boolean { return BY_ID.get(provider)?.trainsOnFreeTier === true; }

export const LOCAL_CLAUDE_MODELS: readonly string[] = modelIds(LOCAL_CLAUDE_PROVIDER_ID);
export const LOCAL_CODEX_MODELS: readonly string[] = modelIds(LOCAL_CODEX_PROVIDER_ID);

/** What the desktop needs to ask the reader's Claude Code. */
export interface LocalClaudeRuntime {
  readonly id: typeof LOCAL_CLAUDE_PROVIDER_ID;
  readonly model: string;
  readonly command?: string;
  readonly configDirectory?: string;
  readonly effort?: AiEffort;
}

export interface LocalCodexRuntime {
  readonly id: typeof LOCAL_CODEX_PROVIDER_ID;
  readonly model: string;
  readonly command?: string;
  readonly configDirectory?: string;
  readonly effort?: AiEffort;
}
export interface CustomAgentRuntime {
  readonly id: typeof CUSTOM_AGENT_PROVIDER_ID;
  readonly model: string;
  readonly command: string;
  readonly args: readonly string[];
}
export type AiRuntime = AiRuntimeProvider | LocalClaudeRuntime | LocalCodexRuntime | CustomAgentRuntime;
/** A connection that runs a program on this computer (a subscription CLI or the reader's own agent) instead of an API key. */
export function isLocalAiProvider(provider: string): boolean {
  const kind = BY_ID.get(provider)?.kind;
  return kind === "subscription" || kind === "agent";
}

export function aiProviderName(id: string): string { return BY_ID.get(id)?.name ?? id; }

/** Names the providers' own lists spell out. A CLI's alias has no version in its name, since it follows the CLI. */
const MODEL_NAMES: ReadonlyMap<string, string> = new Map(AI_PROVIDERS.flatMap((provider) =>
  (provider.models ?? []).flatMap((model) => model.label ? [[model.id, model.label] as const] : [])));
const titled = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/** A model's name, read from its ID when it follows its family's pattern, so a model newer than this release still reads well. */
export function aiModelName(id: string): string {
  const known = MODEL_NAMES.get(id);
  if (known) return known;
  const claude = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/u.exec(id);
  if (claude) return `${titled(claude[1]!)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  const gpt = /^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/u.exec(id);
  return gpt ? `GPT-${gpt[1]}${gpt[2]!.split("-").map(titled).join(" ")}` : id;
}
