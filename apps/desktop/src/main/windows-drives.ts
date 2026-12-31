import { execFile, execFileSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { promisify } from "node:util";

/**
 * Where an e-reader shows up on Windows: as a drive letter, such as `E:\`.
 * Windows has no folder of mounts to list, so the drive letters come from
 * `mountvol`, which lists local volumes only: mapped network drives, whose
 * folders can take a long time to answer, are never looked at. The system
 * drive is left out. Nothing is written to any drive.
 */

const RUN_TIMEOUT_MS = 2_000;
/** Drive letters a reader can't be on: A and B were floppy drives. */
const FIRST_LETTER = "C".charCodeAt(0);

/**
 * The drive letters in `mountvol`'s listing, as `E:\`. The listing follows
 * the command's help text, whose lines never consist of a drive alone.
 */
export function parseMountvol(output: string): string[] {
  const letters = new Set<string>();
  for (const match of output.matchAll(/^[ \t]+([A-Za-z]):\\[ \t]*$/gmu)) letters.add(match[1]!.toLocaleUpperCase("en"));
  return [...letters].filter((letter) => letter.charCodeAt(0) >= FIRST_LETTER).sort().map((letter) => `${letter}:\\`);
}

async function mountvol(): Promise<string> {
  return (await promisify(execFile)("mountvol.exe", [], { encoding: "utf8", timeout: RUN_TIMEOUT_MS, windowsHide: true })).stdout;
}

interface DriveOptions {
  readonly run?: () => Promise<string>;
  readonly systemDrive?: string | undefined;
  readonly exists?: (path: string) => boolean;
}

/**
 * The drives to look on for a reader. When `mountvol` can't run, every
 * letter from D is tried instead; Windows answers at once for one with no
 * disk in it.
 */
export async function windowsDriveRoots(options: DriveOptions = {}): Promise<string[]> {
  const system = (options.systemDrive ?? process.env.SystemDrive ?? "C:").slice(0, 1).toLocaleUpperCase("en");
  let roots: string[];
  try {
    roots = parseMountvol(await (options.run ?? mountvol)());
  } catch {
    const exists = options.exists ?? existsSync;
    roots = Array.from({ length: 23 }, (_, index) => `${String.fromCharCode("D".charCodeAt(0) + index)}:\\`).filter((root) => exists(root));
  }
  return roots.filter((root) => !root.startsWith(`${system}:`));
}

/** How old the list of drives may get before Windows is asked again. */
const LIST_AGE_MS = 60_000;

/**
 * The drives last listed, for a check that runs every few seconds. Listing
 * them starts a program, so it is done in the background and at most once a
 * minute, or when `refresh` is called because the reader came back to a
 * window. `onListed` runs when the drives turn out to have changed. A drive
 * unplugged in between simply has no reader's files on it.
 */
export function windowsDriveList(onListed: () => void, options: DriveOptions & { readonly now?: () => number } = {}): { readonly volumes: () => readonly string[]; readonly refresh: () => void } {
  const now = options.now ?? Date.now;
  let roots: readonly string[] = [];
  let listedAt = Number.NEGATIVE_INFINITY;
  let listing = false;
  const refresh = () => {
    if (listing) return;
    listing = true;
    void windowsDriveRoots(options).then((next) => {
      const changed = next.join() !== roots.join();
      roots = next;
      listing = false;
      listedAt = now();
      if (changed) onListed();
    });
  };
  return {
    volumes: () => {
      if (now() - listedAt >= LIST_AGE_MS) refresh();
      return roots;
    },
    refresh,
  };
}

/** A drive's name as Windows shows it, or undefined when it has none or can't be asked. */
function volumeName(root: string): string | undefined {
  const letter = root.slice(0, 1);
  if (!/^[A-Z]$/u.test(letter)) return undefined;
  try {
    const name = execFileSync("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command", `[System.IO.DriveInfo]::new('${letter}').VolumeLabel`,
    ], { encoding: "utf8", timeout: RUN_TIMEOUT_MS * 2, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
    return name && name.length <= 100 ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Names drives, asking Windows once per drive and disk: the answer is kept
 * until another disk is in that drive. A drive with no name is "E: drive".
 */
export function windowsDriveLabels(nameOf: (root: string) => string | undefined = volumeName): (root: string) => string {
  const names = new Map<string, string>();
  return (root) => {
    let key = root;
    try {
      // On Windows a drive's device number is its volume serial number.
      key = `${root}\0${lstatSync(root).dev}`;
    } catch {
      // Gone already; named from its letter below.
    }
    let name = names.get(key);
    if (name === undefined) {
      name = nameOf(root) ?? `${root.slice(0, 2)} drive`;
      if (names.size >= 64) names.clear();
      names.set(key, name);
    }
    return name;
  };
}
