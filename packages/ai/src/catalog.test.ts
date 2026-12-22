import { describe, expect, it } from "vitest";
import { AI_PROVIDER_IDS, AI_PROVIDER_KEY_VARIABLES, aiModelName, aiProvider, aiProviderName, aiTrainsOnFreeTier, CUSTOM_AGENT_PROVIDER_ID, DEFAULT_AI_PROVIDERS, isLocalAiProvider, LOCAL_CLAUDE_MODELS, LOCAL_CLAUDE_PROVIDER_ID, LOCAL_CODEX_MODELS, LOCAL_CODEX_PROVIDER_ID } from "./catalog";

it("distinguishes pinned versions from CLI aliases and leaves custom IDs intact", () => {
  expect(aiModelName("claude-opus-5-5")).toBe("Opus 5.5");
  expect(aiModelName("opus")).toBe("Opus");
  expect(aiModelName("default")).toBe("Account default");
  expect(aiModelName("private-custom-model")).toBe("private-custom-model");
  // A model newer than this release is named from its ID; an unfamiliar pattern is left alone.
  expect(["claude-opus-7", "claude-fable-6-1", "claude-opus-4-1-20250805", "claude-haiku-4-5", "gpt-7.1-sol", "gpt-5-mini", "claude-sonnet-latest", "gpt-4o"].map(aiModelName))
    .toEqual(["Opus 7", "Fable 6.1", "Opus 4.1", "Haiku 4.5", "GPT-7.1 Sol", "GPT-5 Mini", "claude-sonnet-latest", "gpt-4o"]);
  expect(LOCAL_CLAUDE_MODELS).toContain("claude-haiku-4-5-20251001");
  expect(LOCAL_CODEX_MODELS).toContain("gpt-6-luna");
  expect(LOCAL_CODEX_MODELS).not.toContain("gpt-5.5");
});

describe("one table for every provider", () => {
  it("derives the older views from it, unchanged", () => {
    expect(AI_PROVIDER_IDS).toEqual(["gemini", "openai", "anthropic", "mistral", "xai", "deepseek", "openai-compatible"]);
    expect(AI_PROVIDER_KEY_VARIABLES.gemini).toBe("GEMINI_API_KEY");
    expect(DEFAULT_AI_PROVIDERS.gemini?.defaultModel).toBe("gemini-2.5-flash");
    expect(LOCAL_CLAUDE_MODELS[0]).toBe("default");
    expect(aiProviderName(LOCAL_CODEX_PROVIDER_ID)).toBe("Codex subscription");
    expect(aiModelName("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  });

  it("answers kind, free tier, brand and fields from the provider's own entry", () => {
    expect(isLocalAiProvider(LOCAL_CLAUDE_PROVIDER_ID)).toBe(true);
    expect(isLocalAiProvider(CUSTOM_AGENT_PROVIDER_ID)).toBe(true);
    expect(isLocalAiProvider("openai")).toBe(false);
    expect(aiTrainsOnFreeTier("gemini")).toBe(true);
    expect(aiTrainsOnFreeTier("openai")).toBe(false);
    expect(aiProvider(LOCAL_CODEX_PROVIDER_ID)?.brand).toBe("openai");
    expect(aiProvider("openai-compatible")?.fields).toContain("endpoint");
    expect(aiProvider("nobody")).toBeUndefined();
  });
});
