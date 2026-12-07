/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set when building a copy for one Convex deployment; see pinnedDeployment. */
  readonly VITE_LEAFLOGUE_CONVEX_URL?: string;
  /** Set when the host serves public passage pages at /p/; see publicLinkBase. */
  readonly VITE_LEAFLOGUE_PUBLIC_LINKS?: string;
  /** Set when the host opens the copy at another address than its files; see homePath. */
  readonly VITE_LEAFLOGUE_HOME?: string;
}
