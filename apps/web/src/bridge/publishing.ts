import type { LeaflogueBridge, PassagePublication } from "@leaflogue/contracts";
import { httpsOrigin } from "../deployment";
import type { LibraryClient } from "./client";

type Publishing = NonNullable<LeaflogueBridge["publishing"]>;

/**
 * Where a copy's public passage pages live (VITE_LEAFLOGUE_PUBLIC_LINKS), or
 * nothing when the copy has none. Leaflogue's web app serves no public pages
 * itself; a host that does, such as Libredex, builds its copy with its own
 * address. A bad address stops the copy rather than producing broken links.
 */
export function publicLinkBase(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const origin = httpsOrigin(raw);
  if (!origin) throw new Error("This copy of Leaflogue was built with an address for its public pages that isn't a plain https address.");
  return origin;
}

/** Public links to single passages, over the backend's publication functions and the host's /p and /embed pages. */
export function createPublishing(client: LibraryClient, linkBase: string): Publishing {
  return {
    passageUrl: (publicId) => `${linkBase}/p/${publicId}`,
    embedUrl: (publicId) => `${linkBase}/embed/${publicId}`,
    settings: (highlightId) => client.query<PassagePublication | null>("publicationRuntime:settings", { highlightId }),
    publish: ({ highlightId, noteIds, rightsConfirmed }) =>
      client.mutation<{ publicId: string }>("publicationRuntime:publish", { highlightId, noteIds: [...noteIds], rightsConfirmed }),
    withdraw: async (publicId) => { await client.mutation<null>("publicationRuntime:withdraw", { publicId }); },
  };
}
