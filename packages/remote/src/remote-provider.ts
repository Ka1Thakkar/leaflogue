import type { RemoteConnectionInput, RemoteProviderId, SyncBackendUpdate, SyncRunOptions } from "@leaflogue/contracts";
import type { ConvexMigrationPreparation } from "./convex-sync";
import type { SyncBootstrapSource, SyncChangeSource, SyncTransport } from "./sync";

/** The config file's `sync` section, as saved. Each provider owns its fields. */
export type SavedSync = Readonly<Record<string, unknown>>;

export interface RemoteConfigBase {
  readonly provider: RemoteProviderId;
  readonly source: "environment" | "config";
}

export type ProviderInput<Id extends RemoteProviderId> = Extract<RemoteConnectionInput, { readonly provider: Id }>;

export interface RemoteConfigSummary {
  readonly configured: boolean;
  readonly provider?: RemoteProviderId;
  readonly source?: "environment" | "config";
  readonly host?: string;
  readonly database?: string;
  readonly deployment?: string;
  readonly transport?: "tls" | "unspecified";
  readonly problem?: string;
  /** Redacted: whether a sync key is available, never its value. */
  readonly syncKeySaved?: boolean;
}

export interface RemoteConnectionStatus {
  readonly reachable: boolean;
  readonly initialized: boolean;
  readonly schemaVersion?: number;
  readonly mutationContractVersion?: number;
  readonly problem?: string;
  readonly backendUpdate?: SyncBackendUpdate;
}

/** Multimedia payloads the provider's exact schema stores; see `SyncCapabilities` in @leaflogue/storage. */
export interface RemoteSyncCapabilities {
  readonly typedQuoteLocations: boolean;
  readonly workMetadata: boolean;
  readonly workLinks: boolean;
  readonly reflectionMembership: boolean;
  readonly librarySettings: boolean;
}

export type SyncMigrationPreparation = ConvexMigrationPreparation;

/** A connection ready to exchange changes. */
export interface RemoteSyncSession {
  readonly capabilities: RemoteSyncCapabilities;
  readonly transport: SyncTransport & SyncChangeSource & SyncBootstrapSource;
  /** Data upgrades the provider ran (or needs confirmed) before exchange. */
  readonly migration?: SyncMigrationPreparation;
  close?(): Promise<void>;
}

export interface RemoteSyncContext {
  readonly deviceId: string;
  readonly runOptions: SyncRunOptions;
  /** Aborted when the app shuts down; the provider stops and closes what it opened. */
  readonly signal: AbortSignal;
  readonly releaseVersion?: string;
  /** Call once the provider answers, before preparing the library, so progress can say so. */
  readonly onPrepare: () => void;
}

/**
 * Everything Leaflogue does with one remote provider. A provider lives in one
 * module, is described for the interface in @leaflogue/contracts, and is
 * registered in `remote-providers.ts`; nothing else names it.
 */
export interface RemoteProvider<Config extends RemoteConfigBase> {
  readonly id: Config["provider"];
  /** The variable that points Leaflogue at this provider without a config file. */
  readonly environmentVariable: string;
  /** `readSaved` reads the config file's `sync` section only when asked. */
  fromEnvironment(value: string, readSaved: () => SavedSync | undefined, environment: NodeJS.ProcessEnv): Config;
  fromFile(saved: SavedSync, environment: NodeJS.ProcessEnv): Config;
  /** The `sync` section to save. `saved` is the section already there, possibly another provider's. */
  toFile(input: ProviderInput<Config["provider"]>, saved: SavedSync | undefined): SavedSync;
  /** Check untrusted input from the interface. `saved` is this provider's saved config, if any. */
  parseInput(input: Readonly<Record<string, unknown>>, saved: () => Config | undefined): ProviderInput<Config["provider"]>;
  summarize(config: Config): RemoteConfigSummary;
  /** The URL sync sends the library to, so a new server can be confirmed first. */
  address(config: Config): string;
  inputAddress(input: ProviderInput<Config["provider"]>): string;
  /** Sync can run without asking the reader for anything else. */
  ready(config: Config): boolean;
  check(config: Config, options: { readonly releaseVersion?: string }): Promise<RemoteConnectionStatus>;
  initialize(config: Config): Promise<RemoteConnectionStatus>;
  connect(config: Config, context: RemoteSyncContext): Promise<RemoteSyncSession>;
}

export function cancelledSync(): Error {
  return Object.assign(new Error("Synchronization was cancelled"), { code: "LEAFLOGUE_SYNC_CANCELLED" });
}

export function sameOrigin(left: string, right: string): boolean {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}

export function isLoopback(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}
