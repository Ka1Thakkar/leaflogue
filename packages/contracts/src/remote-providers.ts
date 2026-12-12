/**
 * What the interface needs to know about each remote sync provider. The
 * provider's behaviour lives in @leaflogue/remote; this half is plain data so
 * the renderer can draw its forms without loading Node code.
 *
 * To add a provider: describe it here, write its module in @leaflogue/remote
 * (see `RemoteProvider`), and register it in `remote-providers.ts` there.
 * Settings can also show provider-only steps through `PROVIDER_GUIDES`.
 */
export interface RemoteProviderDescription {
  /** The provider's name, as the reader sees it. */
  readonly label: string;
  /** One line under the provider's name in first-run setup. */
  readonly choice: string;
  readonly icon: "database" | "cloud";
  /** The paragraph above the connection field in first-run setup. */
  readonly setupLead: string;
  /** The address sync uses, saved under `field` in the config file's `sync` section. */
  readonly connection: {
    readonly field: string;
    readonly label: string;
    readonly placeholder: string;
    /** The address carries credentials, so the field hides what is typed. */
    readonly secret: boolean;
  };
  /** A shared secret saved separately from the address. Leaving it blank keeps the saved one. */
  readonly syncKey?: {
    readonly label: string;
    readonly placeholder: string;
    readonly minLength: number;
  };
  /** The second line of the saved connection's summary. */
  readonly detail: {
    readonly label: string;
    readonly summaryField: "database" | "deployment";
    readonly fallback?: string;
  };
  /** The provider's schema can be created from the app; absent when the provider's own tools do it. */
  readonly initialize?: { readonly confirm: string };
}

export const REMOTE_PROVIDER_DESCRIPTIONS = {
  postgres: {
    label: "PostgreSQL",
    choice: "Save a TLS database URL in protected config.",
    icon: "database",
    setupLead: "Paste the connection URL once. Leaflogue writes it to the protected config shown earlier and never returns it to the interface.",
    connection: { field: "databaseUrl", label: "PostgreSQL connection URL", placeholder: "postgresql://…", secret: true },
    detail: { label: "Database", summaryField: "database", fallback: "Default database" },
    initialize: { confirm: "This creates Leaflogue’s versioned schema and tables in this PostgreSQL database." },
  },
  convex: {
    label: "Convex",
    choice: "Save a deployment URL; deploy schema through the Convex CLI.",
    icon: "cloud",
    setupLead: "Paste the credential-free deployment URL now. Add the sync key in Settings before your first sync; backend deployment stays in the Convex CLI.",
    connection: { field: "deploymentUrl", label: "Convex deployment URL", placeholder: "https://…convex.cloud", secret: false },
    syncKey: { label: "Sync key", placeholder: "The value of LEAFLOGUE_SYNC_KEY", minLength: 32 },
    detail: { label: "Deployment", summaryField: "deployment" },
  },
  sheets: {
    label: "Google Sheets (experimental)",
    choice: "Use a private spreadsheet and your own Apps Script deployment.",
    icon: "cloud",
    setupLead: "Save your spreadsheet link with the API deployment ID after #. Connect Google in Settings before syncing.",
    connection: { field: "sheetsUrl", label: "Spreadsheet link with deployment ID", placeholder: "https://docs.google.com/spreadsheets/d/SPREADSHEET_ID#DEPLOYMENT_ID", secret: false },
    detail: { label: "Spreadsheet", summaryField: "database" },
    initialize: { confirm: "Create Leaflogue tabs in this empty spreadsheet? Leaflogue replaces the blank tab and manages the new tabs." },
  },
} as const satisfies Readonly<Record<string, RemoteProviderDescription>>;

type Descriptions = typeof REMOTE_PROVIDER_DESCRIPTIONS;
export type RemoteProviderId = keyof Descriptions;
export const REMOTE_PROVIDER_IDS = Object.keys(REMOTE_PROVIDER_DESCRIPTIONS) as readonly RemoteProviderId[];

export function isRemoteProviderId(value: unknown): value is RemoteProviderId {
  return typeof value === "string" && Object.hasOwn(REMOTE_PROVIDER_DESCRIPTIONS, value);
}

export function describeRemoteProvider(id: RemoteProviderId): RemoteProviderDescription {
  return REMOTE_PROVIDER_DESCRIPTIONS[id];
}

/** "postgres or convex", for errors that list every provider. */
export function remoteProviderList(): string {
  const ids = [...REMOTE_PROVIDER_IDS];
  return ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} or ${ids.at(-1)}`;
}

type SyncKeyInput<P extends RemoteProviderId> = Descriptions[P] extends { readonly syncKey: object }
  ? {
      /** Omitted keeps the saved key. Never returned to the interface. */
      readonly syncKey?: string;
    }
  : unknown;

/** A connection as the reader enters it, before Leaflogue saves it. */
export type RemoteConnectionInput = {
  [P in RemoteProviderId]: { readonly provider: P }
    & { readonly [Field in Descriptions[P]["connection"]["field"]]: string }
    & SyncKeyInput<P>;
}[RemoteProviderId];

export type RemoteSetupInput = RemoteConnectionInput & { readonly location: "default" | "choose" };

/** Build a setup request from the provider's form, whichever provider it is. */
export function remoteSetupInput(
  provider: RemoteProviderId,
  connection: string,
  location: RemoteSetupInput["location"],
  syncKey?: string,
): RemoteSetupInput {
  const description = describeRemoteProvider(provider);
  return {
    provider,
    [description.connection.field]: connection,
    location,
    ...(description.syncKey && syncKey?.trim() ? { syncKey } : {}),
  } as RemoteSetupInput;
}
