import type { CatalogSearch } from "@leaflogue/contracts";
import type {
  BookId,
  ImportAnnotation,
  ImportConflict,
  ImportConflictId,
  LeaflogueBridge,
  SystemCapabilities,
  SystemHost,
} from "@leaflogue/contracts";
import type { Transport } from "../transport/transport";
import { createAi } from "./ai";
import { createAppearance } from "./appearance";
import { booksAsWorks, createWorks, everyMediumReads, everyMediumWrites } from "./works";
import { desktopOnly, LibraryClient } from "./client";
import { createDashboards, createWidgets } from "./dashboards";
import { createLibrary } from "./library";
import { createReaderImports } from "./readers";
import { createDaily, createOrganization, createThreads, shelfReads } from "./organization";
import { createPublishing } from "./publishing";
import type { WireShelfBook } from "./wire";

export interface WebBridgeOptions {
  readonly transport: Transport;
  readonly libraryId: string;
  readonly host: Extract<SystemHost, { readonly kind: "web" }>;
  readonly signOut: () => Promise<void>;
  /** On Convex: sign out and choose another deployment. */
  readonly changeDeployment?: () => Promise<void>;
  /** On Convex, when this copy has public passage pages: where they live (see publicLinkBase). */
  readonly publicLinks?: string;
}

interface WireImportConflict {
  readonly id: ImportConflictId;
  readonly sourceName: string;
  readonly bookId: BookId;
  /** The annotation as the source last gave it, and as it gives it now, as JSON. */
  readonly previous: string;
  readonly incoming: string;
  readonly createdAt: number;
}

function platform(): SystemCapabilities["platform"] {
  const name = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform;
  if (/mac/iu.test(name)) return "darwin";
  if (/win/iu.test(name)) return "win32";
  return "linux";
}

function annotation(json: string): ImportAnnotation {
  try {
    const value = JSON.parse(json) as unknown;
    if (value && typeof value === "object") return value as ImportAnnotation;
  } catch { /* Shown as an empty version below. */ }
  return { providerRecordId: "", bookProviderRecordId: "" };
}


const QUIET_CALLS = new Set(["catalogRuntime:search", "aiRuntime:companion", "dailyRuntime:ensureDailySelection"]);

