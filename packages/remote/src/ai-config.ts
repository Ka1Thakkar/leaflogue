import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { statSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { acceptsAiModel, aiProvider, aiProviderName, AI_PROVIDER_IDS, AI_PROVIDER_KEY_VARIABLES, CUSTOM_AGENT_PROVIDER_ID, DEFAULT_AI_PROVIDERS, effectiveAiEffort, isAiEffort, isAiModelId, isAiProviderId, isLocalAiProvider, LOCAL_CODEX_MODELS, LOCAL_CODEX_PROVIDER_ID, LOCAL_CLAUDE_MODELS, LOCAL_CLAUDE_PROVIDER_ID, type AiConnectionField, type AiProviderDefaults, type AiRuntime, type AiRuntimeProvider } from "@leaflogue/ai";
import { DEFAULT_ASSISTANT_ACCESS, type AiChoice, type AiEffort, type AiConfigurationSummary, type AiConnectionInput, type AiConnectionSaved, type AiConnectionSummary, type AiProviderOption, type AiSettingsInput, type AssistantAccess } from "@leaflogue/contracts";
import { activeConfigPath, ENVIRONMENT_NAME, readConfigDocument, writeConfigDocument, type ConfigFile } from "./config-file";

/**
 * The desktop's AI settings, kept in the protected config file.
 *
 * A reader can hold several connections to the same provider (two Claude
 * folders, a work key and a personal key), each with its own label, model and
 * accepted terms. One is the default; a single request may pick another
 * connection or model without changing it.
 *
 * Files written before connections existed (`providers`, `selectedProvider`,
 * `selectedModels`) are read as one connection per provider, and are rewritten
 * in the new shape the next time AI settings are saved.
 */

const CONNECTION_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const AI_CAPABILITIES = new Set(["chat", "structured-output", "vision", "tools"]);
const MAX_LABEL_LENGTH = 60;
const MAX_CONNECTIONS = 32;
const PROVIDER_DEFAULTS: Readonly<Record<string, AiProviderDefaults>> = DEFAULT_AI_PROVIDERS as Readonly<Record<string, AiProviderDefaults>>;
/** Connections offered before the reader configures anything; they can be changed, not removed. */
const BUILT_IN_CONNECTIONS: readonly string[] = [...Object.keys(PROVIDER_DEFAULTS), LOCAL_CLAUDE_PROVIDER_ID, LOCAL_CODEX_PROVIDER_ID];
/** The `ai` keys this module writes; any others are kept as they are. */
const OWNED_AI_KEYS = new Set(["enabled", "selectedConnection", "connections", "providers", "selectedProvider", "selectedModels", "assistant"]);

const NO_ASSISTANT_ACCESS: AssistantAccess = Object.freeze({ library: false, appState: false, suggestions: false });

/** What the Assistant may do, as stored: each switch the reader set, the default where they have not. */
function parseAssistantAccess(value: unknown): AssistantAccess {
  if (value === undefined) return DEFAULT_ASSISTANT_ACCESS;
  const stored = record(value, "Assistant access is invalid");
  const access = { ...DEFAULT_ASSISTANT_ACCESS };
  for (const key of ["library", "appState", "suggestions"] as const) {
    if (stored[key] === undefined) continue;
    if (typeof stored[key] !== "boolean") throw new Error("Assistant access is invalid");
    access[key] = stored[key];
  }
  return access;
}

interface Connection {
  readonly provider: string;
  readonly label: string;
  readonly models: readonly string[];
  readonly defaultModel: string;
  readonly model?: string;
  readonly effort?: AiEffort;
  readonly capabilities: readonly string[];
  readonly endpoint?: string;
  readonly apiKey?: string;
  readonly apiKeyEnv?: string;
  readonly codexCommand?: string;
  readonly codexConfigDirectory?: string;
  readonly claudeCommand?: string;
  readonly claudeConfigDirectory?: string;
  readonly agentCommand?: string;
  readonly agentArgs?: readonly string[];
  readonly consentAcceptedAt?: number;
}

type RawConnection = Record<string, unknown>;

interface AiDocument {
  readonly enabled: boolean;
  readonly selectedConnection?: string;
  readonly connections: ReadonlyMap<string, Connection>;
  /** The connections exactly as stored (or converted from the old shape), for writing back. */
  readonly raw: Readonly<Record<string, RawConnection>>;
  /** Everything else in the `ai` section, kept as it was. */
  readonly rest: Readonly<Record<string, unknown>>;
  readonly assistant: AssistantAccess;
  /** Whether the reader has set any switch, so an untouched file stays untouched. */
  readonly assistantStored: boolean;
  /**
   * A connection was accepted before the Assistant could read the library,
   * so that acceptance never covered it: everything stays off until the
   * reader is asked.
   */
  readonly assistantUnasked: boolean;
}

interface ConfigLocation {
  readonly defaultConfigPath: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}

// --- reading ---------------------------------------------------------------

function record(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

function stringList(value: unknown, label: string, count: number, length: number): string[] {
  if (!Array.isArray(value) || value.length > count || value.some((item) => typeof item !== "string" || !item || item.length > length)) throw new Error(`${label} are invalid`);
  return value as string[];
}

/** A full path to something on this computer, as the reader typed or chose it. */
function localPath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length > 4_096 || value.includes("\0")) throw new Error(`${label} must be a full path`);
  const expanded = value === "~" ? userInfo().homedir : /^~[/\\]/u.test(value) ? join(userInfo().homedir, value.slice(2)) : value;
  if (!isAbsolute(expanded)) throw new Error(`${label} must be a full path or start with ~/`);
  return expanded;
}

