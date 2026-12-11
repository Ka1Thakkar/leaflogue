import { ENVIRONMENT_NAME } from "./config-file";
import { CONVEX_SYNC_CAPABILITIES, assertCompatibleConvexDeployment, checkConvex } from "./convex";
import { ConvexSyncTransport, ensureConvexLibrary, prepareConvexLibrary } from "./convex-sync";
import { isLoopback, sameOrigin, type RemoteProvider, type SavedSync } from "./remote-provider";

export interface ConvexRemoteConfig {
  readonly provider: "convex";
  readonly deploymentUrl: string;
  readonly source: "environment" | "config";
  /** The deployment's `LEAFLOGUE_SYNC_KEY`; absent until the reader saves it. */
  readonly syncKey?: string;
}

export const convexProvider: RemoteProvider<ConvexRemoteConfig> = {
  id: "convex",
  environmentVariable: "LEAFLOGUE_CONVEX_URL",

  fromEnvironment(deploymentUrl, readSaved, environment) {
    validateConvexUrl(deploymentUrl);
    return { provider: "convex", deploymentUrl, source: "environment", ...convexSyncKey(readSaved(), environment) };
  },

  fromFile(saved, environment) {
    if (typeof saved.deploymentUrl !== "string" || !saved.deploymentUrl.trim()) {
      throw new Error("The configured Convex deployment URL is unavailable");
    }
    const deploymentUrl = saved.deploymentUrl.trim();
    validateConvexUrl(deploymentUrl);
    return { provider: "convex", deploymentUrl, source: "config", ...convexSyncKey(saved, environment) };
  },

  toFile(input, saved) {
    const deploymentUrl = input.deploymentUrl.trim();
    validateConvexUrl(deploymentUrl);
    const syncKey = input.syncKey?.trim();
    if (syncKey) validateSyncKey(syncKey);
    // Saving the same deployment without a key keeps the saved key and any key
    // variable. A different deployment never inherits it: otherwise changing the
    // URL alone would send the existing key to whatever server it names.
    const sameDeployment = saved?.provider === "convex" && typeof saved.deploymentUrl === "string" &&
      sameOrigin(saved.deploymentUrl, deploymentUrl);
    const retained = !syncKey && sameDeployment
      ? { ...(saved.syncKey !== undefined ? { syncKey: saved.syncKey } : {}),
          ...(saved.syncKeyEnv !== undefined ? { syncKeyEnv: saved.syncKeyEnv } : {}) }
      : {};
    return { provider: "convex", deploymentUrl, ...(syncKey ? { syncKey } : {}), ...retained };
  },

  parseInput(input, saved) {
    if (typeof input.deploymentUrl !== "string" || input.deploymentUrl.length > 2_048) {
      throw new Error("Convex deployment URL is invalid");
    }
    // A blank URL keeps the saved deployment, so a key can be replaced on its own.
    const kept = input.deploymentUrl.trim() ? undefined : saved();
    if (!input.deploymentUrl.trim() && !kept) throw new Error("Convex deployment URL is invalid");
    if (input.syncKey !== undefined && (typeof input.syncKey !== "string" || input.syncKey.length > 512)) {
      throw new Error("Convex sync key is invalid");
    }
    return {
      provider: "convex",
      deploymentUrl: kept ? kept.deploymentUrl : input.deploymentUrl,
      ...(typeof input.syncKey === "string" && input.syncKey.trim() ? { syncKey: input.syncKey } : {}),
    };
  },

  summarize(config) {
    const url = validateConvexUrl(config.deploymentUrl);
    return {
      configured: true,
      provider: "convex",
      source: config.source,
      host: url.hostname,
      deployment: url.hostname.split(".")[0] || url.hostname,
      transport: url.protocol === "https:" ? "tls" : "unspecified",
      syncKeySaved: config.syncKey !== undefined,
    };
  },

  address: (config) => config.deploymentUrl,
  inputAddress: (input) => input.deploymentUrl,
  ready: (config) => Boolean(config.syncKey),
  check: (config, options) => checkConvex(config.deploymentUrl, options),

  async initialize() {
    return {
      reachable: false,
      initialized: false,
      problem: "Deploy the Convex schema with the CLI, then use Check connection in Leaflogue.",
    };
  },

  async connect(config, { deviceId, runOptions, signal, releaseVersion, onPrepare }) {
    onPrepare();
    if (!config.syncKey) throw Object.assign(new Error("Save the Convex sync key before synchronizing"), { code: "LEAFLOGUE_SYNC_KEY_UNCONFIGURED" });
    // Refuses any deployment but schema 18 / contract 25, which store every multimedia payload.
    await assertCompatibleConvexDeployment(config.deploymentUrl, { ...(releaseVersion ? { releaseVersion } : {}), signal });
    const options = { deploymentUrl: config.deploymentUrl, syncKey: config.syncKey };
    const libraryId = await ensureConvexLibrary(options, signal);
    const migration = await prepareConvexLibrary(options, libraryId, {
      ...(runOptions.confirmDetachNoteId ? { confirmDetachNoteId: runOptions.confirmDetachNoteId } : {}),
    }, signal);
    return {
      capabilities: CONVEX_SYNC_CAPABILITIES,
      migration,
      transport: new ConvexSyncTransport({ ...options, session: { libraryId, deviceId } }),
    };
  },
};

function convexSyncKey(sync: SavedSync | undefined, environment: NodeJS.ProcessEnv): { syncKey?: string } {
  const direct = environment.LEAFLOGUE_CONVEX_SYNC_KEY?.trim();
  if (direct) return { syncKey: validateSyncKey(direct) };
  if (!sync) return {};
  if (sync.syncKeyEnv !== undefined) {
    if (typeof sync.syncKeyEnv !== "string" || !ENVIRONMENT_NAME.test(sync.syncKeyEnv)) {
      throw new Error("Sync key environment variable name is invalid");
    }
    const referenced = environment[sync.syncKeyEnv]?.trim();
    if (referenced) return { syncKey: validateSyncKey(referenced) };
  }
  if (sync.syncKey === undefined) return {};
  if (typeof sync.syncKey !== "string") throw new Error("The configured Convex sync key is invalid");
  return { syncKey: validateSyncKey(sync.syncKey.trim()) };
}

/** Matches the deployment's floor so a too-short key fails here, not on first sync. */
function validateSyncKey(value: string): string {
  if (value.length < 32 || value.length > 512 || !/^[\x21-\x7e]+$/u.test(value)) {
    throw new Error("The Convex sync key must be 32 to 512 printable characters");
  }
  return value;
}

function validateConvexUrl(deploymentUrl: string): URL {
  let url: URL;
  try {
    url = new URL(deploymentUrl);
  } catch {
    throw new Error("Convex deployment URL is invalid");
  }
  if (!url.hostname || (url.protocol !== "https:" && !(isLoopback(url) && url.protocol === "http:"))) {
    throw new Error("Convex deployment URL must use HTTPS unless it is local");
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "" && url.pathname !== "/")) {
    throw new Error("Convex deployment URL must be a credential-free deployment origin");
  }
  return url;
}
