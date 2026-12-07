/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set when building a copy for one Convex deployment; see pinnedDeployment. */
  readonly VITE_LEAFLOGUE_CONVEX_URL?: string;
}