/** The interface's `window.leaflogue`, over a library on a hosted backend. */
export function createWebBridge(options: WebBridgeOptions): LeaflogueBridge {
  const listeners = new Set<() => void>();
  let channel: BroadcastChannel | undefined;
  const notify = () => { client.writes++; for (const listener of listeners) listener(); };
  // Every other call changes the library and tells this tab and the others. A refresh runs these, so announcing
  // them would refresh again, forever: a search, a companion answer, and today's pick, which every tab agrees on.
  const changed = <T>(name: string, value: T): T => {
    if (!QUIET_CALLS.has(name)) { notify(); channel?.postMessage("changed"); }
    return value;
  };
  const transport: Transport = {
    // Delegated by name, not spread: the real transports are classes whose methods live on the prototype.
    query: <T>(name: string, args: Record<string, unknown>) => options.transport.query<T>(name, args),
    mutation: async <T>(name: string, args: Record<string, unknown>) => changed(name, await options.transport.mutation<T>(name, args)),
    action: async <T>(name: string, args: Record<string, unknown>) => changed(name, await options.transport.action<T>(name, args)),
  };
  const client = new LibraryClient(transport, options.libraryId);
  // Convex reads films, shows, music and games as well as books; apps/server holds books only.
  const everyMedium = options.host.backend === "convex";
  const shelf = shelfReads(client, everyMedium);
  const workReads = everyMediumReads(client, shelf);
  const { library, statistics } = createLibrary(client, everyMedium);
  // `stop` is for tests; the page keeps checking drives for as long as it is open.
  const readers = createReaderImports(client);

  const capabilities = (): SystemCapabilities => ({
    host: options.host,
    appVersion: "web",
    databaseSchemaVersion: 0,
    features: { ai: true, metadata: false, sync: false },
    persistenceAvailable: true,
    setupRequired: false,
    platform: platform(),
    storagePaths: { configFile: "", libraryFile: "", cacheDirectory: "", stateDirectory: "" },
  });

  return {
    host: options.host,
    dataScope: { key: `${options.host.deployment ?? location.origin}:${options.libraryId}` },
    changes: { onChanged(listener) {
      if (!listeners.size) {
        if (typeof BroadcastChannel !== "undefined") {
          channel = new BroadcastChannel(`leaflogue:${options.host.deployment}:${options.libraryId}`);
          channel.onmessage = () => notify();
        }
        window.addEventListener("focus", notify);
      }
      listeners.add(listener);
      return () => { listeners.delete(listener); if (!listeners.size) { channel?.close(); channel = undefined; window.removeEventListener("focus", notify); } };
    } },
    system: {
      getCapabilities: async () => capabilities(),
      completeSetup: async () => capabilities(),
      async openExternal(url) {
        let parsed: URL;
        try { parsed = new URL(url); } catch { return false; }
        if (parsed.protocol !== "https:") return false;
        if (!window.confirm(`Open this link in a new tab?\n\n${parsed.href}`)) return false;
        window.open(parsed.href, "_blank", "noopener,noreferrer");
        return true;
      },
    },
    catalog: { search: (query: string) => client.action<CatalogSearch>("catalogRuntime:search", { query }) },
    library,
    covers: {
      // The browser loads the image itself; only https covers are shown.
      async resolve(sourceUrl) {
        try {
          const parsed = new URL(sourceUrl);
          return parsed.protocol === "https:" ? { url: parsed.href } : undefined;
        } catch {
          return undefined;
        }
      },
      cancel: async () => undefined,
    },
    organization: createOrganization(client, shelf),
    threads: createThreads(client),
    daily: createDaily(client, everyMedium),
    imports: {
      // Files, and e-reader drives connected in the browser (see readers.ts).
      chooseFile: readers.chooseFile,
      commit: readers.commit,
      chooseFolder: readers.chooseFolder,
      listReaders: readers.listReaders,
      chooseReader: readers.chooseReader,
      onReadersChanged: readers.onReadersChanged,
      ...(readers.connectReader ? {
        connectReader: readers.connectReader,
        allowReader: readers.allowReader,
        listApprovals: readers.listApprovals,
        approveReader: readers.approveReader,
        removeApproval: readers.removeApproval,
        onAutomaticImport: readers.onAutomaticImport,
      } : {}),
      async listConflicts() {
        const conflicts = await client.query<WireImportConflict[]>("importRuntime:listConflicts");
        const titles = new Map<BookId, Promise<string>>();
        const titleOf = (bookId: BookId) => {
          let title = titles.get(bookId);
          if (!title) {
            title = client.query<WireShelfBook | null>("browse:book", { bookId }).then((book) => book?.title ?? "A removed book");
            titles.set(bookId, title);
          }
          return title;
        };
        return Promise.all(conflicts.map(async (conflict): Promise<ImportConflict> => {
          const base = annotation(conflict.previous);
          const incoming = annotation(conflict.incoming);
          return {
            id: conflict.id,
            sourceName: conflict.sourceName,
            bookTitle: await titleOf(conflict.bookId),
            kind: incoming.text?.trim() || base.text?.trim() ? "highlight" : "note",
            base,
            // The backend does not return the reader's current version; the
            // last accepted source version is the closest it has.
            local: base,
            incoming,
            createdAt: conflict.createdAt,
          };
        }));
      },
      async resolveConflict(input) {
        await client.mutation<null>("importRuntime:resolveConflict", {
          conflictId: input.id,
          resolution: input.resolution === "use-incoming" ? "accept-incoming" : "keep-local",
        });
      },
    },
    session: { signOut: options.signOut, ...(options.changeDeployment ? { changeDeployment: options.changeDeployment } : {}) },
    ...(options.publicLinks ? { publishing: createPublishing(client, options.publicLinks) } : {}),
    // The library lives on the backend, so there is nothing to sync.
    sync: {
      listConflicts: async () => ({ conflicts: [], total: 0 }),
      resolveConflict: () => desktopOnly("Reviewing synced versions"),
      run: () => desktopOnly("Syncing"),
      status: async () => ({ state: "off" }),
      onStatus: () => () => undefined,
    },
    backups: {
      create: () => desktopOnly("Making a backup"),
      restore: () => desktopOnly("Restoring a backup"),
    },
    exports: {
      create: () => desktopOnly("Exporting the library"),
      createMarkdown: () => desktopOnly("Exporting Markdown"),
    },
    statistics,
    dashboards: createDashboards(client),
    widgets: createWidgets(),
    updates: {
      check: () => desktopOnly("Checking for updates"),
      install: () => desktopOnly("Installing updates"),
      describe: async () => ({ automaticCheck: false, channel: "stable", buildChannel: "stable" }),
      setAutomaticCheck: () => desktopOnly("Checking for updates"),
      setChannel: () => desktopOnly("Choosing an update channel"),
      onAvailable: () => () => undefined,
    },
    remote: {
      describe: async () => ({ configured: false }),
      save: () => desktopOnly("Connecting a sync database"),
      check: () => desktopOnly("Connecting a sync database"),
      initialize: () => desktopOnly("Connecting a sync database"),
      google: () => desktopOnly("Connecting Google Sheets"),
    },
    works: everyMedium ? createWorks(workReads, everyMediumWrites(client, workReads)) : createWorks(booksAsWorks(library)),
    ai: createAi(client, everyMedium),
    appearance: createAppearance(),
  };
}
