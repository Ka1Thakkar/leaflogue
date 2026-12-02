import { expect, it } from "vitest";
import { aiModelName, LOCAL_CLAUDE_MODELS, LOCAL_CODEX_MODELS } from "./catalog";

it("distinguishes pinned versions from CLI aliases and leaves custom IDs intact", () => {
  expect(aiModelName("claude-opus-5-5")).toBe("Opus 5.5");
  expect(aiModelName("opus")).toBe("Opus (CLI alias)");
  expect(aiModelName("default")).toBe("Account default");
  expect(aiModelName("private-custom-model")).toBe("private-custom-model");
  expect(LOCAL_CLAUDE_MODELS).toContain("claude-haiku-4-5-20251001");
  expect(LOCAL_CODEX_MODELS).toContain("gpt-6-luna");
  expect(LOCAL_CODEX_MODELS).not.toContain("gpt-5.5");
});
