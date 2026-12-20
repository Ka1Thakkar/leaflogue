import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { ConnectedReader } from "@leaflogue/contracts";
import { BOOX_FOLDERS, KOBO_VERSION_FILE, KOBO_VERSION_MAX_BYTES, koboSerial, KOREADER_FOLDERS, looksLikeTolinoNotes, READER_FILES } from "@leaflogue/importers";

/**
 * Notices an e-reader mounted as a USB drive (roadmap: reader features),
 * so the import dialog can offer it without a file picker. It only lists the
 * usual mount folders one level deep and checks for the reader's own file;
 * it never writes to the device. The renderer sees an opaque ID and the
 * volume's name, never the path.
 *
 * The ID follows the device rather than where it is mounted: the same Kobo
 * keeps its ID when its drive is renamed or mounts somewhere else, and two
 * Kobos that are both called KOBOeReader get different ones.
 */

export interface DetectedReader extends ConnectedReader {
  /** The annotations file on the device, or the drive for KOReader. Kept in the main process. */
  readonly path: string;
  /**
   * What identifies the device across mounts, best first: a Kobo's serial,
   * an MTP device's name (which carries its serial), the volume's UUID, and
   * failing those the drive's name. Kept in the main process.
   */
  readonly device: string;
  /**
   * What a reader that stays connected holds right now, for a watched folder
   * of exports: a change imports it again. Kept in the main process.
   */
  readonly revision?: string;
}

/** Works out what identifies the device mounted at `volume`, whose files are under `root`. */
export type IdentifyDevice = (volume: string, root: string, label: string) => string;

const MAX_VOLUMES = 32;
const MAX_CACHED_VOLUMES = 256;

/**
 * Folders where the desktop mounts removable drives. On Linux this includes
 * GVFS, which mounts MTP devices (Boox, newer Kindles) at
 * `/run/user/<uid>/gvfs/mtp:host=…`, one folder per storage area inside.
 * Windows has none: its drive letters are listed instead (windows-drives.ts).
 */
export function mountRoots(platform: NodeJS.Platform, user: string | undefined, uid?: number): string[] {
  if (platform === "darwin") return ["/Volumes"];
  if (platform !== "linux") return [];
  return [
    ...(user ? [join("/run/media", user), join("/media", user)] : []),
    "/media",
    "/mnt",
    ...(uid !== undefined ? [join("/run/user", String(uid), "gvfs")] : []),
  ];
}

/** "mtp:host=Onyx_Note_Air3_C_123" → "Onyx Note Air3 C"; other names are kept. */
function volumeLabel(volume: string): string {
  const name = basename(volume);
  const host = /^mtp:host=(.+)$/u.exec(name)?.[1];
  if (!host) return name;
  return decodeURIComponent(host.replace(/%(?![0-9A-Fa-f]{2})/gu, "%25")).replace(/_[0-9A-Fa-f]{6,}$/u, "").replace(/_/gu, " ").trim() || name;
}

/**
 * Where to look on one mount: the mount itself, and for an MTP device each
 * storage area inside it ("Internal shared storage", "Internal Storage").
 */
function readerRoots(volume: string): string[] {
  if (!basename(volume).startsWith("mtp:")) return [volume];
  return volumes(volume).slice(0, 4);
}

