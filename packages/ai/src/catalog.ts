import type { AiProviderId, AiRuntimeProvider } from "./ai";

/**
 * Providers Leaflogue can call, with the environment variable that holds each
 * one's API key. The desktop reads keys from its protected config or these
 * variables; a server reads them only from its own environment (or the secret
 * manager it maps into the environment), which is the self-hoster's to set.
 */
export const AI_PROVIDER_KEY_VARIABLES: Readonly<Record<AiProviderId, string>> = Object.freeze({
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  mistral: "MISTRAL_API_KEY",
  xai: "XAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  "openai-compatible": "LEAFLOGUE_AI_OPENAI_COMPATIBLE_KEY",
});

/** The endpoint for an OpenAI-compatible provider (for example a self-hosted model server). */
export const AI_OPENAI_COMPATIBLE_ENDPOINT_VARIABLE = "LEAFLOGUE_AI_OPENAI_COMPATIBLE_ENDPOINT";

export const AI_PROVIDER_IDS: readonly AiProviderId[] = Object.freeze(Object.keys(AI_PROVIDER_KEY_VARIABLES) as AiProviderId[]);

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === "string" && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

/** A model ID as providers spell them: letters, digits, dots, dashes, underscores, slashes, colons. */
export function isAiModelId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(value);
}

/**
 * Providers with a ready-made model list, so a free Google AI Studio key works
 * with no model typed in. Review these IDs against Google's current free-tier
 * models when releasing.
 */
export interface AiProviderDefaults {
  readonly models: readonly string[];
  readonly defaultModel: string;
  readonly capabilities: readonly string[];
  readonly apiKeyEnv: string;
}

export const DEFAULT_AI_PROVIDERS: Readonly<Partial<Record<AiProviderId, AiProviderDefaults>>> = Object.freeze({
  gemini: Object.freeze({
    // Models the free tier serves reliably; newer previews are often busy or slow.
    models: Object.freeze(["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"]),
    defaultModel: "gemini-2.5-flash",
    capabilities: Object.freeze(["chat", "structured-output"]),
    apiKeyEnv: AI_PROVIDER_KEY_VARIABLES.gemini,
  }),
});

export const AI_PROVIDER_NAMES: Readonly<Record<AiProviderId, string>> = {
  openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", mistral: "Mistral",
  xai: "xAI", deepseek: "DeepSeek", "openai-compatible": "OpenAI-compatible",
};

/** Providers whose free tier may use what is sent to improve their products; readers are told before sending. */
const FREE_TIER_TRAINING: ReadonlySet<string> = new Set(["gemini"]);
export function aiTrainsOnFreeTier(provider: string): boolean { return FREE_TIER_TRAINING.has(provider); }

/**
 * The reader's own signed-in Claude Code on this computer, desktop only. It is
 * not an API provider: no key, no endpoint, and servers never offer it. Its
 * models are Claude Code's aliases; "default" leaves the choice to Claude Code.
 */
export const LOCAL_CLAUDE_PROVIDER_ID = "claude-local";
export const LOCAL_CLAUDE_MODELS: readonly string[] = Object.freeze(["default", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5", "claude-sonnet-5", "claude-sonnet-4-6", "claude-haiku-4-5-20251001", "sonnet", "opus", "haiku"]);
export const LOCAL_CLAUDE_NAME = "Claude subscription";

/** What the desktop needs to ask the reader's Claude Code. */
export interface LocalClaudeRuntime {
  readonly id: typeof LOCAL_CLAUDE_PROVIDER_ID;
  readonly model: string;
  readonly command?: string;
  readonly configDirectory?: string;
}

export const LOCAL_CODEX_PROVIDER_ID = "codex-local";
export const LOCAL_CODEX_NAME = "Codex subscription";
export const LOCAL_CODEX_MODELS: readonly string[] = Object.freeze(["default", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-astra", "gpt-6-luna"]);
export interface LocalCodexRuntime {
  readonly id: typeof LOCAL_CODEX_PROVIDER_ID;
  readonly model: string;
  readonly command?: string;
  readonly configDirectory?: string;
}
/** User-selected executable: one JSON request on stdin, one plain-text answer on stdout. */
export const CUSTOM_AGENT_PROVIDER_ID = "custom-agent";
export interface CustomAgentRuntime {
  readonly id: typeof CUSTOM_AGENT_PROVIDER_ID;
  readonly model: string;
  readonly command: string;
  readonly args: readonly string[];
}
export type AiRuntime = AiRuntimeProvider | LocalClaudeRuntime | LocalCodexRuntime | CustomAgentRuntime;
/** A connection that runs a program on this computer (a subscription CLI or the reader's own agent) instead of an API key. */
export function isLocalAiProvider(provider: string): boolean {
  return provider === LOCAL_CLAUDE_PROVIDER_ID || provider === LOCAL_CODEX_PROVIDER_ID || provider === CUSTOM_AGENT_PROVIDER_ID;
}
export function isCustomAgentRuntime(runtime: AiRuntime): runtime is CustomAgentRuntime { return runtime.id === CUSTOM_AGENT_PROVIDER_ID; }
export function isLocalCodexRuntime(runtime: AiRuntime): runtime is LocalCodexRuntime {
  return runtime.id === LOCAL_CODEX_PROVIDER_ID;
}

export function isLocalClaudeRuntime(runtime: AiRuntime): runtime is LocalClaudeRuntime {
  return runtime.id === LOCAL_CLAUDE_PROVIDER_ID;
}

export function aiProviderName(id: string): string {
  if (id === CUSTOM_AGENT_PROVIDER_ID) return "Custom local agent";
  if (id === LOCAL_CODEX_PROVIDER_ID) return LOCAL_CODEX_NAME;
  if (id === LOCAL_CLAUDE_PROVIDER_ID) return LOCAL_CLAUDE_NAME;
  return isAiProviderId(id) ? AI_PROVIDER_NAMES[id] : id;
}

/** Explicit version labels never claim that a floating CLI alias is pinned. */
const MODEL_NAMES: Readonly<Record<string, string>> = {
  default: "Account default", opus: "Opus (CLI alias)", sonnet: "Sonnet (CLI alias)", haiku: "Haiku (CLI alias)",
  "claude-opus-5-5": "Opus 5.5", "claude-sonnet-5-5": "Sonnet 5.5", "claude-haiku-5-5": "Haiku 5.5",
  "claude-opus-5": "Opus 5", "claude-sonnet-5": "Sonnet 5", "claude-sonnet-4-6": "Sonnet 4.6",
  "claude-haiku-4-5-20251001": "Haiku 4.5", "claude-haiku-4-5": "Haiku 4.5",
  "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.2-astra": "GPT-6.2 Astra", "gpt-6.1-sol": "GPT-6.1 Sol",
  "gpt-6.1-terra": "GPT-6.1 Terra", "gpt-6-sol": "GPT-6 Sol", "gpt-6-astra": "GPT-6 Astra", "gpt-6-luna": "GPT-6 Luna",
  "gemini-2.5-flash": "Gemini 2.5 Flash", "gemini-2.5-flash-lite": "Gemini 2.5 Flash-Lite",
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite", "gemini-flash-lite-latest": "Gemini Flash-Lite (latest)",
};
export function aiModelName(id: string): string { return MODEL_NAMES[id] ?? id; }
