import { useEffect, useState } from "react";
import { ConvexAuthProvider, useAuthActions } from "@convex-dev/auth/react";
import { ConvexReactClient, useConvexAuth } from "convex/react";
import type { LeaflogueBridge } from "@leaflogue/contracts";
import { App } from "@leaflogue/renderer/App";
import { activateStoredAppearance } from "@leaflogue/renderer/appearance";
import { publicLinkBase } from "./bridge/publishing";
import { createWebBridge } from "./bridge/web-bridge";
import { checkDeployment, homePath, normalizeDeployment, pinnedDeployment, savedDeployment } from "./deployment";
import { ChooseDeployment, SignIn, StartFailed } from "./SignIn";
import { convexTransport } from "./transport/convex";

type Install = (bridge: LeaflogueBridge) => void;

/** Where readers open this copy, and return after signing in or out. */
const home = homePath(import.meta.env.VITE_LEAFLOGUE_HOME, import.meta.env.BASE_URL);
/** Where this copy's public passage pages live, if it has any. */
const publicLinks = publicLinkBase(import.meta.env.VITE_LEAFLOGUE_PUBLIC_LINKS);

/**
 * The web app on Convex: the reader names their deployment (kept in this
 * browser), then signs in to it. No host decides whose library opens, unless
 * the copy was built for one deployment (see pinnedDeployment).
 */
export function ConvexEntry({ install }: { readonly install: Install }) {
  const pinned = pinnedDeployment(import.meta.env.VITE_LEAFLOGUE_CONVEX_URL);
  if (pinned) return <ConvexApp convexUrl={pinned} install={install} />;
  return <ChosenDeployment install={install} />;
}

function ChosenDeployment({ install }: { readonly install: Install }) {
  const [deployment, setDeployment] = useState(() => savedDeployment.get());
  if (!deployment) {
    return <ChooseDeployment onChoose={async (input) => {
      const url = normalizeDeployment(input);
      if (!url) throw new Error("Enter the deployment's https address, such as https://quiet-otter-123.convex.cloud.");
      await checkDeployment(url);
      savedDeployment.set(url);
      setDeployment(url);
    }} />;
  }
  const change = () => { savedDeployment.forget(); setDeployment(undefined); };
  return <ConvexApp key={deployment} convexUrl={deployment} install={install} onChangeDeployment={change} />;
}

/**
 * One Convex deployment. Convex Auth keeps the reader signed in
 * (and refreshes their token) for as long as this tree is mounted, so the
 * library renders inside it rather than in a root of its own.
 */
function ConvexApp({ convexUrl, install, onChangeDeployment }: { readonly convexUrl: string; readonly install: Install; readonly onChangeDeployment?: () => void }) {
  const [client] = useState(() => new ConvexReactClient(convexUrl));
  return (
    <ConvexAuthProvider client={client}>
      <Gate client={client} convexUrl={convexUrl} install={install} {...(onChangeDeployment ? { onChangeDeployment } : {})} />
    </ConvexAuthProvider>
  );
}

type Opening = { readonly state: "opening" } | { readonly state: "open" } | { readonly state: "failed"; readonly message: string };

function Gate({ client, convexUrl, install, onChangeDeployment }: {
  readonly client: ConvexReactClient;
  readonly convexUrl: string;
  readonly install: Install;
  /** Absent when the copy is built for one deployment. */
  readonly onChangeDeployment?: () => void;
}) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { signIn, signOut } = useAuthActions();
  const [opening, setOpening] = useState<Opening>({ state: "opening" });

  useEffect(() => {
    if (!isAuthenticated || opening.state !== "opening") return;
    let active = true;
    void (async () => {
      const transport = convexTransport(client);
      try {
        // Asked together: neither answer depends on the other. A host without the
        // standalone account query still opens; the panel just shows no email.
        const [[library], account] = await Promise.all([
          transport.query<{ libraryId: string }[]>("access:myLibraries", {}),
          transport.query<{ email?: string } | null>("auth:account", {}).catch(() => null),
        ]);
        if (!library) throw new Error("Your account has no library on this deployment yet. Sign out and in again, or ask whoever runs it to add you.");
        install(createWebBridge({
          transport,
          libraryId: library.libraryId,
          host: { kind: "web", backend: "convex", deployment: convexUrl, ...(account?.email ? { account: account.email } : {}) },
          signOut: async () => { await signOut(); window.location.assign(home); },
          ...(onChangeDeployment ? { changeDeployment: async () => { await signOut(); savedDeployment.forget(); window.location.assign(home); } } : {}),
          ...(publicLinks ? { publicLinks } : {}),
        }));
        await activateStoredAppearance(() => window.leaflogue.appearance.describe());
        if (active) setOpening({ state: "open" });
      } catch (error) {
        if (active) setOpening({ state: "failed", message: error instanceof Error ? error.message : "Leaflogue could not open your library." });
      }
    })();
    return () => { active = false; };
  }, [client, convexUrl, install, isAuthenticated, onChangeDeployment, opening.state, signOut]);

  if (isLoading) return null;
  // Google returns the reader to the deployment's SITE_URL plus this path, so a
  // copy served from a sub-path asks to come back there.
  if (!isAuthenticated) return <SignIn deployment={convexUrl} onSignIn={() => void signIn("google", { redirectTo: home })} {...(onChangeDeployment ? { onChangeDeployment } : {})} />;
  if (opening.state === "failed") return <StartFailed message={opening.message} />;
  return opening.state === "open" ? <App /> : null;
}