function isRegularFile(path: string): boolean {
  try {
    const info = lstatSync(path);
    return info.isFile() && !info.isSymbolicLink();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    const info = lstatSync(path);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch {
    return false;
  }
}

/** The start of a small file on the device, or undefined when it cannot be read. */
function readStart(path: string, maximum: number): string | undefined {
  let descriptor: number | undefined;
  try {
    // No-follow and non-blocking: an MTP or FUSE mount could otherwise hang the poll.
    descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const buffer = Buffer.alloc(maximum);
    const read = readSync(descriptor, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/** A notes.txt is only offered when its start reads like Tolino's, so any USB stick with one is not. */
function looksLikeTolinoFile(path: string): boolean {
  const start = readStart(path, 64 * 1024);
  return start !== undefined && looksLikeTolinoNotes(start);
}

function hasTextFile(folder: string): boolean {
  try {
    return readdirSync(folder, { withFileTypes: true }).some((entry) => entry.isFile() && /\.txt$/iu.test(entry.name));
  } catch {
    return false;
  }
}

function volumes(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .slice(0, MAX_VOLUMES)
      .map((entry) => join(root, entry.name));
  } catch {
    return [];
  }
}

/** Undo the octal escapes (`\040` for a space) Linux uses in mountinfo. */
function unescapeMount(value: string): string {
  return value.replace(/\\([0-7]{3})/gu, (_, code: string) => String.fromCharCode(Number.parseInt(code, 8)));
}

/** The device mounted at `mountPoint`, from the text of /proc/self/mountinfo; the last mount there wins. */
export function mountSource(mountinfo: string, mountPoint: string): string | undefined {
  let source: string | undefined;
  for (const line of mountinfo.split("\n")) {
    const separator = line.indexOf(" - ");
    if (separator < 0) continue;
    const point = line.slice(0, separator).split(" ")[4];
    const device = line.slice(separator + 3).split(" ")[1];
    if (point !== undefined && device !== undefined && unescapeMount(point) === mountPoint) source = unescapeMount(device);
  }
  return source;
}

/** The volume's UUID as the system reports it; undefined for MTP devices and when there is none. */
export function volumeUuid(volume: string, platform: NodeJS.Platform = process.platform): string | undefined {
  try {
    if (platform === "win32") {
      // A drive's device number is its volume serial number, which stays until the drive is formatted.
      const serial = lstatSync(volume).dev;
      return serial > 0 ? serial.toString(16).toLocaleUpperCase("en").padStart(8, "0") : undefined;
    }
    if (platform === "darwin") {
      const info = execFileSync("/usr/sbin/diskutil", ["info", "-plist", volume], { encoding: "utf8", timeout: 2_000, stdio: ["ignore", "pipe", "ignore"] });
      return /<key>VolumeUUID<\/key>\s*<string>([0-9A-Fa-f-]{8,64})<\/string>/u.exec(info)?.[1]?.toLocaleUpperCase("en");
    }
    if (platform === "linux") {
      const source = mountSource(readFileSync("/proc/self/mountinfo", "utf8"), volume);
      if (!source?.startsWith("/dev/")) return undefined;
      const device = realpathSync(source);
      const byUuid = "/dev/disk/by-uuid";
      for (const uuid of readdirSync(byUuid)) {
        if (realpathSync(join(byUuid, uuid)) === device) return uuid.toLocaleUpperCase("en");
      }
    }
  } catch {
    // No UUID: the drive's name stands in.
  }
  return undefined;
}

/**
 * Identify devices, asking the system for a volume's UUID only once per
 * mount: the answer is kept until something else is mounted at that folder.
 */
export function deviceIdentity(uuidOf: (volume: string) => string | undefined = (volume) => volumeUuid(volume)): IdentifyDevice {
  const uuids = new Map<string, string | undefined>();
  return (volume, root, label) => {
    const serial = koboSerial(readStart(join(root, ...KOBO_VERSION_FILE), KOBO_VERSION_MAX_BYTES) ?? "");
    if (serial) return `kobo:${serial}`;
    const name = basename(volume);
    if (name.startsWith("mtp:")) return `mtp:${name}`;
    let mount: string;
    try {
      const info = lstatSync(volume);
      mount = `${volume}\0${info.dev}\0${info.ino}\0${info.birthtimeMs}`;
    } catch {
      return `label:${label}`;
    }
    if (!uuids.has(mount)) {
      if (uuids.size >= MAX_CACHED_VOLUMES) uuids.clear();
      uuids.set(mount, uuidOf(volume));
    }
    const uuid = uuids.get(mount);
    return uuid ? `volume:${uuid}` : `label:${label}`;
  };
}

const defaultIdentity = deviceIdentity();

/**
 * Where to find drives besides the mount folders, and how to name them: on
 * Windows, its drive letters and their names.
 */
export interface DriveLocator {
  readonly volumes: () => readonly string[];
  readonly labelOf: (volume: string) => string;
}

export function findConnectedReaders(roots: readonly string[], identify: IdentifyDevice = defaultIdentity, drives?: DriveLocator): DetectedReader[] {
  const found = new Map<string, DetectedReader>();
  const ids = new Set<string>();
  for (const volume of drives ? drives.volumes() : roots.flatMap(volumes)) {
    // Named only once a reader is found, as asking Windows for a drive's name takes a moment.
    let name: string | undefined;
    const labelOf = () => name ??= drives ? drives.labelOf(volume) : volumeLabel(volume);
    for (const root of readerRoots(volume)) {
      // Only a drive with a reader on it is identified, so other disks are left alone.
      let device: string | undefined;
      // The device, the kind, and where on the device: stable across mounts.
      // Two drives that cannot be told apart fall back to their paths.
      const add = (kind: ConnectedReader["kind"], path: string) => {
        const label = labelOf();
        device ??= identify(volume, root, label);
        const stable = createHash("sha256").update(`${kind}\0${device}\0${relative(volume, path)}`).digest("hex").slice(0, 32);
        const id = ids.has(stable) ? createHash("sha256").update(`${kind}\0${path}`).digest("hex").slice(0, 32) : stable;
        ids.add(id);
        found.set(path, { id, kind, label, path, device });
      };
      for (const { kind, parts } of READER_FILES) {
        const path = join(root, ...parts);
        if (!isRegularFile(path) || found.has(path)) continue;
        if (kind === "tolino" && !looksLikeTolinoFile(path)) continue;
        add(kind, path);
      }
      // KOReader keeps highlights beside each book, so the whole drive is read.
      if (KOREADER_FOLDERS.some((parts) => isDirectory(join(root, ...parts))) && !found.has(root)) add("koreader", root);
      // A Boox shows up over MTP; its notes folder holds NeoReader's exports.
      const notes = BOOX_FOLDERS.map((parts) => join(root, ...parts)).find((path) => isDirectory(path) && hasTextFile(path));
      if (notes && !found.has(notes)) add("boox", notes);
    }
  }
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label) || a.kind.localeCompare(b.kind));
}

/**
 * Check every few seconds and report when the set of connected readers, or
 * what a watched folder holds, changes. `extra` adds readers found another
 * way, such as watched folders. `refresh` checks straight away.
 */
export function watchConnectedReaders(options: {
  readonly roots: readonly string[];
  readonly onChange: (readers: readonly DetectedReader[]) => void;
  readonly extra?: () => readonly DetectedReader[];
  /** Drives found another way than the mount folders: Windows drive letters. */
  readonly drives?: DriveLocator;
  readonly intervalMs?: number;
  readonly identify?: IdentifyDevice;
}): { current(): readonly DetectedReader[]; refresh(): void; stop(): void } {
  const identify = options.identify ?? defaultIdentity;
  const find = () => [...findConnectedReaders(options.roots, identify, options.drives), ...(options.extra?.() ?? [])]
    .sort((a, b) => a.label.localeCompare(b.label) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const signatureOf = (readers: readonly DetectedReader[]) => readers.map(({ id, revision }) => `${id}\0${revision ?? ""}`).join("\n");
  let current = find();
  let signature = signatureOf(current);
  const check = () => {
    const next = find();
    const nextSignature = signatureOf(next);
    if (nextSignature === signature) return;
    current = next;
    signature = nextSignature;
    options.onChange(next);
  };
  const timer = setInterval(check, options.intervalMs ?? 4_000);
  timer.unref();
  return { current: () => current, refresh: check, stop: () => clearInterval(timer) };
}
