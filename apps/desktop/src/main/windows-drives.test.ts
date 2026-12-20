import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseMountvol, windowsDriveLabels, windowsDriveRoots } from "./windows-drives";

/** What `mountvol` prints with no arguments: its help, then each volume and its drive letter. */
const MOUNTVOL = `Creates, deletes, or lists a volume mount point.

MOUNTVOL [drive:]path VolumeName
MOUNTVOL [drive:]path /D
MOUNTVOL [drive:]path /L

    path        Specifies the existing NTFS directory where the mount
                point will reside.
    /D          Removes the volume mount point from the specified directory.

Possible values for VolumeName along with current mount points are:

    \\\\?\\Volume{0f1c7f8e-0000-0000-0000-100000000000}\\
        C:\\

    \\\\?\\Volume{8a7d8c35-0000-0000-0000-000000000000}\\
        *** NO MOUNT POINTS ***

    \\\\?\\Volume{5b2f6c11-0000-0000-0000-000000000000}\\
        E:\\
        C:\\Mounted\\Photos\\

    \\\\?\\Volume{77aa0b2c-0000-0000-0000-000000000000}\\
        d:\\
`;

describe("Windows drive letters", () => {
  it("reads the drive letters from mountvol, leaving out folders a volume is mounted at", () => {
    expect(parseMountvol(MOUNTVOL)).toEqual(["C:\\", "D:\\", "E:\\"]);
    expect(parseMountvol("    A:\\\n    B:\\\n")).toEqual([]);
  });

  it("leaves out the system drive", () => {
    expect(windowsDriveRoots({ run: () => MOUNTVOL, systemDrive: "C:" })).toEqual(["D:\\", "E:\\"]);
    expect(windowsDriveRoots({ run: () => MOUNTVOL, systemDrive: "D:" })).toEqual(["C:\\", "E:\\"]);
  });

  it("tries each letter from D when mountvol can't run", () => {
    const exists = vi.fn((root: string) => root === "F:\\" || root === "Z:\\");
    expect(windowsDriveRoots({ run: () => { throw new Error("not found"); }, systemDrive: "C:", exists })).toEqual(["F:\\", "Z:\\"]);
    expect(exists).toHaveBeenCalledTimes(23);
    expect(exists).not.toHaveBeenCalledWith("C:\\");
  });

  it("asks a drive's name once per disk, and names one without a name by its letter", () => {
    const folder = mkdtempSync(join(tmpdir(), "leaflogue-drive-"));
    try {
      const nameOf = vi.fn((root: string) => root === folder ? "KOBOeReader" : undefined);
      const labelOf = windowsDriveLabels(nameOf);
      expect(labelOf(folder)).toBe("KOBOeReader");
      expect(labelOf(folder)).toBe("KOBOeReader");
      expect(nameOf).toHaveBeenCalledTimes(1);
      expect(labelOf("G:\\")).toBe("G: drive");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  // On a real Windows runner: mountvol runs, and its listing reads as expected.
  it.runIf(process.platform === "win32")("lists this computer's drives with mountvol", () => {
    const output = execFileSync("mountvol.exe", [], { encoding: "utf8", windowsHide: true });
    const system = (process.env.SystemDrive ?? "C:").toLocaleUpperCase("en");
    expect(parseMountvol(output)).toContain(`${system}\\`);
    expect(windowsDriveRoots()).not.toContain(`${system}\\`);
    expect(windowsDriveLabels()(`${system}\\`)).toEqual(expect.any(String));
  });
});