function consentRecord(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("AI consent record is invalid");
  return value;
}

function label(value: unknown, provider: string): string {
  if (value === undefined) return aiProviderName(provider);
  if (typeof value !== "string" || !value.trim() || value.trim().length > MAX_LABEL_LENGTH) throw new Error("AI connection name is invalid");
  return value.trim();
}

function validateAiEndpoint(value: unknown): string {
  if (typeof value !== "string" || value.length > 2_048) throw new Error("AI provider endpoint is invalid");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("AI provider endpoint is invalid"); }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (!url.hostname || (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) || url.username || url.password || url.search || url.hash) {
    throw new Error("AI provider endpoint must be credential-free HTTPS, except loopback development");
  }
  return url.toString().replace(/\/$/u, "");
}

/** The reader's own Claude Code: no key, no endpoint, Claude Code's model aliases. */
function parseLocalClaude(raw: RawConnection): Omit<Connection, "label" | "model"> {
  if (Object.keys(raw).some((key) => !["provider", "label", "model", "effort", "claudeCommand", "claudeConfigDirectory", "consentAcceptedAt"].includes(key))) throw new Error("AI connection configuration is invalid");
  const consentAcceptedAt = consentRecord(raw.consentAcceptedAt);
  return {
    provider: LOCAL_CLAUDE_PROVIDER_ID,
    models: LOCAL_CLAUDE_MODELS,
    defaultModel: "default",
    capabilities: ["chat"],
    ...(raw.claudeCommand !== undefined ? { claudeCommand: localPath(raw.claudeCommand, "Claude Code location") } : {}),
    ...(raw.claudeConfigDirectory !== undefined ? { claudeConfigDirectory: localPath(raw.claudeConfigDirectory, "Claude folder") } : {}),
    ...(consentAcceptedAt !== undefined ? { consentAcceptedAt } : {}),
  };
}

function parseLocalCodex(raw: RawConnection): Omit<Connection, "label" | "model"> {
  if (Object.keys(raw).some((key) => !["provider", "label", "model", "effort", "codexCommand", "codexConfigDirectory", "consentAcceptedAt"].includes(key))) throw new Error("AI connection configuration is invalid");
  const consentAcceptedAt = consentRecord(raw.consentAcceptedAt);
  return {
    provider: LOCAL_CODEX_PROVIDER_ID, models: LOCAL_CODEX_MODELS, defaultModel: "default", capabilities: ["chat"],
    ...(raw.codexCommand !== undefined ? { codexCommand: localPath(raw.codexCommand, "Codex location") } : {}),
    ...(raw.codexConfigDirectory !== undefined ? { codexConfigDirectory: localPath(raw.codexConfigDirectory, "Codex folder") } : {}),
    ...(consentAcceptedAt !== undefined ? { consentAcceptedAt } : {}),
  };
}

