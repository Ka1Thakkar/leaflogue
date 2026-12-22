import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AiConnectionSummary } from "@leaflogue/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { reportedModels } from "./local-models";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

/** A stand-in CLI that notes each time it is run, and with what, before it answers. */
async function fakeCli(script: string) {
  const root = await mkdtemp(join(tmpdir(), "leaflogue-models-test-"));
  roots.push(root);
  const command = join(root, "cli");
  const record = join(root, "runs");
  const answer = (body: string) => writeFile(command, `#!${process.execPath}
let stdin = "";
process.stdin.on("data", (chunk) => { stdin += chunk; });
process.stdin.on("end", () => {
  require("node:fs").appendFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), stdin, codexHome: process.env.CODEX_HOME, claudeHome: process.env.CLAUDE_CONFIG_DIR }) + "\\n");
  ${body}
});`);
  await answer(script);
  await chmod(command, 0o755);
  return {
    command, answer,
    runs: async () => (await readFile(record, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; stdin: string; codexHome?: string; claudeHome?: string }),
  };
}

const connection = (provider: string, more: Partial<AiConnectionSummary>): AiConnectionSummary => ({
  id: provider, provider, label: provider, models: ["default"], defaultModel: "default", selectedModel: "default",
  capabilities: ["chat"], credential: "local", consented: true, removable: false, ...more,
});
const print = (value: unknown) => `process.stdout.write(${JSON.stringify(JSON.stringify(value))} + "\\n");`;

describe.skipIf(process.platform === "win32")("asking a subscription's CLI for its models", () => {
  it("lists what Codex offers the chosen account, without the models it hides", async () => {
    const cli = await fakeCli(print({ models: [{ slug: "gpt-9-sol", visibility: "list" }, { slug: "internal-review", visibility: "hide" }, { slug: "--flag", visibility: "list" }, null] }));
    await expect(reportedModels(connection("codex-local", { codexCommand: cli.command, codexConfigDirectory: "/work/.codex" }))).resolves.toEqual(["default", "gpt-9-sol"]);
    const [run] = await cli.runs();
    expect(run).toMatchObject({ codexHome: "/work/.codex", stdin: "" });
    expect(run!.args.slice(-2)).toEqual(["debug", "models"]);
  });

  it("lists Claude Code's versions, then its aliases, from the handshake alone", async () => {
    const cli = await fakeCli(`${print({ type: "system" })}${print({ type: "control_response", response: { subtype: "success", response: { models: [
      { value: "default", resolvedModel: "claude-fable-9" }, { value: "opus", resolvedModel: "claude-opus-9" }, { value: "sonnet[1m]", resolvedModel: "claude-sonnet-9" },
      { value: "claude-opus-8", resolvedModel: "claude-opus-8" }, { value: "claude-haiku-8" }, {},
    ] } } })}`);
    await expect(reportedModels(connection("claude-local", { claudeCommand: cli.command, claudeConfigDirectory: "/work/.claude" })))
      // The account default's own version is offered even when no alias stands for it.
      .resolves.toEqual(["default", "claude-fable-9", "claude-opus-9", "claude-sonnet-9", "claude-opus-8", "claude-haiku-8", "opus"]);
    const [run] = await cli.runs();
    expect(run!.claudeHome).toBe("/work/.claude");
    // Only the handshake: a prompt here would spend the reader's plan.
    expect(run!.stdin.trim().split("\n").map((line) => (JSON.parse(line) as { type: string }).type)).toEqual(["control_request"]);
    expect(run!.args).toEqual(expect.arrayContaining(["--print", "--strict-mcp-config", "--no-session-persistence"]));
  });

  it("remembers an answer for a day, and asks again when told to", async () => {
    const cli = await fakeCli(print({ models: [{ slug: "first", visibility: "list" }] }));
    const codex = connection("codex-local", { codexCommand: cli.command });
    await Promise.all([reportedModels(codex, false, 0), reportedModels(codex, false, 0)]);
    await reportedModels(codex, false, 60_000);
    expect(await cli.runs()).toHaveLength(1);
    await cli.answer(print({ models: [{ slug: "second", visibility: "list" }] }));
    await expect(reportedModels(codex, true, 60_000)).resolves.toEqual(["default", "second"]);
    await reportedModels(codex, false, 60_000 + 24 * 60 * 60 * 1_000);
    expect(await cli.runs()).toHaveLength(3);
  });

  it("keeps the earlier answer when a refresh gets none", async () => {
    const cli = await fakeCli(print({ models: [{ slug: "first", visibility: "list" }] }));
    const codex = connection("codex-local", { codexCommand: cli.command });
    await reportedModels(codex, false, 0);
    await cli.answer("process.exit(1);");
    await expect(reportedModels(codex, true, 1)).resolves.toBeNull();
    await expect(reportedModels(codex, false, 2)).resolves.toEqual(["default", "first"]);
    expect(await cli.runs()).toHaveLength(2);
  });

  it("never gives one account or program another's answer", async () => {
    const byAccount = await fakeCli(`process.stdout.write(JSON.stringify({ models: [{ slug: (process.env.CODEX_HOME || "none").slice(1), visibility: "list" }] }));`);
    const other = await fakeCli(print({ models: [{ slug: "other-program", visibility: "list" }] }));
    const ask = (more: Partial<AiConnectionSummary>) => reportedModels(connection("codex-local", more));
    await expect(ask({ codexCommand: byAccount.command, codexConfigDirectory: "/work" })).resolves.toEqual(["default", "work"]);
    await expect(ask({ codexCommand: byAccount.command, codexConfigDirectory: "/home" })).resolves.toEqual(["default", "home"]);
    await expect(ask({ codexCommand: other.command, codexConfigDirectory: "/work" })).resolves.toEqual(["default", "other-program"]);
  });

  it.each(["process.exit(2);", 'process.stdout.write("not json");', print({ models: [] }), print({ models: "none" }), print({})])("says nothing when the CLI does not answer (%s), and asks next time", async (script) => {
    const cli = await fakeCli(script);
    for (const [provider, key] of [["codex-local", "codexCommand"], ["claude-local", "claudeCommand"]] as const) {
      await expect(reportedModels(connection(provider, { [key]: cli.command }))).resolves.toBeNull();
      await expect(reportedModels(connection(provider, { [key]: cli.command }))).resolves.toBeNull();
    }
    expect(await cli.runs()).toHaveLength(4);
  });

  it("runs nothing for a missing CLI or an API connection", async () => {
    await expect(reportedModels(connection("codex-local", { codexCommand: "/nowhere/codex" }))).resolves.toBeNull();
    await expect(reportedModels(connection("gemini", {}))).resolves.toBeNull();
  });
});
