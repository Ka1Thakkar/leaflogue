import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CURRENT_SETUP_VERSION, loadRemoteConfig, setupCompletedVersion, summarizeRemoteConfig, writeRemoteConfig, writeSetupCompletion, loadUpdatePreferences, writeUpdatePreferences, loadSubtitleRuntime, loadSubtitleSettings, writeSubtitleSettings } from "./config";
import { summarizeAiConfig } from "./ai-config";

describe("OpenSubtitles settings", () => {
  it("keeps the reader's key write-only beside other settings, prefers it to the environment, and removes it on request", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-subtitles-"));
    const path = join(directory, "config.json");
    const options = { defaultConfigPath: path, platform: "linux" as const };
    try {
      writeUpdatePreferences(path, { automaticCheck: true }, "linux");
      expect(loadSubtitleSettings({ ...options, environment: {} })).toEqual({ key: "missing", language: "en" });
      expect(() => loadSubtitleRuntime({ ...options, environment: {} })).toThrow("Add your OpenSubtitles API key");
      expect(loadSubtitleRuntime({ ...options, environment: { OPENSUBTITLES_API_KEY: "from-env" } })).toEqual({ apiKey: "from-env", language: "en" });
      expect(writeSubtitleSettings(path, { apiKey: " saved-key ", language: "fr" }, {}, "linux")).toEqual({ key: "saved", language: "fr" });
      expect(JSON.stringify(loadSubtitleSettings({ ...options, environment: {} }))).not.toContain("saved-key");
      expect(loadSubtitleRuntime({ ...options, environment: { OPENSUBTITLES_API_KEY: "from-env" } })).toEqual({ apiKey: "saved-key", language: "fr" });
      // Leaving the key out keeps it; other settings survive.
      writeSubtitleSettings(path, { language: "de" }, {}, "linux");
      expect(loadSubtitleRuntime({ ...options, environment: {} })).toEqual({ apiKey: "saved-key", language: "de" });
      expect(loadUpdatePreferences({ ...options, environment: {} })).toEqual({ automaticCheck: true });
      expect(writeSubtitleSettings(path, { clearApiKey: true, language: "de" }, {}, "linux")).toEqual({ key: "missing", language: "de" });
      expect(() => writeSubtitleSettings(path, { language: "english" }, {}, "linux")).toThrow("two-letter");
      expect(() => writeSubtitleSettings(path, { apiKey: "has space", language: "en" }, {}, "linux")).toThrow("invalid");
      expect(statMode(path)).toBe(0o600);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("desktop remote configuration", () => {
  it("saves a Convex sync key write-only, keeps it only for the same deployment, and prefers the environment", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-convex-sync-key-"));
    const path = join(directory, "config.json");
    const key = "a".repeat(44);
    try {
      expect(() => writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud", syncKey: "short" }))
        .toThrow("32 to 512 printable characters");
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud", syncKey: key });
      const loaded = loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" });
      expect(loaded).toEqual({ provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud", source: "config", syncKey: key });
      const summary = summarizeRemoteConfig(loaded);
      expect(summary.syncKeySaved).toBe(true);
      expect(JSON.stringify(summary)).not.toContain(key);
      expect(statMode(path)).toBe(0o600);

      // Re-saving the same deployment keeps the key; naming another deployment
      // must not hand it the key.
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud/" });
      expect(loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" })).toMatchObject({ syncKey: key });
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://other-owl-456.convex.cloud" });
      const moved = loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" });
      expect(moved).toMatchObject({ deploymentUrl: "https://other-owl-456.convex.cloud" });
      expect(moved).not.toHaveProperty("syncKey");
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://other-owl-456.convex.cloud", syncKey: key });
      const fromEnvironment = "b".repeat(44);
      expect(loadRemoteConfig({ defaultConfigPath: path, environment: { LEAFLOGUE_CONVEX_SYNC_KEY: fromEnvironment }, platform: "linux" }))
        .toMatchObject({ syncKey: fromEnvironment });
      writeRemoteConfig(path, { provider: "postgres", databaseUrl: "postgresql://reader@db.example.test/leaflogue?sslmode=require" });
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" });
      expect(summarizeRemoteConfig(loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" })).syncKeySaved).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("persists setup completion without replacing existing protected settings", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-setup-config-"));
    const path = join(directory, "config.json");
    try {
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" });
      expect(setupCompletedVersion({ defaultConfigPath: path, environment: {}, platform: "linux" })).toBeUndefined();
      writeSetupCompletion(path, CURRENT_SETUP_VERSION, "linux");
      expect(setupCompletedVersion({ defaultConfigPath: path, environment: {}, platform: "linux" })).toBe(CURRENT_SETUP_VERSION);
      expect(loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" }))
        .toMatchObject({ provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" });
      expect(statMode(path)).toBe(0o600);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("refuses PostgreSQL URLs that would quietly connect without verified TLS", () => {
    const write = (databaseUrl: string) => () => writeRemoteConfig("/does/not/matter.json", { provider: "postgres", databaseUrl });
    expect(write("postgresql://reader:secret@db.example.test/library?SSLMODE=require")).toThrow(/lower case/);
    expect(write("postgresql://reader:secret@db.example.test/library?SslMode=require")).toThrow(/lower case/);
    expect(write("postgresql://reader:secret@db.example.test/library?sslmode=require&uselibpqcompat=true")).toThrow(/weaken TLS/);
    expect(write("postgresql://reader:secret@db.example.test/library?sslmode=require&sslkey=/home/reader/.ssh/id_ed25519")).toThrow(/client certificates/);
  });

  it("keeps automatic update checks off until turned on, without touching other settings", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-update-config-"));
    const path = join(directory, "config.json");
    try {
      expect(loadUpdatePreferences({ defaultConfigPath: path, environment: {}, platform: "linux" })).toEqual({ automaticCheck: false });
      writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" });
      expect(writeUpdatePreferences(path, { automaticCheck: true }, "linux")).toEqual({ automaticCheck: true });
      expect(loadUpdatePreferences({ defaultConfigPath: path, environment: {}, platform: "linux" })).toEqual({ automaticCheck: true });
      expect(loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" })).toMatchObject({ provider: "convex" });
      expect(statMode(path)).toBe(0o600);
      expect(() => writeUpdatePreferences(path, { automaticCheck: "yes" } as never, "linux")).toThrow(/invalid/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("saves the update channel beside the automatic check, each kept when the other changes", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-update-config-"));
    const path = join(directory, "config.json");
    const load = () => loadUpdatePreferences({ defaultConfigPath: path, environment: {}, platform: "linux" });
    try {
      writeUpdatePreferences(path, { automaticCheck: true }, "linux");
      expect(writeUpdatePreferences(path, { channel: "beta" }, "linux")).toEqual({ automaticCheck: true, channel: "beta" });
      writeUpdatePreferences(path, { automaticCheck: false }, "linux");
      expect(load()).toEqual({ automaticCheck: false, channel: "beta" });
      expect(() => writeUpdatePreferences(path, { channel: "nightly" } as never, "linux")).toThrow(/invalid/);
      // A hand-edited channel the app doesn't know is ignored rather than trusted.
      writeFileSync(path, JSON.stringify({ version: 1, updates: { automaticCheck: true, channel: "nightly" } }), { mode: 0o600 });
      expect(load()).toEqual({ automaticCheck: true });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("loads a PostgreSQL URL from the environment and only exposes a redacted summary", () => {
    const config = loadRemoteConfig({
      defaultConfigPath: "/does/not/exist",
      environment: { LEAFLOGUE_DATABASE_URL: "postgresql://reader:secret@db.example.test:5432/my%20library?sslmode=require" },
      platform: "linux",
    });
    expect(config?.provider).toBe("postgres");
    if (!config || config.provider !== "postgres") throw new Error("PostgreSQL config missing");
    expect(config.connectionString).toContain("secret");
    const summary = summarizeRemoteConfig(config);
    expect(summary).toEqual({
      configured: true,
      provider: "postgres",
      source: "environment",
      host: "db.example.test",
      database: "my library",
      transport: "tls",
    });
    expect(JSON.stringify(summary)).not.toContain("reader");
    expect(JSON.stringify(summary)).not.toContain("secret");
  });

  it("resolves an environment variable named by a protected config file", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-remote-config-"));
    const path = join(directory, "config.json");
    try {
      writeFileSync(path, JSON.stringify({ sync: { provider: "postgres", databaseUrlEnv: "MY_DATABASE_URL" } }), { mode: 0o600 });
      const config = loadRemoteConfig({
        defaultConfigPath: path,
        environment: { MY_DATABASE_URL: "postgres://leaflogue:pw@localhost/leaflogue" },
        platform: "linux",
      });
      expect(config).toMatchObject({ provider: "postgres", source: "environment" });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects a config file readable by other users", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-remote-config-"));
    const path = join(directory, "config.json");
    try {
      writeFileSync(path, JSON.stringify({ sync: { provider: "postgres", databaseUrl: "postgres://localhost/leaflogue" } }));
      chmodSync(path, 0o644);
      expect(() => loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" }))
        .toThrow(/permissions must be 0600/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("treats a missing default config as local-only mode", () => {
    expect(loadRemoteConfig({ defaultConfigPath: "/does/not/exist", environment: {}, platform: "linux" }))
      .toBeUndefined();
    expect(summarizeRemoteConfig(undefined)).toEqual({ configured: false });
  });

  it("writes an atomic protected PostgreSQL config that can be loaded again", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-remote-write-"));
    const path = join(directory, "config.json");
    try {
      writeRemoteConfig(path, { provider: "postgres", databaseUrl: "postgres://leaflogue:secret@db.test/library?sslmode=require" });
      expect(statMode(path)).toBe(0o600);
      expect(loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" }))
        .toMatchObject({ provider: "postgres", source: "config" });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("stores and redacts a Convex deployment configuration", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-convex-config-"));
    const path = join(directory, "config.json");
    try {
      const config = writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" });
      expect(summarizeRemoteConfig(config)).toEqual({
        configured: true,
        provider: "convex",
        source: "config",
        host: "quiet-otter-123.convex.cloud",
        deployment: "quiet-otter-123",
        transport: "tls",
        syncKeySaved: false,
      });
      expect(loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" }))
        .toEqual(config);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("accepts only a credential-free Convex deployment origin", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-convex-origin-"));
    const path = join(directory, "config.json");
    try {
      for (const deploymentUrl of [
        "https://user:secret@example.convex.cloud",
        "https://example.convex.cloud/functions",
        "https://example.convex.cloud?token=secret",
        "https://example.convex.cloud#fragment",
      ]) {
        expect(() => writeRemoteConfig(path, { provider: "convex", deploymentUrl })).toThrow(/credential-free deployment origin/);
      }
      expect(() => writeRemoteConfig(path, { provider: "convex", deploymentUrl: "http://[::1]:3210" })).not.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("updates only the sync section and preserves future configuration sections", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-config-merge-"));
    const path = join(directory, "config.json");
    try {
      const ai = {
        enabled: false,
        selectedProvider: "anthropic",
        providers: { anthropic: { apiKey: "preserve-me", models: ["configured-model"] } },
      };
      writeFileSync(path, JSON.stringify({ version: 1, ai, extensionSetting: { retained: true } }), { mode: 0o600 });

      writeRemoteConfig(path, { provider: "postgres", databaseUrl: "postgres://leaflogue:secret@db.test/library?sslmode=require" });

      const saved = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      expect(saved).toMatchObject({ version: 1, ai, extensionSetting: { retained: true } });
      expect(saved.sync).toEqual({ provider: "postgres", databaseUrl: "postgres://leaflogue:secret@db.test/library?sslmode=require" });
      expect(readdirSync(directory)).toEqual(["config.json"]);
      expect(statMode(path)).toBe(0o600);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("copies the complete active configuration when its location changes", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-config-relocate-"));
    const sourcePath = join(directory, "active.json");
    const destinationPath = join(directory, "selected.json");
    try {
      const ai = {
        enabled: false,
        selectedProvider: "anthropic",
        providers: { anthropic: { apiKey: "preserve-me", defaultModel: "model", models: ["model"] } },
      };
      writeFileSync(sourcePath, JSON.stringify({ version: 1, ai, extensionSetting: { retained: true } }), { mode: 0o600 });
      writeFileSync(destinationPath, JSON.stringify({ version: 1, ai: {
        enabled: true,
        selectedProvider: "openai",
        providers: { openai: { apiKey: "destination-only-key", defaultModel: "old", models: ["old"] } },
      } }), { mode: 0o600 });

      writeRemoteConfig(destinationPath, {
        provider: "convex",
        deploymentUrl: "https://quiet-otter-123.convex.cloud",
      }, { sourcePath, platform: "linux" });

      const saved = JSON.parse(readFileSync(destinationPath, "utf8")) as Record<string, unknown>;
      expect(saved).toMatchObject({ version: 1, ai, extensionSetting: { retained: true } });
      expect(saved.sync).toEqual({ provider: "convex", deploymentUrl: "https://quiet-otter-123.convex.cloud" });
      expect(JSON.stringify(saved)).not.toContain("destination-only-key");
      expect(summarizeAiConfig({ defaultConfigPath: destinationPath, environment: {}, platform: "linux" }))
        .toMatchObject({ enabled: false, selectedConnection: "anthropic", connections: [{ id: "anthropic", credential: "saved" }, { id: "gemini" }, { id: "claude-local" }, { id: "codex-local" }] });
      expect(readFileSync(sourcePath, "utf8")).toContain("preserve-me");
      expect(statMode(destinationPath)).toBe(0o600);
      expect(readdirSync(directory).sort()).toEqual(["active.json", "selected.json"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps a relative custom theme pointed at the same file when relocating configuration", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-config-theme-relocate-"));
    const sourceDirectory = join(directory, "source");
    const destinationDirectory = join(directory, "destination");
    const sourcePath = join(sourceDirectory, "active.json");
    const destinationPath = join(destinationDirectory, "selected.json");
    const themePath = join(sourceDirectory, "themes", "rose-pine.json");
    try {
      mkdirSync(join(sourceDirectory, "themes"), { recursive: true });
      mkdirSync(destinationDirectory, { recursive: true });
      writeFileSync(themePath, JSON.stringify({ id: "rose-pine-custom" }), { mode: 0o600 });
      writeFileSync(sourcePath, JSON.stringify({
        version: 1,
        appearance: {
          themeId: "rose-pine-custom",
          mode: "dark",
          themeFile: "themes/rose-pine.json",
          overrides: { "rose-pine": { accent: "#c4a7e7" } },
        },
      }), { mode: 0o600 });

      writeRemoteConfig(destinationPath, {
        provider: "convex",
        deploymentUrl: "https://quiet-otter-123.convex.cloud",
      }, { sourcePath, platform: "linux" });

      const saved = JSON.parse(readFileSync(destinationPath, "utf8")) as {
        appearance: { themeFile: string; overrides: unknown };
      };
      expect(saved.appearance.themeFile).toBe(themePath);
      expect(saved.appearance.overrides).toEqual({ "rose-pine": { accent: "#c4a7e7" } });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("restores the destination when publishing its new location fails", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-config-rollback-"));
    const sourcePath = join(directory, "active.json");
    const destinationPath = join(directory, "selected.json");
    try {
      const originalDestination = { version: 1, extensionSetting: { original: true } };
      writeFileSync(sourcePath, JSON.stringify({ version: 1, ai: {
        enabled: false,
        providers: { openai: { apiKey: "source-key", defaultModel: "model", models: ["model"] } },
      } }), { mode: 0o600 });
      writeFileSync(destinationPath, JSON.stringify(originalDestination), { mode: 0o600 });

      expect(() => writeRemoteConfig(destinationPath, {
        provider: "convex",
        deploymentUrl: "https://quiet-otter-123.convex.cloud",
      }, { sourcePath, platform: "linux", activate: () => { throw new Error("locator failed"); } }))
        .toThrow(/locator failed/);

      expect(JSON.parse(readFileSync(destinationPath, "utf8"))).toEqual(originalDestination);

      const newDestinationPath = join(directory, "new-selected.json");
      expect(() => writeRemoteConfig(newDestinationPath, {
        provider: "convex",
        deploymentUrl: "https://quiet-otter-123.convex.cloud",
      }, { sourcePath, platform: "linux", activate: () => { throw new Error("locator failed"); } }))
        .toThrow(/locator failed/);
      expect(() => readFileSync(newDestinationPath, "utf8")).toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("restores an exact compact destination even when formatting it would exceed the size limit", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-config-byte-rollback-"));
    const sourcePath = join(directory, "active.json");
    const destinationPath = join(directory, "compact.json");
    try {
      writeFileSync(sourcePath, JSON.stringify({ version: 1, ai: {
        enabled: false,
        providers: { openai: { apiKey: "source-key", defaultModel: "model", models: ["model"] } },
      } }), { mode: 0o600 });
      const compactDestination = JSON.stringify({ version: 1, extensionSetting: {
        values: Array.from({ length: 10_000 }, (_, index) => index % 10),
      } });
      expect(Buffer.byteLength(compactDestination)).toBeLessThan(64 * 1024);
      expect(Buffer.byteLength(JSON.stringify(JSON.parse(compactDestination), null, 2))).toBeGreaterThan(64 * 1024);
      writeFileSync(destinationPath, compactDestination, { mode: 0o600 });

      expect(() => writeRemoteConfig(destinationPath, {
        provider: "convex",
        deploymentUrl: "https://quiet-otter-123.convex.cloud",
      }, { sourcePath, platform: "linux", activate: () => { throw new Error("locator failed"); } }))
        .toThrow(/locator failed/);

      expect(readFileSync(destinationPath, "utf8")).toBe(compactDestination);
      expect(statMode(destinationPath)).toBe(0o600);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite malformed or newer configuration documents", () => {
    const directory = mkdtempSync(join(tmpdir(), "leaflogue-config-guard-"));
    const path = join(directory, "config.json");
    try {
      writeFileSync(path, "[]", { mode: 0o600 });
      expect(() => loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" }))
        .toThrow(/root must be an object/);
      expect(() => writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://example.convex.cloud" }))
        .toThrow(/root must be an object/);
      expect(readFileSync(path, "utf8")).toBe("[]");

      writeFileSync(path, JSON.stringify({ version: 2, ai: { enabled: true } }), { mode: 0o600 });
      expect(() => loadRemoteConfig({ defaultConfigPath: path, environment: {}, platform: "linux" }))
        .toThrow(/version is not supported/);
      expect(() => writeRemoteConfig(path, { provider: "convex", deploymentUrl: "https://example.convex.cloud" }))
        .toThrow(/version is not supported/);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ version: 2, ai: { enabled: true } });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("requires TLS for non-loopback PostgreSQL and honors an explicit provider", () => {
    expect(() => loadRemoteConfig({
      defaultConfigPath: "/does/not/exist",
      environment: { LEAFLOGUE_DATABASE_URL: "postgres://reader:secret@db.example.test/library" },
      platform: "linux",
    })).toThrow(/must require TLS/);
    expect(() => loadRemoteConfig({
      defaultConfigPath: "/does/not/exist",
      environment: { LEAFLOGUE_SYNC_PROVIDER: "postgres" },
      platform: "linux",
    })).toThrow(/LEAFLOGUE_DATABASE_URL is unavailable/);
  });

  it("rejects PostgreSQL host and duplicate-TLS query overrides", () => {
    for (const databaseUrl of [
      "postgres://reader:secret@localhost/library?host=remote.example.test&sslmode=disable",
      "postgres://reader:secret@db.example.test/library?sslmode=require&sslmode=disable",
      "postgres://reader:secret@db.example.test/library?sslmode=require&ssl=false",
    ]) {
      expect(() => loadRemoteConfig({
        defaultConfigPath: "/does/not/exist",
        environment: { LEAFLOGUE_DATABASE_URL: databaseUrl },
        platform: "linux",
      })).toThrow(/override host or TLS|at most one sslmode/);
    }
  });
});

function statMode(path: string): number {
  return statSync(path).mode & 0o777;
}