function parseCustomAgent(raw: RawConnection): Omit<Connection, "label" | "model"> {
  if (Object.keys(raw).some(key => !["provider", "label", "model", "models", "agentCommand", "agentArgs", "consentAcceptedAt"].includes(key))) throw new Error("AI connection configuration is invalid");
  const models = stringList(raw.models, "Agent models", 100, 128);
  if (!models.length || new Set(models).size !== models.length || models.some(model => !isAiModelId(model))) throw new Error("Agent models are invalid");
  const args = stringList(raw.agentArgs ?? [], "Agent arguments", 64, 4096);
  if (args.some(arg => arg.includes("\0"))) throw new Error("Agent arguments are invalid");
  return { provider: CUSTOM_AGENT_PROVIDER_ID, models, defaultModel: models[0]!, capabilities: ["chat"], agentCommand: localPath(raw.agentCommand, "Agent executable"), agentArgs: args, ...(raw.consentAcceptedAt === undefined ? {} : { consentAcceptedAt: consentRecord(raw.consentAcceptedAt) }) };
}

/** An API provider. A provider with built-in defaults inherits any catalog field the entry leaves out. */
function parseApiProvider(provider: string, raw: RawConnection): Omit<Connection, "label" | "model"> {
  if (!isAiProviderId(provider)) throw new Error("AI connection configuration is invalid");
  const defaults = PROVIDER_DEFAULTS[provider];
  const merged: RawConnection = {
    ...(defaults && raw.models === undefined && raw.defaultModel === undefined ? { models: defaults.models, defaultModel: defaults.defaultModel } : {}),
    ...(defaults && raw.capabilities === undefined ? { capabilities: defaults.capabilities } : {}),
    ...(defaults && raw.apiKeyEnv === undefined ? { apiKeyEnv: defaults.apiKeyEnv } : {}),
    ...raw,
  };
  const models = stringList(merged.models, "AI provider models", 100, 200);
  // Stored IDs keep the older, looser rule so a saved config never stops loading; new IDs are checked on save.
  if (models.length === 0 || new Set(models).size !== models.length) throw new Error("AI provider models are invalid");
  if (typeof merged.defaultModel !== "string" || !models.includes(merged.defaultModel)) throw new Error("AI provider default model is invalid");
  if (merged.apiKey !== undefined && (typeof merged.apiKey !== "string" || !merged.apiKey.trim() || merged.apiKey.length > 8_192)) throw new Error("Saved AI API key is invalid");
  if (merged.apiKeyEnv !== undefined && (typeof merged.apiKeyEnv !== "string" || !ENVIRONMENT_NAME.test(merged.apiKeyEnv))) throw new Error("AI key environment variable is invalid");
  const capabilities = stringList(merged.capabilities ?? [], "AI provider capabilities", 10, 40);
  if (capabilities.some((capability) => !AI_CAPABILITIES.has(capability)) || new Set(capabilities).size !== capabilities.length) throw new Error("AI provider capabilities are invalid");
  const endpoint = merged.endpoint === undefined ? undefined : validateAiEndpoint(merged.endpoint);
  // Only a provider the catalog gives an endpoint field takes one, and it must.
  const takesEndpoint = aiProvider(provider)?.fields.includes("endpoint") === true;
  if (takesEndpoint && !endpoint) throw new Error(`${aiProviderName(provider)} endpoint is required`);
  if (!takesEndpoint && endpoint) throw new Error("Built-in AI providers cannot override their endpoint");
  const consentAcceptedAt = consentRecord(merged.consentAcceptedAt);
  return {
    provider,
    models,
    defaultModel: merged.defaultModel,
    capabilities,
    ...(endpoint ? { endpoint } : {}),
    ...(typeof merged.apiKey === "string" ? { apiKey: merged.apiKey } : {}),
    ...(typeof merged.apiKeyEnv === "string" ? { apiKeyEnv: merged.apiKeyEnv } : {}),
    ...(consentAcceptedAt !== undefined ? { consentAcceptedAt } : {}),
  };
}

