import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function mcpAccessFile(directory: string): string { return join(directory, "mcp-access.json"); }

/**
 * What outside agents may do: read the library, and separately suggest
 * changes for the reader to confirm in the app. Missing, malformed or
 * replaced access files fail closed on every tool call.
 */
export function readMcpAccess(file: string): { readonly enabled: boolean; readonly suggestions: boolean } {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) return { enabled: false, suggestions: false };
    const stored = JSON.parse(readFileSync(file, "utf8")) as { enabled?: unknown; suggestions?: unknown };
    const enabled = stored.enabled === true;
    return { enabled, suggestions: enabled && stored.suggestions === true };
  } catch { return { enabled: false, suggestions: false }; }
}

export function mcpAccessEnabled(file: string): boolean { return readMcpAccess(file).enabled; }

export function saveMcpAccess(file: string, enabled: boolean, suggestions = false): void {
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error("MCP access file must not be a symbolic link");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify({ version: 1, enabled, suggestions: enabled && suggestions })}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } finally { rmSync(temporary, { force: true }); }
}
