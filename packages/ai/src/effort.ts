/** How hard a reasoning model thinks before it answers. Unset leaves the model's own default. */
export type AiEffort = "low" | "medium" | "high";

export const AI_EFFORTS: readonly AiEffort[] = Object.freeze(["low", "medium", "high"]);

export function isAiEffort(value: unknown): value is AiEffort {
  return value === "low" || value === "medium" || value === "high";
}

const NONE: readonly AiEffort[] = Object.freeze([]);

// Claude models that take `output_config.effort`: Opus 4.5 and later, Sonnet 4.6 and later, Haiku 5 and later, Fable and Mythos.
const CLAUDE_EFFORT = /^claude-(?:fable|mythos|opus-(?:4-[5-9]|[5-9])|sonnet-(?:4-[6-9]|[5-9])|haiku-[5-9])/u;
// OpenAI reasoning models: the o-series and GPT-5 onwards.
const OPENAI_EFFORT = /^(?:o\d|gpt-(?:[5-9]|\d{2}))/u;

/**
 * The efforts a provider's model accepts, or none when it has no such
 * setting. A connection's effort is sent only where this lists it, so a
 * stored effort never breaks a model that does not reason.
 */
export function aiEffortLevels(provider: string, model: string): readonly AiEffort[] {
  switch (provider) {
    case "openai": return OPENAI_EFFORT.test(model) ? AI_EFFORTS : NONE;
    case "anthropic": return CLAUDE_EFFORT.test(model) ? AI_EFFORTS : NONE;
    // Codex runs every model with a reasoning effort.
    case "codex-local": return AI_EFFORTS;
    // Claude Code takes --effort for every model but Haiku 4.5; "default" and the aliases follow the account's model.
    case "claude-local": return model.startsWith("claude-haiku-4") ? NONE : AI_EFFORTS;
    default: return NONE;
  }
}

/** The effort to send: the request's own, else the connection's, and only when the model takes one. */
export function effectiveAiEffort(provider: string, model: string, ...preferences: readonly (AiEffort | undefined)[]): AiEffort | undefined {
  const wanted = preferences.find((effort) => effort !== undefined);
  return wanted && aiEffortLevels(provider, model).includes(wanted) ? wanted : undefined;
}