/** How each provider that runs on this computer stores its connection; API providers share one shape. */
const LOCAL_PARSERS: Readonly<Record<string, (raw: RawConnection) => Omit<Connection, "label" | "model" | "effort">>> = {
  [CUSTOM_AGENT_PROVIDER_ID]: parseCustomAgent, [LOCAL_CODEX_PROVIDER_ID]: parseLocalCodex, [LOCAL_CLAUDE_PROVIDER_ID]: parseLocalClaude,
};

function parseConnection(id: string, raw: RawConnection): Connection {
  if (!CONNECTION_ID.test(id) || typeof raw.provider !== "string") throw new Error("AI connection configuration is invalid");
  const parse = LOCAL_PARSERS[raw.provider];
  const parsed = parse ? parse(raw) : parseApiProvider(raw.provider, raw);
  if (raw.model !== undefined && !acceptsAiModel(raw.provider, parsed.models, raw.model)) throw new Error("Selected AI model is unavailable");
  if (raw.effort !== undefined && !isAiEffort(raw.effort)) throw new Error("AI effort is invalid");
  return { ...parsed, label: label(raw.label, raw.provider), ...(typeof raw.model === "string" ? { model: raw.model } : {}), ...(isAiEffort(raw.effort) ? { effort: raw.effort } : {}) };
}

/** Connections as stored, converting a file written before connections existed. */
function storedConnections(ai: Record<string, unknown>): { raw: Record<string, RawConnection>; selectedConnection?: unknown } {
  if (ai.connections !== undefined) {
    if (ai.providers !== undefined || ai.selectedProvider !== undefined || ai.selectedModels !== undefined) throw new Error("AI configuration mixes connections with the older provider settings");
    const connections = record(ai.connections, "AI connections must be an object");
    return { raw: Object.fromEntries(Object.entries(connections).map(([id, value]) => [id, record(value, "AI connection configuration is invalid")])), selectedConnection: ai.selectedConnection };
  }
  const providers = record(ai.providers ?? {}, "AI providers must be an object");
  const selectedModels = record(ai.selectedModels ?? {}, "Selected AI models are invalid");
  const raw: Record<string, RawConnection> = {};
  for (const [id, value] of Object.entries(providers)) {
    const model = selectedModels[id];
    if (model !== undefined && (typeof model !== "string" || !model)) throw new Error("Selected AI models are invalid");
    raw[id] = { provider: id, ...record(value, "AI provider configuration is invalid"), ...(typeof model === "string" ? { model } : {}) };
  }
  return { raw, selectedConnection: ai.selectedProvider };
}

function parseAiDocument(value: unknown): AiDocument {
  const ai = record(value ?? {}, "AI configuration must be an object");
  if (ai.enabled !== undefined && typeof ai.enabled !== "boolean") throw new Error("AI enabled setting is invalid");
  const { raw, selectedConnection } = storedConnections(ai);
  if (Object.keys(raw).length > MAX_CONNECTIONS) throw new Error("Too many AI connections");
  const connections = new Map<string, Connection>();
  for (const [id, entry] of Object.entries(raw)) connections.set(id, parseConnection(id, entry));
  // Built-ins come last, so a configured connection stays the first choice.
  for (const id of BUILT_IN_CONNECTIONS) if (!connections.has(id)) connections.set(id, parseConnection(id, { provider: id }));
  if (selectedConnection !== undefined && (typeof selectedConnection !== "string" || !connections.has(selectedConnection))) throw new Error("Selected AI connection is unavailable");
  const rest = Object.fromEntries(Object.entries(ai).filter(([key]) => !OWNED_AI_KEYS.has(key)));
  const assistantStored = ai.assistant !== undefined;
  const assistantUnasked = !assistantStored && [...connections.values()].some(({ consentAcceptedAt }) => consentAcceptedAt !== undefined);
  return {
    enabled: ai.enabled === true, ...(typeof selectedConnection === "string" ? { selectedConnection } : {}), connections, raw, rest,
    assistant: assistantUnasked ? NO_ASSISTANT_ACCESS : parseAssistantAccess(ai.assistant), assistantStored, assistantUnasked,
  };
}

