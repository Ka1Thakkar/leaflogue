import { describe, expect, it } from "vitest";
import { effortFields } from "./ai";
import { AI_EFFORTS, aiEffortLevels, effectiveAiEffort, isAiEffort } from "./effort";

describe("reasoning effort", () => {
  it.each([
    ["openai", "gpt-5.2", true], ["openai", "o3", true], ["openai", "gpt-4o", false],
    ["anthropic", "claude-opus-5-5", true], ["anthropic", "claude-opus-4-5", true], ["anthropic", "claude-sonnet-4-6", true],
    ["anthropic", "claude-haiku-5-5", true], ["anthropic", "claude-fable-5-2", true],
    ["anthropic", "claude-sonnet-4-5", false], ["anthropic", "claude-haiku-4-5", false],
    ["codex-local", "anything", true], ["claude-local", "claude-opus-5-5", true], ["claude-local", "default", true],
    ["claude-local", "claude-haiku-4-5", false], ["gemini", "gemini-3-pro", false],
  ] as const)("%s %s takes an effort: %s", (provider, model, takes) => {
    expect(aiEffortLevels(provider, model)).toEqual(takes ? AI_EFFORTS : []);
  });

  it("prefers the request's effort, falls back to the connection's, and drops it where the model has none", () => {
    expect(effectiveAiEffort("anthropic", "claude-opus-5-5", "high", "low")).toBe("high");
    expect(effectiveAiEffort("anthropic", "claude-opus-5-5", undefined, "medium")).toBe("medium");
    expect(effectiveAiEffort("anthropic", "claude-haiku-4-5", "high")).toBeUndefined();
    expect(effectiveAiEffort("openai", "gpt-5.2")).toBeUndefined();
    expect(isAiEffort("max")).toBe(false);
    expect(isAiEffort("medium")).toBe(true);
  });

  it("writes the effort the way each API expects it", () => {
    expect(effortFields({ id: "openai", model: "gpt-5.2", apiKey: "k", effort: "medium" })).toEqual({ reasoning: { effort: "medium" } });
    expect(effortFields({ id: "anthropic", model: "claude-opus-5-5", apiKey: "k" }, "low")).toEqual({ output_config: { effort: "low" } });
    expect(effortFields({ id: "anthropic", model: "claude-haiku-4-5", apiKey: "k", effort: "high" })).toEqual({});
    expect(effortFields({ id: "gemini", model: "gemini-3-pro", apiKey: "k", effort: "high" })).toEqual({});
  });
});
