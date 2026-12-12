import {
  assertSyncChangePage, isUuid, syncedEntityId, syncOperationId,
  type ResolvedSyncChange, type SyncCursor, type SyncedChange,
} from "@leaflogue/contracts";
import { readBoundedResponse } from "./convex-http";
import type { RemoteConnectionStatus, RemoteProvider } from "./remote-provider";
import type { SyncPullPage, SyncSubmission } from "./sync";

export interface SheetsConfig {
  readonly provider: "sheets";
  readonly sheetsUrl: string;
  readonly source: "environment" | "config";
  /** Supplied by the desktop credential store only, never deserialized. */
  readonly accessToken?: (signal: AbortSignal) => Promise<string>;
}

function parse(value: unknown) {
  const sheetsUrl = typeof value === "string" ? value.trim() : "";
  const match = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,200})#([\w-]{20,256})$/u.exec(sheetsUrl);
  if (!match) throw new Error("Expected a spreadsheet link ending in # followed by the API deployment ID.");
  return { sheetsUrl, spreadsheetId: match[1]!, deploymentId: match[2]! };
}

const problems: Record<string, string> = {
  damaged: "The spreadsheet tabs or history changed. Restore a known good copy before syncing.",
  version: "The Sheets script or library format is incompatible with this desktop.",
  library: "Check the spreadsheet ID and Apps Script deployment pairing.",
  empty: "Initialize the empty spreadsheet in Settings first.",
  busy: "Google Sheets is busy. Try again shortly.",
  full: "Update the existing Apps Script deployment to the latest Leaflogue version, then retry sync.",
  auth: "Reconnect Google in Settings and confirm the deployment and account have access.",
  quota: "Google Sheets is rate limited. Wait and try again.",
  script: "Check your API executable deployment, permissions and Sheets API quota.",
};

class SheetsError extends Error {
  readonly code: string;
  constructor(reason: string) {
    super(Object.hasOwn(problems, reason) ? problems[reason] : "Google Sheets returned an invalid response.");
    this.code = Object.hasOwn(problems, reason) ? "LEAFLOGUE_SHEETS_" + reason : "LEAFLOGUE_PROVIDER_PROTOCOL";
  }
}

/** Only locally authored messages can cross the main-process error boundary. */
export function sheetsProblem(code: string): string | undefined {
  const prefix = "LEAFLOGUE_SHEETS_";
  const reason = code.slice(prefix.length);
  return code.startsWith(prefix) && Object.hasOwn(problems, reason) ? problems[reason] : undefined;
}

interface LogEntry {
  change: SyncedChange;
  entityId: string;
  changedAt: number;
  checkpoint: string;
}

class SheetsConnection {
  readonly controller = new AbortController();
  constructor(readonly config: SheetsConfig) {}

  async call(request: Record<string, unknown>, signal?: AbortSignal) {
    const { spreadsheetId, deploymentId } = parse(this.config.sheetsUrl);
    const combined = AbortSignal.any([this.controller.signal, AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]);
    combined.throwIfAborted();
    if (!this.config.accessToken) throw new SheetsError("auth");
    const token = await this.config.accessToken(combined).catch(() => { throw new SheetsError("auth"); });
    const origin = "https://script.googleapis.com";
    const response = await fetch(`${origin}/v1/scripts/${deploymentId}:run`, {
      method: "POST", redirect: "error", signal: combined,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ function: "leaflogue", parameters: [{ version: 1, spreadsheetId, ...request }] }),
    });
    if (response.status === 401 || response.status === 403) throw new SheetsError("auth");
    if (response.status === 429) throw new SheetsError("quota");
    if (!response.ok) throw new SheetsError("script");
    const body = await readBoundedResponse(response, origin, 5_000_000, "Google Sheets");
    const envelope = await body.json() as { error?: unknown; response?: { result?: Record<string, unknown> } };
    const result = envelope?.response?.result;
    if (envelope?.error || !result || typeof result !== "object") throw new SheetsError("script");
    if (typeof result.error === "string") throw new SheetsError(result.error);
    return result;
  }
}

class SheetsTransport {
  constructor(readonly connection: SheetsConnection, readonly root: string, readonly deviceId: string) {}

  async cancel() { this.connection.controller.abort(); }

  async bootstrapCursor() { return { generation: 1, afterSequence: 0, checkpoint: this.root }; }