function readAiDocument(path: string, platform: NodeJS.Platform): { document: ConfigFile; ai: AiDocument } {
  const document = readConfigDocument(path, platform) ?? {};
  return { document, ai: parseAiDocument(document.ai) };
}

/**
 * The parsed AI settings for reads, re-read only when the file changes. Every
 * AI request and the sidebar ask for them, while the file changes rarely. The
 * key covers what readConfigDocument checks (file identity, size, time, mode,
 * owner), so a swapped or loosened file is read, and refused, again. Writes
 * always read fresh and drop the cache.
 */
let cached: { readonly key: string; readonly ai: AiDocument } | undefined;
function readAiSettings(path: string, platform: NodeJS.Platform): AiDocument {
  let key: string;
  try {
    const info = statSync(path);
    key = [path, platform, info.dev, info.ino, info.size, info.mtimeMs, info.mode, info.uid].join(":");
  } catch {
    cached = undefined;
    return readAiDocument(path, platform).ai;
  }
  if (cached?.key === key) return cached.ai;
  const ai = readAiDocument(path, platform).ai;
  cached = { key, ai };
  return ai;
}

// --- summarizing -------------------------------------------------------------

function credential(connection: Connection, environment: NodeJS.ProcessEnv): AiConnectionSummary["credential"] {
  if (isLocalAiProvider(connection.provider)) return "local";
  if (connection.apiKey) return "saved";
  return connection.apiKeyEnv && environment[connection.apiKeyEnv]?.trim() ? "environment" : "missing";
}

/** What a new connection can be made with: providers with defaults, and any already configured. */
function providerOptions(ai: AiDocument): AiProviderOption[] {
  const options = new Map<string, AiProviderOption>();
  for (const connection of ai.connections.values()) {
    if (!options.has(connection.provider)) options.set(connection.provider, { id: connection.provider, models: connection.models, defaultModel: connection.defaultModel });
  }
  for (const id of AI_PROVIDER_IDS) if (!options.has(id)) options.set(id, { id, models: [], defaultModel: "" });
  options.set(CUSTOM_AGENT_PROVIDER_ID, { id: CUSTOM_AGENT_PROVIDER_ID, models: ["default"], defaultModel: "default" });
  return [...options.values()];
}

function summarize(ai: AiDocument, environment: NodeJS.ProcessEnv): AiConfigurationSummary {
  const connections = [...ai.connections].map(([id, connection]): AiConnectionSummary => ({
    id,
    provider: connection.provider,
    label: connection.label,
    models: connection.models,
    defaultModel: connection.defaultModel,
    selectedModel: connection.model ?? connection.defaultModel,
    ...(connection.effort ? { selectedEffort: connection.effort } : {}),
    ...(connection.agentCommand ? { agentCommand: connection.agentCommand, agentArgs: connection.agentArgs ?? [] } : {}),
    ...(connection.endpoint ? { endpoint: connection.endpoint } : {}),
    capabilities: connection.capabilities,
    credential: credential(connection, environment),
    consented: connection.consentAcceptedAt !== undefined,
    removable: !BUILT_IN_CONNECTIONS.includes(id),
    ...(connection.codexCommand ? { codexCommand: connection.codexCommand } : {}),
    ...(connection.codexConfigDirectory ? { codexConfigDirectory: connection.codexConfigDirectory } : {}),
    ...(connection.claudeCommand ? { claudeCommand: connection.claudeCommand } : {}),
    ...(connection.claudeConfigDirectory ? { claudeConfigDirectory: connection.claudeConfigDirectory } : {}),
  }));
  return { enabled: ai.enabled, ...(ai.selectedConnection ? { selectedConnection: ai.selectedConnection } : {}), connections, providers: providerOptions(ai), assistant: ai.assistant, ...(ai.assistantUnasked ? { assistantUnasked: true } : {}) };
}

