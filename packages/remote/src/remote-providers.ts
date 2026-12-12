import { isRemoteProviderId, remoteProviderList, type RemoteConnectionInput, type RemoteProviderId } from "@leaflogue/contracts";
import { convexProvider } from "./convex-provider";
import { postgresProvider } from "./postgres-provider";
import { sheetsProvider } from "./sheets-provider";
import type {
  RemoteConfigSummary,
  RemoteConnectionStatus,
  RemoteProvider,
  RemoteSyncContext,
  RemoteSyncSession,
  SavedSync,
} from "./remote-provider";

/**
 * Every remote provider, by id. Adding a provider means writing its module,
 * describing it in @leaflogue/contracts, and adding it here; the type below
 * refuses a description without behaviour.
 */
export const REMOTE_PROVIDERS = {
  postgres: postgresProvider,
  convex: convexProvider,
  sheets: sheetsProvider,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry keeps its own config type; `id` ties it to its key.
} as const satisfies { readonly [Id in RemoteProviderId]: RemoteProvider<any> & { readonly id: Id } };

type Providers = typeof REMOTE_PROVIDERS;
type ConfigOf<P> = P extends RemoteProvider<infer Config> ? Config : never;

/** A saved connection, for whichever provider it names. */
export type RemoteConfig = { [Id in RemoteProviderId]: ConfigOf<Providers[Id]> }[RemoteProviderId];

// Each provider handles only its own configs; the lookups below pair them by id.
function providerFor(id: RemoteProviderId): RemoteProvider<RemoteConfig> {
  return REMOTE_PROVIDERS[id] as unknown as RemoteProvider<RemoteConfig>;
}

export function remoteConfigFromEnvironment(
  environment: NodeJS.ProcessEnv,
  readSaved: () => SavedSync | undefined,
): RemoteConfig | undefined {
  const requested = environment.LEAFLOGUE_SYNC_PROVIDER?.trim().toLocaleLowerCase("en");
  if (requested && !isRemoteProviderId(requested)) throw new Error(`LEAFLOGUE_SYNC_PROVIDER must be ${remoteProviderList()}`);
  const chosen = requested ? requested as RemoteProviderId : undefined;
  const valueOf = (id: RemoteProviderId) => environment[REMOTE_PROVIDERS[id].environmentVariable]?.trim();
  if (chosen) {
    const value = valueOf(chosen);
    if (!value) throw new Error(`${REMOTE_PROVIDERS[chosen].environmentVariable} is unavailable`);
    return providerFor(chosen).fromEnvironment(value, readSaved, environment);
  }
  const offered = (Object.keys(REMOTE_PROVIDERS) as RemoteProviderId[]).filter((id) => valueOf(id));
  if (offered.length > 1) throw new Error("Choose one remote provider with LEAFLOGUE_SYNC_PROVIDER");
  const only = offered[0];
  return only ? providerFor(only).fromEnvironment(valueOf(only) as string, readSaved, environment) : undefined;
}

export function remoteConfigFromFile(saved: SavedSync, environment: NodeJS.ProcessEnv): RemoteConfig {
  if (!isRemoteProviderId(saved.provider)) throw new Error(`Leaflogue sync provider must be ${remoteProviderList()}`);
  return providerFor(saved.provider).fromFile(saved, environment);
}

export function remoteSyncSection(input: RemoteConnectionInput, saved: SavedSync | undefined): SavedSync {
  if (!isRemoteProviderId(input.provider)) throw new Error("Remote setup is invalid");
  return { ...providerFor(input.provider).toFile(input as never, saved), provider: input.provider };
}

/**
 * Check a connection the interface sent. `readSaved` is consulted only when
 * the provider keeps part of the saved connection.
 */
export function parseRemoteConnectionInput(
  input: Readonly<Record<string, unknown>>,
  readSaved: () => RemoteConfig | undefined,
): RemoteConnectionInput {
  if (!isRemoteProviderId(input.provider)) throw new Error("Remote setup is invalid");
  const id = input.provider;
  return providerFor(id).parseInput(input, () => {
    const saved = readSaved();
    return saved?.provider === id ? saved : undefined;
  });
}

export function summarizeRemoteConfig(config: RemoteConfig | undefined): RemoteConfigSummary {
  return config ? providerFor(config.provider).summarize(config) : { configured: false };
}

/** Where sync sends the library, for a saved config or one about to be saved. */
export function remoteAddress(value: RemoteConfig | RemoteConnectionInput): string {
  const provider = providerFor(value.provider);
  return "source" in value ? provider.address(value) : provider.inputAddress(value as never);
}

export function remoteConfigReady(config: RemoteConfig | undefined): boolean {
  return config ? providerFor(config.provider).ready(config) : false;
}

export function checkRemoteConnection(config: RemoteConfig, options: { readonly releaseVersion?: string } = {}): Promise<RemoteConnectionStatus> {
  return providerFor(config.provider).check(config, options);
}

export function initializeRemoteConnection(config: RemoteConfig): Promise<RemoteConnectionStatus> {
  return providerFor(config.provider).initialize(config);
}

export type RemoteConnector = (config: RemoteConfig, context: RemoteSyncContext) => Promise<RemoteSyncSession>;

export const connectRemoteSync: RemoteConnector = (config, context) => providerFor(config.provider).connect(config, context);
