import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseMountvol, windowsDriveLabels, windowsDriveList, windowsDriveRoots } from "./windows-drives";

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

  it("leaves out the system drive", async () => {
    expect(await windowsDriveRoots({ run: () => Promise.resolve(MOUNTVOL), systemDrive: "C:" })).toEqual(["D:\\", "E:\\"]);
    expect(await windowsDriveRoots({ run: () => Promise.resolve(MOUNTVOL), systemDrive: "D:" })).toEqual(["C:\\", "E:\\"]);
  });

  it("tries each letter from D when mountvol can't run", async () => {
    const exists = vi.fn((root: string) => root === "F:\\" || root === "Z:\\");
    expect(await windowsDriveRoots({ run: () => Promise.reject(new Error("not found")), systemDrive: "C:", exists })).toEqual(["F:\\", "Z:\\"]);
    expect(exists).toHaveBeenCalledTimes(23);
    expect(exists).not.toHaveBeenCalledWith("C:\\");
  });

  it("lists drives in the background once a minute, however often they are asked for", async () => {
    let time = 0;
    let output = MOUNTVOL;
    const run = vi.fn(() => Promise.resolve(output));
    const onListed = vi.fn();
    const list = windowsDriveList(onListed, { run, systemDrive: "C:", now: () => time });
    expect(list.volumes()).toEqual([]);
    list.volumes();
    await vi.waitFor(() => expect(onListed).toHaveBeenCalledTimes(1));
    expect(list.volumes()).toEqual(["D:\\", "E:\\"]);
    for (time = 4_000; time < 60_000; time += 4_000) list.volumes();
    expect(run).toHaveBeenCalledTimes(1);

    // Coming back to a window asks at once; an unchanged list tells no one.
    list.refresh();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(onListed).toHaveBeenCalledTimes(1);

    output = "    E:\\\n";
    time += 60_000;
    list.volumes();
    await vi.waitFor(() => expect(onListed).toHaveBeenCalledTimes(2));
    expect(list.volumes()).toEqual(["E:\\"]);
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
  it.runIf(process.platform === "win32")("lists this computer's drives with mountvol", async () => {
    const output = execFileSync("mountvol.exe", [], { encoding: "utf8", windowsHide: true });
    const system = (process.env.SystemDrive ?? "C:").toLocaleUpperCase("en");
    expect(parseMountvol(output)).toContain(`${system}\\`);
    expect(await windowsDriveRoots()).not.toContain(`${system}\\`);
    expect(windowsDriveLabels()(`${system}\\`)).toEqual(expect.any(String));
  });
});