export function summarizeAiConfig(options: ConfigLocation): AiConfigurationSummary {
  const environment = options.environment ?? process.env;
  return summarize(readAiSettings(activeConfigPath(options.defaultConfigPath, environment), options.platform ?? process.platform), environment);
}

// --- writing -------------------------------------------------------------------

/**
 * Apply one change to the stored connections and settings, validate the whole
 * result as if it had been read back, and only then write it. Built-in
 * connections the reader never changed stay out of the file, so their
 * catalog keeps following application releases.
 */
function update(
  path: string,
  environment: NodeJS.ProcessEnv,
  change: (ai: AiDocument) => { readonly enabled?: boolean; readonly selectedConnection?: string | null; readonly raw: Record<string, RawConnection>; readonly assistant?: AssistantAccess },
): AiConfigurationSummary {
  cached = undefined;
  const { document, ai } = readAiDocument(path, process.platform);
  const next = change(ai);
  const selected = next.selectedConnection === undefined ? ai.selectedConnection : next.selectedConnection ?? undefined;
  // Accepting a connection agrees to the switches as they stand, so they are kept from then on;
  // switches never offered to an earlier acceptance stay unwritten until the reader chooses.
  // The first acceptance is given with the switches as they stand, so from then they are written down.
  const firstAcceptance = !ai.assistantStored && !ai.assistantUnasked && Object.values(next.raw).some((raw) => raw.consentAcceptedAt !== undefined);
  const assistant = next.assistant ?? (ai.assistantStored || firstAcceptance ? ai.assistant : undefined);
  const stored: Record<string, unknown> = {
    ...ai.rest,
    enabled: next.enabled ?? ai.enabled,
    ...(selected ? { selectedConnection: selected } : {}),
    connections: next.raw,
    ...(assistant ? { assistant } : {}),
  };
  const parsed = parseAiDocument(stored);
  writeConfigDocument(path, { ...document, version: 1, ai: stored });
  cached = undefined;
  return summarize(parsed, environment);
}

export function writeAiSettings(path: string, input: AiSettingsInput, environment: NodeJS.ProcessEnv = process.env): AiConfigurationSummary {
  return update(path, environment, (ai) => {
    if (!ai.connections.has(input.selectedConnection)) throw new Error("Selected AI connection is unavailable");
    return { enabled: input.enabled, selectedConnection: input.selectedConnection, raw: { ...ai.raw } };
  });
}

/** The reader's choices for what the Assistant may do, each one theirs to make. */
export function writeAssistantAccess(path: string, input: AssistantAccess, environment: NodeJS.ProcessEnv = process.env): AiConfigurationSummary {
  if (typeof input !== "object" || input === null || Object.keys(input).some((key) => !["library", "appState", "suggestions"].includes(key)) ||
      typeof input.library !== "boolean" || typeof input.appState !== "boolean" || typeof input.suggestions !== "boolean") {
    throw new Error("Assistant access is invalid");
  }
  return update(path, environment, (ai) => ({ raw: { ...ai.raw }, assistant: { library: input.library, appState: input.appState, suggestions: input.suggestions } }));
}

/** A new connection's id: its provider and a short random suffix, so ids never collide or repeat. */
const newConnectionId = (provider: string) => `${provider}-${randomUUID().slice(0, 8)}`;

type InputUse = { readonly field: AiConnectionField; readonly what: string } | { readonly cli: true; readonly what: string };
/** Each optional connection input, and what it is for, in the words a refusal uses. */
const INPUT_USES: Readonly<Partial<Record<keyof AiConnectionInput, InputUse>>> = {
  apiKey: { field: "apiKey", what: "an API key" }, clearSavedApiKey: { field: "apiKey", what: "an API key" },
  endpoint: { field: "endpoint", what: "an endpoint" }, models: { field: "models", what: "its own model list" },
  agentCommand: { field: "agentCommand", what: "an executable" }, agentArgs: { field: "agentArgs", what: "arguments" },
  claudeCommand: { cli: true, what: "a Claude Code location" }, claudeConfigDirectory: { cli: true, what: "a Claude folder" },
  codexCommand: { cli: true, what: "a Codex location" }, codexConfigDirectory: { cli: true, what: "a Codex folder" },
};

