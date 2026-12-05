import type { DataModelFromSchemaDefinition, FunctionReference, GenericMutationCtx, GenericQueryCtx } from "convex/server";
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { isUuid } from "@leaflogue/contracts";
import { identityKey } from "./hostIdentity";
import schema from "./schema";

type DataModel = DataModelFromSchemaDefinition<typeof schema>;
type AccessContext = Pick<GenericQueryCtx<DataModel> | GenericMutationCtx<DataModel>, "auth" | "db">;
export type LibraryRole = "owner" | "editor" | "viewer";

export async function requireLibraryAccess(
  ctx: AccessContext,
  libraryId: string,
  permission: "read" | "write",
): Promise<LibraryRole> {
  const identity = await identityKey(ctx);
  if (!identity) throw accessFailure("LEAFLOGUE_AUTH_REQUIRED", "Authentication is required");
  const membership = await ctx.db
    .query("libraryMembers")
    .withIndex("by_identity_and_library", (query) => query
      .eq("identityTokenIdentifier", identity)
      .eq("libraryId", libraryId))
    .unique();
  if (!membership || (permission === "write" && membership.role === "viewer")) {
    throw accessFailure("LEAFLOGUE_ACCESS_DENIED", "Library access is denied");
  }
  return membership.role;
}

/**
 * Production Convex deployments redact plain error text before it reaches a
 * client, so authorization failures carry a stable code the desktop can act on.
 */
export function accessFailure(
  code: "LEAFLOGUE_AUTH_REQUIRED" | "LEAFLOGUE_ACCESS_DENIED" | "LEAFLOGUE_SESSION_INACTIVE" | "LEAFLOGUE_MIGRATION_REQUIRED" |
    "LEAFLOGUE_SYNC_KEY_UNCONFIGURED" | "LEAFLOGUE_SYNC_KEY_INVALID" | "LEAFLOGUE_LIBRARY_SELECTION_REQUIRED",
  message: string,
): ConvexError<{ code: string; message: string }> {
  return new ConvexError({ code, message });
}

export function requireTokenIdentifier(value: string): string {
  const normalized = value.trim();
  if (normalized !== value || normalized.length < 3 || normalized.length > 2_048) {
    throw new Error("Identity token identifier is invalid");
  }
  return normalized;
}

export function requireLibraryId(value: string): string {
  if (!isUuid(value)) throw new Error("Library ID is invalid");
  return value;
}

export function requireGeneration(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Library sync generation is invalid");
  return value;
}

/** A public mutation handler that checks write access to `args.libraryId`, then runs the internal mutation `target`. */
export function writeGuarded<Args extends { readonly libraryId: string }, Result>(target: FunctionReference<"mutation", "internal", Args, Result>) {
  return async (ctx: GenericMutationCtx<DataModel>, args: Args): Promise<Result> => {
    await requireLibraryAccess(ctx, args.libraryId, "write");
    return ctx.runMutation(target as never, args as never) as Promise<Result>;
  };
}

/** A typed reference to an internal mutation by its `module:function` name. */
export function internalMutationRef<Args extends Record<string, unknown>, Result>(name: string): FunctionReference<"mutation", "internal", Args, Result> {
  return makeFunctionReference<"mutation", Args, Result>(name) as unknown as FunctionReference<"mutation", "internal", Args, Result>;
}
