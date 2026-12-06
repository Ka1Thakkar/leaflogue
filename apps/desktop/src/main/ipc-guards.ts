import { isUuid } from "@leaflogue/contracts";

/** Shape checks shared by every IPC validator in main. */
export const plainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const uuid = (value: unknown): value is string => typeof value === "string" && isUuid(value);