export function saveAiConnection(path: string, input: AiConnectionInput, environment: NodeJS.ProcessEnv = process.env): AiConnectionSaved {
  let connectionId = input.id ?? "";
  const summary = update(path, environment, (ai) => {
    const existing = input.id === undefined ? undefined : ai.connections.get(input.id);
    if (input.id !== undefined && (!existing || existing.provider !== input.provider)) throw new Error("That AI connection is unavailable");
    // A new connection copies its provider's catalog from a connection that already has it.
    const descriptor = aiProvider(input.provider);
    const template = existing ?? [...ai.connections.values()].find(({ provider }) => provider === input.provider)
      ?? (descriptor && { models: (descriptor.models ?? []).map(({ id }) => id), defaultModel: descriptor.defaultModel ?? "", capabilities: [...(descriptor.capabilities ?? ["chat"])] });
    if (!template || !descriptor) throw new Error("Selected AI provider is unavailable");
    if (!acceptsAiModel(input.provider, input.models ?? template.models, input.model)) throw new Error("Selected AI model is unavailable");
    connectionId = input.id ?? newConnectionId(input.provider);
    const local = isLocalAiProvider(input.provider);
    // A connection accepts only what its provider's catalog entry lists.
    for (const [key, use] of Object.entries(INPUT_USES) as [keyof AiConnectionInput, InputUse][]) {
      if (input[key] === undefined || input[key] === false) continue;
      const allowed = "field" in use ? descriptor.fields.includes(use.field) : descriptor.cli?.commandKey === key || descriptor.cli?.directoryKey === key;
      if (!allowed) throw new Error(`${descriptor.name} does not use ${use.what}`);
    }
    if (input.models?.some((model) => !isAiModelId(model))) throw new Error("AI provider models are invalid");
    if (input.apiKey !== undefined && input.clearSavedApiKey) throw new Error("Choose either a replacement key or key removal");
    const apiKey = input.apiKey?.trim();
    if (input.apiKey !== undefined && (!apiKey || apiKey.length > 8_192)) throw new Error("AI API key is invalid");

    const stored: RawConnection = input.id !== undefined && ai.raw[input.id]
      ? { ...ai.raw[input.id] }
      : {
          provider: input.provider,
          ...(!local && !PROVIDER_DEFAULTS[input.provider] ? {
            models: [...template.models], defaultModel: template.defaultModel, capabilities: [...template.capabilities],
            ...("endpoint" in template && template.endpoint ? { endpoint: template.endpoint } : {}),
          } : {}),
        };
    if (input.models !== undefined) {
      stored.models = [...input.models];
      if (descriptor.kind !== "agent") stored.defaultModel = input.models.includes(template.defaultModel) ? template.defaultModel : input.model;
    }
    if (input.endpoint !== undefined) stored.endpoint = input.endpoint;
    if (!local && isAiProviderId(input.provider) && !stored.apiKeyEnv && !PROVIDER_DEFAULTS[input.provider]) stored.apiKeyEnv = AI_PROVIDER_KEY_VARIABLES[input.provider];
    if (input.agentCommand !== undefined) stored.agentCommand = localPath(input.agentCommand, "Agent executable");
    if (input.agentArgs !== undefined) stored.agentArgs = [...input.agentArgs];
    stored.label = label(input.label, input.provider);
    stored.model = input.model;
    if (input.effort === null) delete stored.effort;
    else if (input.effort !== undefined) {
      if (!isAiEffort(input.effort)) throw new Error("AI effort is invalid");
      stored.effort = input.effort;
    }
    if (apiKey) stored.apiKey = apiKey;
    if (input.clearSavedApiKey) delete stored.apiKey;
    // A subscription CLI's program and account folder, under the keys its catalog entry names; null clears one.
    const cli = descriptor.cli;
    if (cli) for (const [key, what] of [[cli.commandKey, `${cli.program} location`], [cli.directoryKey, `${cli.account} folder`]] as const) {
      if (input[key] === null) delete stored[key];
      else if (input[key] !== undefined) stored[key] = localPath(input[key], what);
    }
    return { raw: { ...ai.raw, [connectionId]: stored } };
  });
  return { connectionId, summary };
}

