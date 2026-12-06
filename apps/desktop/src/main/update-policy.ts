import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { win32 } from "node:path";
import type { UpdateSettings } from "@leaflogue/contracts";
import { plainObject } from "./ipc-guards";

/**
 * A small policy file for packagers and workplace installs. It can turn
 * updates off, keep checks manual or automatic, block the beta channel, and
 * point at a mirror. It can never loosen signing: manifests from a mirror
 * must still be signed by a key compiled into the app. A policy file that
 * exists but can't be read or understood turns updates off (fails closed).
 *
 *   { "version": 1, "updates": { "mode": "manual", "blockBeta": true, "feedUrl": "https://mirror.example.org/leaflogue" } }
 */
export type UpdatePolicyMode = "off" | "manual" | "auto";

export type UpdatePolicy =
  | { readonly managed: false }
  | {
      readonly managed: true;
      /** off: no checks or installs. manual: checks only when asked. auto: the daily check stays on. Absent: the reader decides. */
      readonly mode?: UpdatePolicyMode;
      readonly blockBeta: boolean;
      /** HTTPS folder holding the manifests, signatures and the files they name. */
      readonly feedUrl?: string;
      /** The file exists but couldn't be used, so updates are off. */
      readonly invalid?: true;
    };

const MAX_POLICY_BYTES = 64 * 1024;
const MODES: readonly UpdatePolicyMode[] = ["off", "manual", "auto"];
const FAIL_CLOSED: UpdatePolicy = { managed: true, mode: "off", blockBeta: true, invalid: true };

/** Where the policy lives: a system folder only an administrator can write. */
export function updatePolicyPath(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv): string {
  if (platform === "darwin") return "/Library/Application Support/Leaflogue/policy.json";
  if (platform === "win32") return win32.join(environment.ProgramData || "C:\\ProgramData", "Leaflogue", "policy.json");
  return "/etc/leaflogue/policy.json";
}

function feedUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return undefined;
  return url.href.replace(/\/+$/u, "");
}

function parse(text: string): UpdatePolicy {
  const value: unknown = JSON.parse(text);
  if (!plainObject(value) || value.version !== 1 || Object.keys(value).some((key) => key !== "version" && key !== "updates")) return FAIL_CLOSED;
  const updates = value.updates;
  if (!plainObject(updates) || Object.keys(updates).some((key) => key !== "mode" && key !== "blockBeta" && key !== "feedUrl")) return FAIL_CLOSED;
  if (updates.mode !== undefined && !MODES.includes(updates.mode as UpdatePolicyMode)) return FAIL_CLOSED;
  if (updates.blockBeta !== undefined && typeof updates.blockBeta !== "boolean") return FAIL_CLOSED;
  const feed = updates.feedUrl === undefined ? undefined : feedUrl(updates.feedUrl);
  if (updates.feedUrl !== undefined && !feed) return FAIL_CLOSED;
  return {
    managed: true,
    ...(updates.mode ? { mode: updates.mode as UpdatePolicyMode } : {}),
    blockBeta: updates.blockBeta === true,
    ...(feed ? { feedUrl: feed } : {}),
  };
}

export interface UpdatePolicyEffects {
  /** No checks or installs at all. */
  readonly disabled: boolean;
  readonly allowedChannels?: readonly ("stable" | "beta")[];
  readonly feedUrl?: string;
  /** Whether the daily check runs, given the reader's saved choice. */
  readonly automaticCheck: (saved: boolean) => boolean;
  /** What Settings is told, so it can lock what the policy decides. */
  readonly settings: Pick<UpdateSettings, "policy" | "channelLocked" | "automaticCheckLocked">;
}

export function updatePolicyEffects(policy: UpdatePolicy): UpdatePolicyEffects {
  if (!policy.managed) return { disabled: false, automaticCheck: (saved) => saved, settings: {} };
  const disabled = policy.mode === "off";
  const channelLocked = disabled || policy.blockBeta;
  return {
    disabled,
    ...(policy.blockBeta ? { allowedChannels: ["stable"] as const } : {}),
    ...(policy.feedUrl ? { feedUrl: policy.feedUrl } : {}),
    automaticCheck: (saved) => policy.mode === "auto" ? true : policy.mode ? false : saved,
    settings: {
      policy: policy.invalid ? "invalid" : "managed",
      ...(channelLocked ? { channelLocked: "policy" as const } : {}),
      ...(policy.mode ? { automaticCheckLocked: true as const } : {}),
    },
  };
}

export function readUpdatePolicy(path: string): UpdatePolicy {
  let bytes: Buffer;
  try {
    // Check the size before reading, so an oversized file is refused without loading it.
    const descriptor = openSync(path, "r");
    try {
      if (fstatSync(descriptor).size > MAX_POLICY_BYTES) return FAIL_CLOSED;
      bytes = readFileSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  } catch (error) {
    // Only a missing file means "no policy"; any other failure fails closed.
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { managed: false } : FAIL_CLOSED;
  }
  if (bytes.byteLength > MAX_POLICY_BYTES) return FAIL_CLOSED;
  try {
    return parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return FAIL_CLOSED;
  }
}
