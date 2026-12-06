import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir, userInfo } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runLocalCodex } from "./local-codex";

const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fakeCodex(script: string) {
  const root = await mkdtemp(join(tmpdir(), "leaflogue-codex-test-"));
  roots.push(root);
  const command = join(root, "codex");
  const record = join(root, "record.json");
  await writeFile(command, `#!${process.execPath}
const fs = require("node:fs");
let stdin = "";
process.stdin.on("data", chunk => { stdin += chunk; });
process.stdin.on("end", () => {
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), stdin, home: process.env.HOME, codexHome: process.env.CODEX_HOME, key: process.env.OPENAI_API_KEY, entries: fs.readdirSync(process.cwd()) }));
${script}
});`);
  await chmod(command, 0o755);
  return { command, record };
}

describe.skipIf(process.platform === "win32")("Codex subscription adapter", () => {
  it("uses the chosen account, an empty directory and bounded tool-disabled exec, without API credentials", async () => {
    const cli = await fakeCodex('console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message",text:"A short explanation."}})); console.log(JSON.stringify({type:"turn.completed"}));');
    vi.stubEnv("OPENAI_API_KEY", "not-for-subscriptions");
    vi.stubEnv("HOME", "/isolated-preview");
    await expect(runLocalCodex({ id: "codex-local", command: cli.command, model: "default", configDirectory: "/personal/.codex" }, { system: "Explain", prompt: "Passage" })).resolves.toBe("A short explanation.");
    const record = JSON.parse(await readFile(cli.record, "utf8")) as { args: string[]; codexHome?: string; key?: string };
    expect(record).toMatchObject({ home: userInfo().homedir, codexHome: "/personal/.codex", stdin: "Explain\n\nPassage", entries: [] });
    expect(record.key).toBeUndefined();
    expect(record.args).toEqual(expect.arrayContaining(["exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "read-only", "--json", "features.shell_tool=false", "features.apps=false", "features.code_mode=false", "project_doc_max_bytes=0"]));
    expect(record.args).not.toContain("--model");
    expect(record.args).toContain('model_reasoning_effort="low"');
  });
  it("gives Codex only Leaflogue's own MCP server and tools when the Assistant may look things up", async () => {
    const cli = await fakeCodex('console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message",text:"Two."}})); console.log(JSON.stringify({type:"turn.completed"}));');
    const mcp = { command: "/opt/Leaflogue", args: ["--mcp", "--assistant-session=session-a1B2c3"], tools: ["search_passages"] };
    await runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "Answer", prompt: "Sea?", mcp });
    const { args } = JSON.parse(await readFile(cli.record, "utf8")) as { args: string[] };
    expect(args).toEqual(expect.arrayContaining([
      'mcp_servers.leaflogue.command="/opt/Leaflogue"',
      'mcp_servers.leaflogue.args=["--mcp","--assistant-session=session-a1B2c3"]',
      'mcp_servers.leaflogue.enabled_tools=["search_passages"]',
      'mcp_servers.leaflogue.default_tools_approval_mode="approve"',
    ]));
    expect(args).not.toContain("mcp_servers={}");
    // Codex runs every tool, MCP included, through its code-mode host; turning that off leaves the Assistant without tools.
    expect(args).not.toContain("features.code_mode_host=false");
    expect(args).toEqual(expect.arrayContaining(["features.shell_tool=false", "read-only"]));
  });

  it("passes on Codex's reasoning summaries when it gives them, and asks for them only then", async () => {
    const cli = await fakeCodex('console.log(JSON.stringify({type:"item.completed", item:{type:"reasoning",text:"**Searching**\\n\\nThe sea."}})); console.log(JSON.stringify({type:"item.completed", item:{type:"reasoning",text:" "}})); console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message",text:"Two."}})); console.log(JSON.stringify({type:"turn.completed"}));');
    const onThought = vi.fn();
    await expect(runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "s", prompt: "p", onThought })).resolves.toBe("Two.");
    expect(onThought.mock.calls).toEqual([["**Searching**\n\nThe sea."]]);
    expect((JSON.parse(await readFile(cli.record, "utf8")) as { args: string[] }).args).toContain('model_reasoning_summary="auto"');
    await runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "s", prompt: "p" });
    expect((JSON.parse(await readFile(cli.record, "utf8")) as { args: string[] }).args).not.toContain('model_reasoning_summary="auto"');
  });

  it("defaults to the OS user's Codex account and passes an explicit model", async () => {
    const cli = await fakeCodex('console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message",text:"OK"}})); console.log(JSON.stringify({type:"turn.completed"}));');
    vi.stubEnv("CODEX_HOME", "/inherited-other-account");
    await runLocalCodex({ id: "codex-local", command: cli.command, model: "gpt-6.2-sol" }, { system: "s", prompt: "p", effort: "high" });
    const record = JSON.parse(await readFile(cli.record, "utf8")) as { args: string[]; codexHome?: string; key?: string };
    expect(record.codexHome).toBeUndefined();
    expect(record.args.slice(-3)).toEqual(["--model", "gpt-6.2-sol", "-"]);
    expect(record.args).toContain('model_reasoning_effort="high"');
  });
  it.each(['console.log(JSON.stringify({type:"turn.failed"}));', 'console.log("invalid");', 'process.exit(1);'])("rejects failed and malformed responses (%s)", async script => {
    const cli = await fakeCodex(script);
    await expect(runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "s", prompt: "p" })).rejects.toThrow(/Codex/);
  });
  it("accepts a completed turn after a transient reconnect event", async () => {
    const cli = await fakeCodex('console.log(JSON.stringify({type:"error",message:"Reconnecting"})); console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"OK"}})); console.log(JSON.stringify({type:"turn.completed"}));');
    await expect(runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "s", prompt: "p" })).resolves.toBe("OK");
  });
  it("does not treat an interrupted turn as a completed answer", async () => {
    const cli = await fakeCodex('console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Partial"}})); process.exit(1);');
    await expect(runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "s", prompt: "p" })).rejects.toThrow("Codex subscription could not answer");
  });
  it("cancels an active request", async () => {
    const cli = await fakeCodex('setInterval(() => {}, 1000);');
    const controller = new AbortController();
    const request = runLocalCodex({ id: "codex-local", command: cli.command, model: "default" }, { system: "s", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await expect(request).rejects.toThrow("cancelled");
  });
});
