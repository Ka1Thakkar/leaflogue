import { fileURLToPath } from "node:url";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acceptAiConnectionTerms, loadAiRuntime, removeAiConnection, saveAiConnection, summarizeAiConfig, writeAiSettings, writeAssistantAccess } from "./ai-config";
import type { AiChoice } from "@leaflogue/contracts";

const GEMINI = {
  id: "gemini",
  provider: "gemini",
  label: "Google Gemini",
  models: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"],
  defaultModel: "gemini-2.5-flash",
  selectedModel: "gemini-2.5-flash",
  capabilities: ["chat", "structured-output"],
  credential: "missing",
  consented: false,
  removable: false,
} as const;

/** The reader's own Claude Code is always on offer on the desktop, after Gemini. */
const LOCAL_CLAUDE = {
  id: "claude-local",
  provider: "claude-local",
  label: "Claude subscription",
  models: ["default", "claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5-20251001", "opus", "sonnet", "fable", "haiku"],
  defaultModel: "default",
  selectedModel: "default",
  capabilities: ["chat"],
  credential: "local",
  consented: false,
  removable: false,
} as const;

const LOCAL_CODEX = { id: "codex-local", provider: "codex-local", label: "Codex subscription", models: ["default", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-astra", "gpt-6-luna"], defaultModel: "default", selectedModel: "default", capabilities: ["chat"], credential: "local", consented: false, removable: false } as const;

const OPTIONS = [
  { id: "gemini", models: GEMINI.models, defaultModel: GEMINI.defaultModel },
  { id: "claude-local", models: LOCAL_CLAUDE.models, defaultModel: "default" },
  { id: "codex-local", models: LOCAL_CODEX.models, defaultModel: "default" },
  ...["openai", "anthropic", "mistral", "xai", "deepseek", "openai-compatible"].map(id => ({ id, models: [], defaultModel: "" })),
  { id: "custom-agent", models: ["default"], defaultModel: "default" },
];

/** A protected config file holding `contents`, removed afterwards. */
function withConfig(contents: unknown, run: (path: string, directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-ai-"));
  const path = join(directory, "config.json");
  try {
    writeFileSync(path, typeof contents === "string" ? contents : JSON.stringify(contents), { mode: 0o600 });
    run(path, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
const summary = (path: string, environment: NodeJS.ProcessEnv = {}) => summarizeAiConfig({ defaultConfigPath: path, environment, platform: "linux" });
const runtime = (path: string, environment: NodeJS.ProcessEnv = {}, choice?: AiChoice) =>
  loadAiRuntime({ defaultConfigPath: path, environment, platform: "linux" }, choice);

describe("desktop AI connections", () => {
  it.each(["claude-local", "codex-local"])("expands home shortcuts for %s using the OS home, not preview HOME", provider => {
    withConfig({ version: 1 }, path => {
      const prefix = provider === "claude-local" ? "claude" : "codex";
      const saved = saveAiConnection(path, { provider, label: "Personal", model: "default", [prefix + "ConfigDirectory"]: `~/.${prefix}_personal`, [prefix + "Command"]: `~/.local/bin/${prefix}` }, { HOME: "/preview/not-the-user" });
      expect(saved.summary.connections.find(({ id }) => id === saved.connectionId)).toMatchObject({ [prefix + "ConfigDirectory"]: join(userInfo().homedir, `.${prefix}_personal`), [prefix + "Command"]: join(userInfo().homedir, ".local/bin", prefix) });
    });
  });

  it.each(["anthropic", "openai", "mistral", "openai-compatible"])("adds %s through settings without a preconfigured catalog", provider => {
    withConfig({ version: 1 }, path => {
      const saved = saveAiConnection(path, { provider, label: "Personal API", model: "small-v1", models: ["small-v1", "large-v1"], apiKey: "private-key", ...(provider === "openai-compatible" ? { endpoint: "http://localhost:1234/v1" } : {}) }, {});
      expect(JSON.stringify(saved.summary)).not.toContain("private-key");
      expect(saved.summary.connections.find(({ id }) => id === saved.connectionId)).toMatchObject({ models: ["small-v1", "large-v1"], credential: "saved" });
      writeAiSettings(path, { enabled: true, selectedConnection: saved.connectionId }, {});
      acceptAiConnectionTerms(path, saved.connectionId, {}, 1);
      expect(runtime(path)).toMatchObject({ id: provider, model: "small-v1", apiKey: "private-key" });
    });
  });

  it("stores a custom agent with explicit models and literal arguments, requiring consent", () => {
    withConfig({ version: 1 }, path => {
      const saved = saveAiConnection(path, { provider: "custom-agent", label: "My local model", model: "tiny", models: ["tiny", "large"], agentCommand: "~/.local/bin/wrapper", agentArgs: ["--mode", "$(do-not-execute)"] }, {});
      writeAiSettings(path, { enabled: true, selectedConnection: saved.connectionId }, {});
      expect(() => runtime(path)).toThrow(/not been accepted/);
      acceptAiConnectionTerms(path, saved.connectionId, {}, 1);
      expect(runtime(path)).toEqual({ id: "custom-agent", model: "tiny", command: join(userInfo().homedir, ".local/bin/wrapper"), args: ["--mode", "$(do-not-execute)"] });
      const before = readFileSync(path, "utf8");
      expect(() => saveAiConnection(path, { provider: "custom-agent", label: "Bad", model: "tiny", models: ["tiny"], agentCommand: "relative" }, {})).toThrow(/full path/);
      expect(() => saveAiConnection(path, { provider: "custom-agent", label: "Bad", model: "tiny", models: ["tiny"], agentCommand: "/bin/tool", apiKey: "secret" }, {})).toThrow(/does not use/);
      expect(readFileSync(path, "utf8")).toBe(before);
    });
  });

  it("keeps personal Codex authentication local and requires consent before using it", () => {
    withConfig({ version: 1 }, (path) => {
      const { connectionId } = saveAiConnection(path, { provider: "codex-local", label: "Personal", model: "default", codexCommand: "/usr/local/bin/codex", codexConfigDirectory: "/Users/reader/.codex_personal" }, {});
      writeAiSettings(path, { enabled: true, selectedConnection: connectionId }, {});
      expect(() => runtime(path)).toThrow(/has not been accepted yet/);
      acceptAiConnectionTerms(path, connectionId, {}, 1);
      expect(runtime(path, { OPENAI_API_KEY: "must-not-be-used" })).toEqual({ id: "codex-local", model: "default", command: "/usr/local/bin/codex", configDirectory: "/Users/reader/.codex_personal" });
      expect(summary(path).connections.find(({ id }) => id === connectionId)).toMatchObject({ credential: "local", codexConfigDirectory: "/Users/reader/.codex_personal" });
      expect(() => saveAiConnection(path, { provider: "codex-local", label: "Wrong", model: "default", apiKey: "no" }, {})).toThrow(/does not use an API key/);
      expect(() => saveAiConnection(path, { provider: "codex-local", label: "Wrong", model: "default", codexConfigDirectory: "relative" }, {})).toThrow(/full path/);
      saveAiConnection(path, { id: connectionId, provider: "codex-local", label: "Personal", model: "default", codexConfigDirectory: null }, {});
      expect(runtime(path)).not.toHaveProperty("configDirectory");
    });
  });

  it.each([
    ["claude-local", "claude-opus-5-5"], ["claude-local", "claude-haiku-4-5-20251001"], ["codex-local", "gpt-6-luna"],
  ])("sends explicit %s model %s unchanged", (provider, model) => {
    withConfig({ version: 1 }, path => {
      const { connectionId } = saveAiConnection(path, { provider, label: "Personal", model }, {});
      writeAiSettings(path, { enabled: true, selectedConnection: connectionId }, {});
      acceptAiConnectionTerms(path, connectionId, {}, 1);
      expect(runtime(path)).toEqual({ id: provider, model });
    });
  });

  it.each(["claude-local", "codex-local"])("keeps a %s model the built-in list does not have, saved, reopened and picked for one request", (provider) => {
    withConfig({ version: 1 }, path => {
      const { connectionId } = saveAiConnection(path, { provider, label: "Personal", model: "newer-model-9" }, {});
      writeAiSettings(path, { enabled: true, selectedConnection: connectionId }, {});
      acceptAiConnectionTerms(path, connectionId, {}, 1);
      expect(summary(path).connections.find(({ id }) => id === connectionId)).toMatchObject({ selectedModel: "newer-model-9" });
      expect(runtime(path)).toEqual({ id: provider, model: "newer-model-9" });
      expect(runtime(path, {}, { connectionId, model: "newer-model-10" })).toEqual({ id: provider, model: "newer-model-10" });
      // Passed to the CLI as an argument, so it may never look like an option.
      expect(() => saveAiConnection(path, { provider, label: "Personal", model: "--dangerous" }, {})).toThrow(/model is unavailable/);
      expect(() => runtime(path, {}, { connectionId, model: "--dangerous" })).toThrow(/model is unavailable/);
    });
  });

  it("lets the reader decide what the Assistant may do, every switch on until they change it", () => {
    withConfig({ version: 1 }, (path) => {
      expect(summary(path, {}).assistant).toEqual({ library: true, appState: true, suggestions: true });
      expect(writeAssistantAccess(path, { library: true, appState: false, suggestions: false }).assistant).toEqual({ library: true, appState: false, suggestions: false });
      expect(summary(path, {}).assistant).toEqual({ library: true, appState: false, suggestions: false });
      // Kept in the readable config file, beside the reader's connections.
      expect((JSON.parse(readFileSync(path, "utf8")) as { ai: { assistant: unknown } }).ai.assistant).toEqual({ library: true, appState: false, suggestions: false });
      expect(() => writeAssistantAccess(path, { library: "yes" } as never)).toThrow("Assistant access is invalid");
    });
  });

  it("keeps the Assistant's new access off for a reader who accepted terms before it existed, until they choose", () => {
    withConfig({ version: 1, ai: { enabled: true, providers: { anthropic: { apiKey: "secret", defaultModel: "claude-opus-5-5", models: ["claude-opus-5-5"], consentAcceptedAt: 1 } } } }, (path) => {
      expect(summary(path)).toMatchObject({ assistant: { library: false, appState: false, suggestions: false }, assistantUnasked: true });
      // Other changes leave the question open rather than answering it for them.
      writeAiSettings(path, { enabled: true, selectedConnection: "anthropic" });
      expect(summary(path).assistantUnasked).toBe(true);
      expect(writeAssistantAccess(path, { library: true, appState: true, suggestions: false })).not.toHaveProperty("assistantUnasked");
      expect(summary(path).assistant).toEqual({ library: true, appState: true, suggestions: false });
    });
  });

  it("stores the defaults when a reader first accepts terms, so later answers keep them", () => {
    withConfig({ version: 1 }, (path) => {
      const saved = saveAiConnection(path, { provider: "anthropic", label: "Mine", model: "claude-opus-5-5", models: ["claude-opus-5-5"], apiKey: "secret" }, {});
      acceptAiConnectionTerms(path, saved.connectionId, {}, 1);
      expect((JSON.parse(readFileSync(path, "utf8")) as { ai: { assistant: unknown } }).ai.assistant).toEqual({ library: true, appState: true, suggestions: true });
      expect(summary(path)).not.toHaveProperty("assistantUnasked");
    });
  });

  it("remembers a connection's effort, sends it only to models that take one, and forgets it on null", () => {
    withConfig({ version: 1 }, (path) => {
      const saved = saveAiConnection(path, { provider: "anthropic", label: "Mine", model: "claude-opus-5-5", models: ["claude-opus-5-5", "claude-haiku-4-5"], apiKey: "secret", effort: "high" }, {});
      acceptAiConnectionTerms(path, saved.connectionId, {}, 1);
      writeAiSettings(path, { enabled: true, selectedConnection: saved.connectionId });
      expect(summary(path).connections.find(({ id }) => id === saved.connectionId)?.selectedEffort).toBe("high");
      expect(runtime(path)).toMatchObject({ id: "anthropic", effort: "high" });
      expect(runtime(path, {}, { connectionId: saved.connectionId, model: "claude-opus-5-5", effort: "low" })).toMatchObject({ effort: "low" });
      expect(runtime(path, {}, { connectionId: saved.connectionId, model: "claude-haiku-4-5" })).not.toHaveProperty("effort");
      saveAiConnection(path, { id: saved.connectionId, provider: "anthropic", label: "Mine", model: "claude-opus-5-5", models: ["claude-opus-5-5"], effort: null }, {});
      expect(summary(path).connections.find(({ id }) => id === saved.connectionId)).not.toHaveProperty("selectedEffort");
      expect(runtime(path)).not.toHaveProperty("effort");
    });
  });

  it("is off by default, offering Gemini and the reader's own Claude Code", () => {
    expect(summarizeAiConfig({ defaultConfigPath: "/does/not/exist", environment: {}, platform: "linux" }))
      .toEqual({ enabled: false, connections: [GEMINI, LOCAL_CLAUDE, LOCAL_CODEX], providers: OPTIONS, assistant: { library: true, appState: true, suggestions: true } });
    withConfig({ version: 1 }, (path) => {
      expect(summary(path, { GEMINI_API_KEY: "free-tier-key" }).connections).toEqual([{ ...GEMINI, credential: "environment" }, LOCAL_CLAUDE, LOCAL_CODEX]);
    });
  });

  it("reads a file from before connections as one connection per provider, never returning keys", () => {
    withConfig({ version: 1, ai: {
      enabled: false,
      selectedProvider: "anthropic",
      selectedModels: { anthropic: "model-b" },
      providers: {
        anthropic: { apiKey: "stored-secret", defaultModel: "model-a", models: ["model-a", "model-b"], consentAcceptedAt: 1 },
        openai: { apiKeyEnv: "MY_OPENAI_KEY", defaultModel: "model-c", models: ["model-c"] },
      },
    } }, (path) => {
      const result = summary(path, { MY_OPENAI_KEY: "environment-secret" });
      expect(result).toMatchObject({ enabled: false, selectedConnection: "anthropic" });
      expect(result.connections).toEqual([
        { id: "anthropic", provider: "anthropic", label: "Anthropic", models: ["model-a", "model-b"], defaultModel: "model-a", selectedModel: "model-b", capabilities: [], credential: "saved", consented: true, removable: true },
        { id: "openai", provider: "openai", label: "OpenAI", models: ["model-c"], defaultModel: "model-c", selectedModel: "model-c", capabilities: [], credential: "environment", consented: false, removable: true },
        GEMINI,
        LOCAL_CLAUDE,
        LOCAL_CODEX,
      ]);
      expect(JSON.stringify(result)).not.toContain("secret");
    });
  });

  it("still loads a saved model ID the stricter save rule would refuse, and refuses it in new saves", () => {
    withConfig({ version: 1, ai: { enabled: false, providers: { "openai-compatible": { apiKey: "k", endpoint: "https://llm.example/v1", defaultModel: "@cf/meta/llama-3-8b-instruct", models: ["@cf/meta/llama-3-8b-instruct"] } } } }, (path) => {
      expect(summary(path).connections.find(({ provider }) => provider === "openai-compatible")?.models).toEqual(["@cf/meta/llama-3-8b-instruct"]);
      expect(() => saveAiConnection(path, { provider: "openai", label: "New", model: "@bad", models: ["@bad"], apiKey: "k" }, {})).toThrow("AI provider models are invalid");
    });
  });

  it("reads the settings again when the file changes outside Leaflogue, and refuses it once loosened", () => {
    withConfig({ version: 1, ai: { enabled: true } }, (path) => {
      expect(summary(path).enabled).toBe(true);
      writeFileSync(path, JSON.stringify({ version: 1, ai: { enabled: false } }), { mode: 0o600 });
      utimesSync(path, new Date(), new Date(Date.now() + 5_000));
      expect(summary(path).enabled).toBe(false);
      chmodSync(path, 0o644);
      expect(() => summary(path)).toThrow("permissions");
    });
  });

  it("keeps the documented example valid", () => {
    withConfig(readFileSync(fileURLToPath(new URL("../../../config.ai.example.json", import.meta.url)), "utf8"), (path) => {
      const result = summary(path);
      expect(result.connections.find(({ id }) => id === "gemini")).toEqual(GEMINI);
      expect(result.connections.map(({ id }) => id)).toEqual(["openai", "anthropic", "gemini", "mistral", "xai", "deepseek", "openai-compatible", "claude-personal", "claude-local", "codex-local"]);
      expect(result.connections.find(({ id }) => id === "claude-personal")).toMatchObject({ provider: "claude-local", label: "Personal", selectedModel: "sonnet" });
    });
  });

  it("saves a key on the built-in Gemini without copying its catalog, and sends nothing before the terms are accepted", () => {
    const sync = { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" };
    withConfig({ version: 1, sync }, (path) => {
      const saved = saveAiConnection(path, { id: "gemini", provider: "gemini", label: "Google Gemini", model: "gemini-3.5-flash-lite", apiKey: " studio-key " }, {});
      expect(saved.connectionId).toBe("gemini");
      writeAiSettings(path, { enabled: true, selectedConnection: "gemini" }, {});
      expect(read(path)).toEqual({
        version: 1,
        sync,
        ai: { enabled: true, selectedConnection: "gemini", connections: { gemini: { provider: "gemini", label: "Google Gemini", model: "gemini-3.5-flash-lite", apiKey: "studio-key" } } },
      });
      expect(statMode(path)).toBe(0o600);

      expect(() => runtime(path)).toThrow(/has not been accepted yet/);
      expect(acceptAiConnectionTerms(path, "gemini", {}, 1_700_000_000_000).connections[0]).toMatchObject({ id: "gemini", consented: true, credential: "saved" });
      expect(() => acceptAiConnectionTerms(path, "mistral", {})).toThrow(/unavailable/);
      expect(runtime(path)).toEqual({ id: "gemini", model: "gemini-3.5-flash-lite", apiKey: "studio-key" });
    });
  });

  it("holds several Claude Code sign-ins, each with its own folder, model and accepted terms", () => {
    withConfig({ version: 1 }, (path) => {
      const personal = saveAiConnection(path, {
        provider: "claude-local", label: "Personal", model: "sonnet",
        claudeCommand: "/Users/reader/.local/bin/claude", claudeConfigDirectory: "/Users/reader/.claude_personal",
      }, {});
      expect(personal.connectionId).toMatch(/^claude-local-[0-9a-f]{8}$/u);
      expect(personal.summary.connections.find(({ id }) => id === personal.connectionId)).toEqual({
        ...LOCAL_CLAUDE, id: personal.connectionId, label: "Personal", selectedModel: "sonnet", removable: true,
        claudeCommand: "/Users/reader/.local/bin/claude", claudeConfigDirectory: "/Users/reader/.claude_personal",
      });
      writeAiSettings(path, { enabled: true, selectedConnection: personal.connectionId }, {});
      acceptAiConnectionTerms(path, personal.connectionId, {}, 1);

      expect(runtime(path)).toEqual({ id: "claude-local", model: "sonnet", command: "/Users/reader/.local/bin/claude", configDirectory: "/Users/reader/.claude_personal" });
      // One request may pick another model, or another connection, without changing the default.
      expect(runtime(path, {}, { connectionId: personal.connectionId, model: "opus" })).toMatchObject({ model: "opus" });
      expect(() => runtime(path, {}, { connectionId: "claude-local", model: "default" })).toThrow(/has not been accepted yet/);
      acceptAiConnectionTerms(path, "claude-local", {}, 2);
      expect(runtime(path, {}, { connectionId: "claude-local", model: "haiku" })).toEqual({ id: "claude-local", model: "haiku" });
      expect(() => runtime(path, {}, { connectionId: personal.connectionId, model: "not a model" })).toThrow(/model is unavailable/);
      expect(summary(path).selectedConnection).toBe(personal.connectionId);
    });
  });

  it("refuses keys for Claude Code, locations for API providers, and relative paths", () => {
    withConfig({ version: 1 }, (path) => {
      expect(() => saveAiConnection(path, { provider: "claude-local", label: "Work", model: "default", apiKey: "sk" }, {})).toThrow(/does not use an API key/);
      expect(() => saveAiConnection(path, { id: "gemini", provider: "gemini", label: "Gemini", model: "gemini-2.5-flash", claudeCommand: "/bin/claude" }, {})).toThrow(/Google Gemini does not use a Claude Code location/);
      expect(() => saveAiConnection(path, { provider: "claude-local", label: "Work", model: "default", claudeCommand: "claude" }, {})).toThrow(/must be a full path/);
      expect(() => saveAiConnection(path, { provider: "claude-local", label: " ", model: "default" }, {})).toThrow(/name is invalid/);
      expect(read(path)).toEqual({ version: 1 });
    });
  });

  it("removes a connection the reader added, never a built-in, and clears it as the default", () => {
    withConfig({ version: 1 }, (path) => {
      const work = saveAiConnection(path, { provider: "claude-local", label: "Work", model: "default" }, {}).connectionId;
      writeAiSettings(path, { enabled: true, selectedConnection: work }, {});
      expect(() => removeAiConnection(path, "claude-local", {})).toThrow(/cannot be removed|not removed/);
      const after = removeAiConnection(path, work, {});
      expect(after.selectedConnection).toBeUndefined();
      expect(after.connections.map(({ id }) => id)).toEqual(["gemini", "claude-local", "codex-local"]);
      expect(() => removeAiConnection(path, work, {})).toThrow(/unavailable/);
    });
  });

  it("rewrites the older shape as connections, keeping sync settings, secrets and unknown AI settings", () => {
    const sync = { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" };
    withConfig({ version: 1, sync, ai: {
      enabled: false,
      futureSetting: { kept: true },
      selectedProvider: "openai",
      selectedModels: { openai: "model-a" },
      providers: { openai: { defaultModel: "model-a", models: ["model-a", "model-b"], apiKey: "kept-secret" } },
    } }, (path, directory) => {
      writeAiSettings(path, { enabled: true, selectedConnection: "openai" }, {});
      const stored = read(path);
      expect(stored.sync).toEqual(sync);
      expect(stored.ai).toEqual({
        enabled: true,
        futureSetting: { kept: true },
        selectedConnection: "openai",
        connections: { openai: { provider: "openai", defaultModel: "model-a", models: ["model-a", "model-b"], apiKey: "kept-secret", model: "model-a" } },
      });
      expect(readdirSync(directory)).toEqual(["config.json"]);
    });
  });

  it("adds a second connection to a provider by copying its catalog", () => {
    withConfig({ version: 1, ai: { connections: { openai: { provider: "openai", defaultModel: "model-a", models: ["model-a", "model-b"], capabilities: ["chat"] } } } }, (path) => {
      const work = saveAiConnection(path, { provider: "openai", label: "Work", model: "model-b", apiKey: "work-key" }, {});
      expect(work.summary.connections.find(({ id }) => id === work.connectionId)).toMatchObject({
        provider: "openai", label: "Work", models: ["model-a", "model-b"], selectedModel: "model-b", credential: "saved", capabilities: ["chat"],
      });
      expect(() => saveAiConnection(path, { provider: "mistral", label: "M", model: "x" }, {})).toThrow(/model is unavailable/);
    });
  });

  it("rejects unknown models and malformed catalogs without changing the file", () => {
    const original = JSON.stringify({ version: 1, ai: { enabled: false, providers: { openai: { defaultModel: "model-a", models: ["model-a"] } } } });
    withConfig(original, (path) => {
      expect(() => saveAiConnection(path, { id: "openai", provider: "openai", label: "OpenAI", model: "invented" }, {})).toThrow(/model is unavailable/);
      expect(() => writeAiSettings(path, { enabled: true, selectedConnection: "nowhere" }, {})).toThrow(/unavailable/);
      expect(readFileSync(path, "utf8")).toBe(original);
    });
    withConfig({ version: 1, ai: { providers: { openai: { defaultModel: "missing", models: ["model-a"] } } } }, (path) => {
      expect(() => summary(path)).toThrow(/default model is invalid/);
    });
    withConfig({ version: 1, ai: { connections: {}, providers: {} } }, (path) => {
      expect(() => summary(path)).toThrow(/mixes connections/);
    });
  });

  it("validates endpoints and capabilities before a key can use them, and shows them without the key", () => {
    withConfig({ version: 1, ai: { providers: { "openai-compatible": { endpoint: "http://remote.example.test/v1?send=secret", defaultModel: "m", models: ["m"], capabilities: ["chat"] } } } }, (path) => {
      expect(() => summary(path)).toThrow(/credential-free HTTPS/);
    });
    withConfig({ version: 1, ai: { providers: { openai: { endpoint: "https://proxy.example.test/v1", defaultModel: "m", models: ["m"], capabilities: ["telepathy"] } } } }, (path) => {
      expect(() => summary(path)).toThrow(/capabilities are invalid|cannot override/);
    });
    withConfig({ version: 1, ai: { enabled: true, connections: { local: {
      provider: "openai-compatible", endpoint: "https://models.example.test/v1/", apiKeyEnv: "LOCAL_AI_KEY",
      defaultModel: "local-small", models: ["local-small", "local-large"], capabilities: ["chat", "structured-output"], model: "local-large",
    } } } }, (path) => {
      const result = summary(path, { LOCAL_AI_KEY: "private-key" });
      expect(result.connections[0]).toEqual({
        id: "local", provider: "openai-compatible", label: "OpenAI-compatible", models: ["local-small", "local-large"], defaultModel: "local-small",
        selectedModel: "local-large", endpoint: "https://models.example.test/v1", capabilities: ["chat", "structured-output"], credential: "environment", consented: false, removable: true,
      });
      expect(JSON.stringify(result)).not.toContain("LOCAL_AI_KEY");
      expect(JSON.stringify(result)).not.toContain("private-key");
    });
  });

  it("resolves a key from the environment only inside the trusted runtime boundary", () => {
    withConfig({ version: 1, ai: { enabled: true, selectedConnection: "openai", connections: {
      openai: { provider: "openai", apiKeyEnv: "TEST_AI_KEY", defaultModel: "model-a", models: ["model-a", "model-b"], capabilities: ["chat"], model: "model-b", consentAcceptedAt: 1 },
    } } }, (path) => {
      expect(runtime(path, { TEST_AI_KEY: "environment-secret" })).toEqual({ id: "openai", model: "model-b", apiKey: "environment-secret" });
      expect(() => runtime(path)).toThrow(/has no key yet/);
    });
  });

  it("refuses a write that would make the shared config unreadable", () => {
    const original = JSON.stringify({ version: 1, padding: "x".repeat(60 * 1024), ai: { providers: { openai: { defaultModel: "model", models: ["model"] } } } });
    withConfig(original, (path, directory) => {
      expect(() => saveAiConnection(path, { id: "openai", provider: "openai", label: "OpenAI", model: "model", apiKey: "k".repeat(8_000) }, {})).toThrow(/smaller than 64 KiB/);
      expect(readFileSync(path, "utf8")).toBe(original);
      expect(readdirSync(directory)).toEqual(["config.json"]);
    });
  });
});

function statMode(path: string): number {
  return statSync(path).mode & 0o777;
}