export function removeAiConnection(path: string, connectionId: string, environment: NodeJS.ProcessEnv = process.env): AiConfigurationSummary {
  return update(path, environment, (ai) => {
    if (BUILT_IN_CONNECTIONS.includes(connectionId)) throw new Error("Built-in AI connections can be changed but not removed");
    if (!ai.raw[connectionId]) throw new Error("That AI connection is unavailable");
    const raw = Object.fromEntries(Object.entries(ai.raw).filter(([id]) => id !== connectionId));
    return { raw, ...(ai.selectedConnection === connectionId ? { selectedConnection: null } : {}) };
  });
}

/** Record that the reader accepted what one connection receives, changing nothing else. */
export function acceptAiConnectionTerms(path: string, connectionId: string, environment: NodeJS.ProcessEnv = process.env, now: number = Date.now()): AiConfigurationSummary {
  return update(path, environment, (ai) => {
    const connection = ai.connections.get(connectionId);
    if (!connection) throw new Error("That AI connection is unavailable");
    return { raw: { ...ai.raw, [connectionId]: { ...(ai.raw[connectionId] ?? { provider: connection.provider }), consentAcceptedAt: now } } };
  });
}

// --- the trusted runtime boundary -------------------------------------------------

/**
 * Everything one request needs, resolved inside the main process. The default
 * connection and model apply unless the request picked others.
 */
export function loadAiRuntime(options: ConfigLocation, choice?: AiChoice): AiRuntime {
  const environment = options.environment ?? process.env;
  const ai = readAiSettings(activeConfigPath(options.defaultConfigPath, environment), options.platform ?? process.platform);
  if (!ai.enabled) throw new Error("AI features are disabled");
  const connectionId = choice?.connectionId ?? ai.selectedConnection;
  if (!connectionId) throw new Error("An AI connection has not been selected");
  const connection = ai.connections.get(connectionId);
  if (!connection) throw new Error("That AI connection is unavailable");
  const model = choice?.model ?? connection.model ?? connection.defaultModel;
  // The choice's effort, else the connection's; a model without the setting gets none.
  const chosenEffort = effectiveAiEffort(connection.provider, model, choice?.effort, connection.effort);
  const effort = chosenEffort ? { effort: chosenEffort } : {};
  if (!acceptsAiModel(connection.provider, connection.models, model)) throw new Error("Selected AI model is unavailable");
  if (!connection.capabilities.includes("chat")) throw new Error("That AI connection does not enable text generation");
  // Defence in depth: nothing leaves this process through a connection whose
  // terms the reader has not explicitly accepted.
  if (connection.consentAcceptedAt === undefined) throw new Error("That AI connection has not been accepted yet");
  if (connection.provider === CUSTOM_AGENT_PROVIDER_ID) {
    return { id: CUSTOM_AGENT_PROVIDER_ID, model, command: connection.agentCommand!, args: connection.agentArgs ?? [] };
  }
  if (connection.provider === LOCAL_CODEX_PROVIDER_ID) {
    return { id: LOCAL_CODEX_PROVIDER_ID, model, ...effort,
      ...(connection.codexCommand ? { command: connection.codexCommand } : {}),
      ...(connection.codexConfigDirectory ? { configDirectory: connection.codexConfigDirectory } : {}) };
  }
  if (connection.provider === LOCAL_CLAUDE_PROVIDER_ID) {
    return {
      id: LOCAL_CLAUDE_PROVIDER_ID,
      model,
      ...effort,
      ...(connection.claudeCommand ? { command: connection.claudeCommand } : {}),
      ...(connection.claudeConfigDirectory ? { configDirectory: connection.claudeConfigDirectory } : {}),
    };
  }
  const apiKey = connection.apiKey?.trim() || (connection.apiKeyEnv ? environment[connection.apiKeyEnv]?.trim() : undefined);
  if (!apiKey) throw new Error("That AI connection has no key yet");
  return { id: connection.provider as AiRuntimeProvider["id"], model, apiKey, ...(connection.endpoint ? { endpoint: connection.endpoint } : {}), ...effort };
}
