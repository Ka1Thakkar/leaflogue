import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

/**
 * Reading and writing Leaflogue's protected configuration file, shared by the
 * modules that own its sections (sync, appearance, AI). Not part of the
 * package's public interface.
 */

export const MAX_CONFIG_BYTES = 64 * 1024;
export const ENVIRONMENT_NAME = /^[A-Z_][A-Z0-9_]*$/;

export interface ConfigFile extends Record<string, unknown> {
  readonly version?: unknown;
  readonly setup?: {
    readonly completedVersion?: unknown;
  };
  readonly sync?: {
    readonly provider?: unknown;
    readonly databaseUrl?: unknown;
    readonly databaseUrlEnv?: unknown;
    readonly deploymentUrl?: unknown;
    readonly syncKey?: unknown;
    readonly syncKeyEnv?: unknown;
  };
  readonly ai?: unknown;
  readonly appearance?: unknown;
  readonly updates?: {
    readonly automaticCheck?: unknown;
    readonly channel?: unknown;
  };
  readonly dashboards?: unknown;
  readonly widgets?: unknown;
  readonly shortcuts?: unknown;
  readonly subtitles?: {
    readonly apiKey?: unknown;
    readonly language?: unknown;
  };
}

/** Where the active configuration lives: the environment's override, else the default. */
export function activeConfigPath(defaultConfigPath: string, environment: NodeJS.ProcessEnv): string {
  return environment.LEAFLOGUE_CONFIG_FILE?.trim() || defaultConfigPath;
}

export function writeConfigDocument(path: string, document: ConfigFile): void {
  const serialized = `${JSON.stringify(document, null, 2)}\n`;
  if (new TextEncoder().encode(serialized).byteLength > MAX_CONFIG_BYTES) {
    throw new Error("Leaflogue configuration must remain smaller than 64 KiB");
  }
  writeFileAtomically(path, serialized, 0o600);
}

export function writeFileAtomically(path: string, contents: string | Uint8Array, mode: number): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporaryPath, contents, { flag: "wx", mode: 0o600, flush: true });
    chmodSync(temporaryPath, mode);
    renameSync(temporaryPath, path);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}

export function readConfigDocument(path: string, platform: NodeJS.Platform): ConfigFile | undefined {
  // Every check runs on the opened file, not the path, so the file cannot be
  // swapped between checking and reading. A link to the file is still allowed
  // (dotfile managers use them); its target must pass the same checks.
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | (platform === "win32" ? 0 : constants.O_NONBLOCK));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Leaflogue could not inspect its configuration file", { cause: error });
  }
  let text: string;
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) {
      throw new Error("Leaflogue configuration must be a regular file smaller than 64 KiB");
    }
    if (platform !== "win32" && (info.mode & 0o077) !== 0) {
      throw new Error("Leaflogue configuration permissions must be 0600");
    }
    if (platform !== "win32" && typeof process.getuid === "function" && info.uid !== process.getuid()) {
      throw new Error("Leaflogue configuration must be owned by the current user");
    }
    const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    let length = 0;
    for (let read = -1; read !== 0 && length <= MAX_CONFIG_BYTES;) {
      read = readSync(descriptor, buffer, length, buffer.length - length, null);
      length += read;
    }
    if (length > MAX_CONFIG_BYTES) throw new Error("Leaflogue configuration must be a regular file smaller than 64 KiB");
    text = buffer.subarray(0, length).toString("utf8");
  } finally {
    closeSync(descriptor);
  }

  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error("Leaflogue configuration is not valid JSON");
  }
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    throw new Error("Leaflogue configuration root must be an object");
  }
  const config = document as ConfigFile;
  if (config.version !== undefined && config.version !== 1) {
    throw new Error("Leaflogue configuration version is not supported");
  }
  return config;
}
