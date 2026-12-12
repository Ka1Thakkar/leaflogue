import { describe, expect, it } from "vitest";
import { REMOTE_PROVIDER_IDS, describeRemoteProvider, isRemoteProviderId, remoteProviderList, remoteSetupInput } from "./remote-providers";

describe("remote provider descriptions", () => {
  it("names every provider once and recognises only those", () => {
    expect(REMOTE_PROVIDER_IDS).toEqual(["postgres", "convex", "sheets"]);
    expect(remoteProviderList()).toBe("postgres, convex or sheets");
    expect(isRemoteProviderId("convex")).toBe(true);
    expect(isRemoteProviderId("toString")).toBe(false);
    expect(isRemoteProviderId(undefined)).toBe(false);
  });

  it("builds each provider's setup request from its own field", () => {
    expect(remoteSetupInput("postgres", "postgresql://db", "default", "ignored key"))
      .toEqual({ provider: "postgres", databaseUrl: "postgresql://db", location: "default" });
    expect(remoteSetupInput("convex", "https://a.convex.cloud", "choose", "k".repeat(32)))
      .toEqual({ provider: "convex", deploymentUrl: "https://a.convex.cloud", location: "choose", syncKey: "k".repeat(32) });
    // A blank key keeps the saved one, so it is left out.
    expect(remoteSetupInput("convex", "", "default", "  ")).toEqual({ provider: "convex", deploymentUrl: "", location: "default" });
  });

  it("keeps secrets out of visible fields", () => {
    for (const id of REMOTE_PROVIDER_IDS) {
      const { connection } = describeRemoteProvider(id);
      expect(connection.secret).toBe(id === "postgres");
    }
  });
});
