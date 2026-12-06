/** Shape checks for imported JSON: every value is checked before it is used, and nothing is trusted by type. */

export function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function requiredString(value: unknown, label: string, limit: number): string {
  const parsed = optionalString(value, label, limit);
  if (!parsed?.trim()) throw new Error(`${label} is required`);
  return parsed;
}

export function optionalString(value: unknown, label: string, limit = Number.MAX_SAFE_INTEGER): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || value.length > limit) throw new Error(`${label} is invalid`);
  return value;
}

export function optionalNumber(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

export function stringArray(value: unknown, label: string, countLimit: number, textLimit: number): string[] {
  if (!Array.isArray(value) || value.length > countLimit) throw new Error(`${label} is invalid`);
  return value.map((item, index) => requiredString(item, `${label} item ${index + 1}`, textLimit));
}