  async validateCursor(cursor: SyncCursor, signal?: AbortSignal) {
    const { valid } = await this.connection.call({ action: "validate", root: this.root, cursor }, signal);
    if (typeof valid !== "boolean") throw new SheetsError("input");
    return valid;
  }

  async submit(changes: readonly ResolvedSyncChange[], signal?: AbortSignal): Promise<SyncSubmission> {
    try {
      const batch = changes.map(({ change, entries }) => ({
        entityId: syncedEntityId(change), change, ids: entries.map(syncOperationId),
      }));
      const operationIds = batch.flatMap(item => item.ids);
      const { accepted } = await this.connection.call({ action: "submit", root: this.root, deviceId: this.deviceId, batch }, signal);
      if (!Array.isArray(accepted) || accepted.length !== operationIds.length || accepted.some((id, i) => id !== operationIds[i])) {
        throw new SheetsError("input");
      }
      return { operationIds };
    } catch (failure) {
      // The whole batch is atomic. An ambiguous response leaves every ID pending.
      return { operationIds: [], failure };
    }
  }

  async pull(cursor: SyncCursor, limit: number, signal?: AbortSignal): Promise<SyncPullPage> {
    const { records, done } = await this.connection.call({ action: "pull", root: this.root, cursor, limit }, signal);
    if (!Array.isArray(records) || records.length > limit || typeof done !== "boolean") throw new SheetsError("input");
    const changes = (records as LogEntry[]).map(({ change, entityId, changedAt, checkpoint }, i) => {
      if (!isUuid(checkpoint) || syncedEntityId(change) !== entityId) throw new SheetsError("input");
      return { sequence: cursor.afterSequence + i + 1, entityId, entityType: change.entityType, changedAt, checkpoint, revision: change.deviceRevision };
    });
    const last = changes.at(-1);
    const nextCursor = last ? { generation: 1, afterSequence: last.sequence, checkpoint: last.checkpoint } : cursor;
    const page = { changes, nextCursor, isDone: done, resetRequired: false };
    assertSyncChangePage(cursor, page);
    return { page, changes: records.map((r: LogEntry) => r.change) };
  }
}

async function status(config: SheetsConfig, action: "check" | "initialize"): Promise<RemoteConnectionStatus> {
  try {
    const { initialized, root, schemaVersion } = await new SheetsConnection(config).call({ action });
    if (initialized === false && action === "check") return { reachable: true, initialized: false };
    if (initialized !== true || typeof root !== "string" || !isUuid(root)) throw new SheetsError("input");
    if (schemaVersion !== undefined && schemaVersion !== 1 && schemaVersion !== 2) throw new SheetsError("version");
    return { reachable: true, initialized: true, schemaVersion: schemaVersion ?? 1 };
  } catch (error) {
    return { reachable: false, initialized: false, problem: error instanceof SheetsError ? error.message : "Could not reach Google Sheets." };
  }
}

export const sheetsProvider: RemoteProvider<SheetsConfig> = {
  id: "sheets",
  environmentVariable: "LEAFLOGUE_SHEETS_URL",
  fromEnvironment: value => ({ provider: "sheets", sheetsUrl: parse(value).sheetsUrl, source: "environment" }),
  fromFile: saved => ({ provider: "sheets", sheetsUrl: parse(saved.sheetsUrl).sheetsUrl, source: "config" }),
  toFile: input => ({ sheetsUrl: parse(input.sheetsUrl).sheetsUrl }),
  parseInput: input => ({ provider: "sheets", sheetsUrl: parse(input.sheetsUrl).sheetsUrl }),
  address: config => config.sheetsUrl,
  inputAddress: input => input.sheetsUrl,
  summarize: config => ({
    configured: true, provider: "sheets", source: config.source, transport: "tls",
    host: "docs.google.com", database: parse(config.sheetsUrl).spreadsheetId,
  }),
  ready: config => Boolean(config.accessToken),
  check: config => status(config, "check"),
  initialize: config => status(config, "initialize"),
  async connect(config, context) {
    const connection = new SheetsConnection(config);
    const { initialized, root } = await connection.call({ action: "check" }, context.signal);
    if (initialized !== true || typeof root !== "string" || !isUuid(root)) throw new SheetsError("empty");
    context.onPrepare();
    return {
      capabilities: { typedQuoteLocations: true, workMetadata: true, workLinks: true, reflectionMembership: true, librarySettings: true },
      transport: new SheetsTransport(connection, root, context.deviceId),
    };
  },
};
