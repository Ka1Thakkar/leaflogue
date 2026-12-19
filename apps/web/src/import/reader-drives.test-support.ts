import type { DirectoryHandleLike, FileHandleLike } from "./reader-drives";

/** A pretend drive: its files by path, whether it is plugged in, and what the browser would answer. */
export interface FakeDrive extends DirectoryHandleLike {
  files: Record<string, string>;
  plugged: boolean;
  permission: PermissionState;
}

function notFound(): DOMException { return new DOMException("Not found", "NotFoundError"); }

export function fakeDrive(name: string, files: Record<string, string>): FakeDrive {
  const root = { files, plugged: true, permission: "granted" as PermissionState } as FakeDrive;
  const folder = (prefix: string): DirectoryHandleLike => ({
    kind: "directory",
    name: prefix ? prefix.split("/").at(-1)! : name,
    async getDirectoryHandle(part) {
      const path = prefix ? `${prefix}/${part}` : part;
      if (!root.plugged || !Object.keys(root.files).some((file) => file.startsWith(`${path}/`))) throw notFound();
      return folder(path);
    },
    async getFileHandle(part) {
      const path = prefix ? `${prefix}/${part}` : part;
      if (!root.plugged || !(path in root.files)) throw notFound();
      return { getFile: async () => new File([root.files[path]!], part, { lastModified: 1 }) };
    },
    queryPermission: async () => root.permission,
    async requestPermission() { root.permission = "granted"; return root.permission; },
    isSameEntry: async (other) => other === root,
    async *values() {
      if (!root.plugged) throw notFound();
      const within = prefix ? `${prefix}/` : "";
      const names = new Map<string, "file" | "directory">();
      for (const path of Object.keys(root.files)) {
        if (!path.startsWith(within)) continue;
        const [name, ...rest] = path.slice(within.length).split("/");
        names.set(name!, rest.length ? "directory" : "file");
      }
      for (const [name, kind] of names) {
        const path = `${within}${name}`;
        yield kind === "directory"
          ? folder(path)
          : { kind: "file", name, getFile: async () => new File([root.files[path]!], name, { lastModified: 1 }) } satisfies FileHandleLike;
      }
    },
  });
  return Object.assign(root, folder(""));
}

/** A Kindle highlight, as the Kindle writes it. */
export const CLIPPINGS = "Harbour of Small Lights (Tomas Reyes)\r\n- Your Highlight on Location 120-122 | Added on Monday, January 5, 2026 9:15:00 PM\r\n\r\nThe lighthouse kept a ledger.\r\n==========\r\n";

/** A KOReader sidecar with one highlight; its title comes from the folder when the file has none. */
export function koreaderSidecar(text: string): string {
  return `return {
    ["annotations"] = {
        [1] = {
            ["chapter"] = "The Orchard",
            ["datetime"] = "2025-03-02 21:14:05",
            ["pageno"] = 41,
            ["pos0"] = "/body/DocFragment[12]/body/p[3]/text().0",
            ["pos1"] = "/body/DocFragment[12]/body/p[3]/text().24",
            ["text"] = "${text}",
        },
    },
}
`;
}

/** One book's highlights exported by NeoReader on a Boox. */
export function booxExport(title: string, text: string): string {
  return `Reading Notes | <<${title}>>Imogen Vale\n\nThe Orchard\n\n2024-10-27 07:56  |  Page No.: 14\n\n"${text}"\n\n-------------------\n`;
}
