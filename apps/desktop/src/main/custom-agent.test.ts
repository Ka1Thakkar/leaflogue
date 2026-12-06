import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir, userInfo } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCustomAgent } from "./custom-agent";

const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function executable(script: string) {
  const root = await mkdtemp(join(tmpdir(), "leaflogue-custom-agent-test-")); roots.push(root);
  const command = join(root, "agent"); const record = join(root, "record.json");
  await writeFile(command, `#!${process.execPath}
const fs = require("node:fs"); let input = "";
process.stdin.on("data", chunk => input += chunk);
process.stdin.on("end", () => {
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ input: JSON.parse(input), args: process.argv.slice(2), home: process.env.HOME, key: process.env.OPENAI_API_KEY, entries: fs.readdirSync(process.cwd()) }));
${script}
});`);
  await chmod(command, 0o755); return { command, record };
}
describe.skipIf(process.platform === "win32")("custom local agent", () => {
  it("passes literal arguments and the versioned JSON protocol without inherited API keys or project files", async () => {
    const cli = await executable('console.log("My explanation");');
    vi.stubEnv("OPENAI_API_KEY", "not-for-this-agent"); vi.stubEnv("HOME", "/preview");
    await expect(runCustomAgent({ id: "custom-agent", command: cli.command, args: ["--model-file", "$(literal); `literal`"], model: "small" }, { system: "Media only", prompt: "A passage\nwith quotes: \"hello\"" })).resolves.toBe("My explanation");
    expect(JSON.parse(await readFile(cli.record, "utf8"))).toEqual({ input: { version: 1, model: "small", system: "Media only", prompt: "A passage\nwith quotes: \"hello\"" }, args: ["--model-file", "$(literal); `literal`"], home: userInfo().homedir, entries: [] });
  });
  it.each([['process.exit(1);', /exited/], ['console.log(" ");', /empty answer/]])("rejects invalid completion (%s)", async (script, expected) => {
    const cli = await executable(script as string);
    await expect(runCustomAgent({ id: "custom-agent", command: cli.command, args: [], model: "default" }, { system: "", prompt: "p" })).rejects.toThrow(expected as RegExp);
  });
  it("cancels and times out a running program", async () => {
    const cli = await executable('setInterval(() => {}, 1000);');
    const controller = new AbortController();
    const run = runCustomAgent({ id: "custom-agent", command: cli.command, args: [], model: "default" }, { system: "", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await expect(run).rejects.toThrow(/cancelled/);
    await expect(runCustomAgent({ id: "custom-agent", command: cli.command, args: [], model: "default" }, { system: "", prompt: "p", timeoutMs: 50 })).rejects.toThrow(/too long/);
  });
});
