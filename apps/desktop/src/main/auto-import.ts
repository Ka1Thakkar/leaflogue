import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isImportProvider, type ConnectedReader, type ImportDocument, type ImportProvider } from "@leaflogue/contracts";
import { createAutoImporter as createSharedAutoImporter, type AutoImporterOptions } from "@leaflogue/domain";
import type { DetectedReader } from "./connected-readers";

export { automaticSelections } from "@leaflogue/domain";

/**
 * Automatic import from approved e-readers on the desktop: where approvals are
 * kept, and how unchanged highlights are recognised. The import itself is
 * shared with the web app (`createAutoImporter` in @leaflogue/domain).
 */

const READER_KINDS: readonly ConnectedReader["kind"][] = ["kobo", "kindle", "koreader", "pocketbook", "tolino", "boox"];
const MAX_APPROVALS = 32;
const MAX_FILE_BYTES = 64 * 1024;

export interface StoredApproval {
  readonly readerId: string;
  readonly kind: ConnectedReader["kind"];
  readonly label: string;
  readonly provider: ImportProvider;
  readonly sourceId: string;
  readonly approvedAt: number;
  /** What was last imported automatically, so an unchanged reader is skipped. */
  readonly fingerprint?: string;
  readonly lastImportedAt?: number;
}

function isApproval(value: unknown): value is StoredApproval {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.readerId === "string" && /^[0-9a-f]{32}$/u.test(item.readerId)
    && READER_KINDS.includes(item.kind as ConnectedReader["kind"])
    && typeof item.label === "string" && item.label.length <= 200
    && isImportProvider(item.provider)
    && typeof item.sourceId === "string" && item.sourceId.length > 0 && item.sourceId.length <= 100
    && typeof item.approvedAt === "number" && Number.isFinite(item.approvedAt)
    && (item.fingerprint === undefined || (typeof item.fingerprint === "string" && /^[0-9a-f]{64}$/u.test(item.fingerprint)))
    && (item.lastImportedAt === undefined || (typeof item.lastImportedAt === "number" && Number.isFinite(item.lastImportedAt)));
}

/**
 * Approved readers, kept in a small file beside this computer's other
 * settings. They are not synced: the same reader is plugged into one computer.
 * A missing, replaced or malformed file means nothing is approved.
 */
export class ReaderApprovals {
  readonly #file: string;
  constructor(file: string) { this.#file = file; }

  list(): StoredApproval[] {
    try {
      const info = lstatSync(this.#file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) return [];
      const stored = JSON.parse(readFileSync(this.#file, "utf8")) as { approvals?: unknown };
      return Array.isArray(stored.approvals) ? stored.approvals.filter(isApproval).slice(0, MAX_APPROVALS) : [];
    } catch {
      return [];
    }
  }

  get(readerId: string): StoredApproval | undefined {
    return this.list().find((approval) => approval.readerId === readerId);
  }

  approve(approval: StoredApproval): void {
    const others = this.list().filter(({ readerId }) => readerId !== approval.readerId);
    if (others.length >= MAX_APPROVALS) throw new Error(`At most ${MAX_APPROVALS} readers can import automatically`);
    this.#write([...others, approval]);
  }

  remove(readerId: string): void {
    this.#write(this.list().filter((approval) => approval.readerId !== readerId));
  }

  recordImport(readerId: string, label: string, fingerprint: string, at: number): void {
    this.#write(this.list().map((approval) => approval.readerId === readerId ? { ...approval, label, fingerprint, lastImportedAt: at } : approval));
  }

  #write(approvals: readonly StoredApproval[]): void {
    if (existsSync(this.#file) && lstatSync(this.#file).isSymbolicLink()) throw new Error("Reader approvals file must not be a symbolic link");
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify({ version: 1, approvals })}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temporary, this.#file);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/** What an import would write, so the same highlights are recognised next time. */
export function importFingerprint(provider: ImportProvider, document: ImportDocument): string {
  return createHash("sha256").update(provider).update("\0").update(JSON.stringify(document)).digest("hex");
}

/**
 * The shared automatic importer, recognising unchanged highlights by a hash
 * of what the import would write.
 */
/** A watched folder's revision is read from the reader itself, so a new export is imported again. */
export function createAutoImporter(options: Omit<AutoImporterOptions<DetectedReader>, "fingerprint">) {
  return createSharedAutoImporter<DetectedReader>({
    revision: (reader) => reader.revision,
    ...options,
    fingerprint: (pending) => importFingerprint(pending.provider, pending.preview.document),
  });
}
