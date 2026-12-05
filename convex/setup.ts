import { CONVEX_MUTATION_CONTRACT_VERSION, CONVEX_SCHEMA_VERSION } from "@leaflogue/contracts";
import { queryGeneric } from "convex/server";
import { v } from "convex/values";

export const status = queryGeneric({
  args: {},
  returns: v.object({
    product: v.literal("leaflogue"),
    schemaVersion: v.number(),
    mutationContractVersion: v.number(),
  }),
  handler: () => ({
    product: "leaflogue" as const,
    schemaVersion: CONVEX_SCHEMA_VERSION,
    mutationContractVersion: CONVEX_MUTATION_CONTRACT_VERSION,
  }),
});
