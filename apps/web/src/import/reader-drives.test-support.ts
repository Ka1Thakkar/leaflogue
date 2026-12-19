import type { DirectoryHandleLike } from "./reader-drives";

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
  });
  return Object.assign(root, folder(""));
}

/** A Kindle highlight, as the Kindle writes it. */
export const CLIPPINGS = "Harbour of Small Lights (Tomas Reyes)\r\n- Your Highlight on Location 120-122 | Added on Monday, January 5, 2026 9:15:00 PM\r\n\r\nThe lighthouse kept a ledger.\r\n==========\r\n";
