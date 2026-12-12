import { ENVIRONMENT_NAME } from "./config-file";
import {
  POSTGRES_SYNC_CAPABILITIES,
  assertCurrentPostgresSchema,
  checkPostgres,
  createPostgresClient,
  initializePostgres,
  type PostgresClient,
  type PostgresClientFactory,
} from "./postgres";
import { PostgresSyncTransport, ensurePostgresSyncLibrary } from "./postgres-sync";
import { cancelledSync, isLoopback, type RemoteProvider, type RemoteSyncContext, type RemoteSyncSession } from "./remote-provider";

export interface PostgresRemoteConfig {
  readonly provider: "postgres";
  readonly connectionString: string;
  readonly source: "environment" | "config";
}

export const postgresProvider: RemoteProvider<PostgresRemoteConfig> = {
  id: "postgres",
  environmentVariable: "LEAFLOGUE_DATABASE_URL",

  fromEnvironment(connectionString) {
    validatePostgresUrl(connectionString);
    return { provider: "postgres", connectionString, source: "environment" };
  },

  fromFile(saved, environment) {
    const environmentName = saved.databaseUrlEnv;
    let connectionString: string | undefined;
    let source: PostgresRemoteConfig["source"] = "config";
    if (typeof environmentName === "string") {
      if (!ENVIRONMENT_NAME.test(environmentName)) throw new Error("Database environment variable name is invalid");
      connectionString = environment[environmentName]?.trim();
      source = "environment";
    }
    if (!connectionString && typeof saved.databaseUrl === "string") {
      connectionString = saved.databaseUrl.trim();
      source = "config";
    }
    if (!connectionString) throw new Error("The configured database URL is unavailable");
    validatePostgresUrl(connectionString);
    return { provider: "postgres", connectionString, source };
  },

  toFile(input) {
    const databaseUrl = input.databaseUrl.trim();
    validatePostgresUrl(databaseUrl);
    return { provider: "postgres", databaseUrl };
  },

  parseInput(input) {
    if (typeof input.databaseUrl !== "string" || !input.databaseUrl.trim() || input.databaseUrl.length > 8_192) {
      throw new Error("PostgreSQL URL is invalid");
    }
    return { provider: "postgres", databaseUrl: input.databaseUrl };
  },

  summarize(config) {
    const url = validatePostgresUrl(config.connectionString);
    const sslMode = url.searchParams.get("sslmode")?.toLocaleLowerCase("en");
    return {
      configured: true,
      provider: "postgres",
      source: config.source,
      host: url.hostname,
      database: safeDecode(url.pathname.replace(/^\/+/, "")) || undefined,
      transport: isRequiredTlsMode(sslMode) ? "tls" : "unspecified",
    };
  },

  address: (config) => config.connectionString,
  inputAddress: (input) => input.databaseUrl,
  ready: () => true,
  check: (config) => checkPostgres(config.connectionString),
  initialize: (config) => initializePostgres(config.connectionString),
  connect: (config, context) => connectPostgres(config, context),
};

/**
 * Open a sync session on a PostgreSQL database whose Leaflogue schema matches
 * this build exactly. Aborting the context closes the client, which ends any
 * query in flight.
 */
export async function connectPostgres(
  config: PostgresRemoteConfig,
  context: RemoteSyncContext,
  factory: PostgresClientFactory = createPostgresClient,
): Promise<RemoteSyncSession> {
  const rawClient = factory(config.connectionString);
  let closed = false;
  const closeClient = async () => {
    if (closed) return;
    closed = true;
    await rawClient.end();
  };
  const client: PostgresClient = {
    connect: () => rawClient.connect(),
    query: (text, values) => rawClient.query(text, values),
    end: closeClient,
  };
  const abort = () => { void closeClient().catch(() => undefined); };
  const release = async () => {
    context.signal.removeEventListener("abort", abort);
    await closeClient().catch(() => undefined);
  };
  context.signal.addEventListener("abort", abort, { once: true });
  const stopIfCancelled = () => { if (context.signal.aborted) throw cancelledSync(); };
  try {
    stopIfCancelled();
    await client.connect();
    stopIfCancelled();
    context.onPrepare();
    await assertCurrentPostgresSchema(client);
    stopIfCancelled();
    const libraryId = await ensurePostgresSyncLibrary(client, context.deviceId);
    stopIfCancelled();
    // The exact schema check above is what makes these capabilities true.
    return { capabilities: POSTGRES_SYNC_CAPABILITIES, transport: new PostgresSyncTransport(client, libraryId), close: release };
  } catch (error) {
    await release();
    throw error;
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function validatePostgresUrl(connectionString: string): URL {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("Database URL is invalid");
  }
  if ((url.protocol !== "postgres:" && url.protocol !== "postgresql:") || !url.hostname) {
    throw new Error("Database URL must be a PostgreSQL URL with a host");
  }
  // pg reads parameter names exactly as written, so `SSLMODE=require` would
  // pass a case-insensitive check yet connect without TLS. Require the spelling
  // pg actually reads.
  if ([...url.searchParams.keys()].some((key) => key !== key.toLocaleLowerCase("en"))) {
    throw new Error("PostgreSQL URL query parameter names must be lower case");
  }
  const securityParameters = [...url.searchParams.entries()];
  if (securityParameters.some(([key]) => key === "host" || key === "hostaddr" || key === "ssl")) {
    throw new Error("PostgreSQL URL query parameters must not override host or TLS settings");
  }
  // uselibpqcompat turns off certificate verification under sslmode=require;
  // client-certificate options make pg read and present local files.
  if (securityParameters.some(([key]) => ["uselibpqcompat", "sslcert", "sslkey", "sslpassword"].includes(key))) {
    throw new Error("PostgreSQL URL must not weaken TLS or load client certificates");
  }
  const sslModes = securityParameters.filter(([key]) => key === "sslmode").map(([, value]) => value.toLocaleLowerCase("en"));
  if (sslModes.length > 1) throw new Error("PostgreSQL URL must contain at most one sslmode parameter");
  const sslMode = sslModes[0];
  if (!isLoopback(url) && !isRequiredTlsMode(sslMode)) {
    throw new Error("Remote PostgreSQL URLs must require TLS with sslmode=require, verify-ca, or verify-full");
  }
  return url;
}

function isRequiredTlsMode(value: string | undefined): boolean {
  return value === "require" || value === "verify-ca" || value === "verify-full";
}
