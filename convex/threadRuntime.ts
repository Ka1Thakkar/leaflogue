import type { DataModelFromSchemaDefinition, MutationBuilder } from "convex/server";
import { mutationGeneric } from "convex/server";
import { internalMutationRef as reference, writeGuarded as guarded } from "./accessControl";
import {
  createThreadArgs, deleteThreadArgs, setHighlightThreadMembershipArgs, threadMembershipValidator,
  threadValidator, updateThreadArgs, type CreateThreadArgs, type DeleteThreadArgs,
  type SetHighlightThreadMembershipArgs, type ThreadMembershipResult, type ThreadResult, type UpdateThreadArgs,
} from "./threadContracts";
import schema from "./schema";

type DataModel = DataModelFromSchemaDefinition<typeof schema>;
const mutation = mutationGeneric as MutationBuilder<DataModel, "public">;
const internal = {
  createThread: reference<CreateThreadArgs, ThreadResult>("threads:createThread"),
  updateThread: reference<UpdateThreadArgs, ThreadResult>("threads:updateThread"),
  deleteThread: reference<DeleteThreadArgs, null>("threads:deleteThread"),
  setHighlightThreadMembership: reference<SetHighlightThreadMembershipArgs, ThreadMembershipResult>("threads:setHighlightThreadMembership"),
};

export const createThread = mutation({ args: createThreadArgs, returns: threadValidator, handler: guarded(internal.createThread) });
export const updateThread = mutation({ args: updateThreadArgs, returns: threadValidator, handler: guarded(internal.updateThread) });
export const deleteThread = mutation({ args: deleteThreadArgs, handler: guarded(internal.deleteThread) });
export const setHighlightThreadMembership = mutation({
  args: setHighlightThreadMembershipArgs, returns: threadMembershipValidator,
  handler: guarded(internal.setHighlightThreadMembership),
});
