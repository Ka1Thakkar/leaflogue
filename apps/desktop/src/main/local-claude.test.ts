import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir, userInfo } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { findLocalClaude, runLocalClaude } from "./local-claude";

/**
 * A stand-in `claude` executable: it records how it was started and answers
 * with whatever result the test scripts, the way Claude Code's print mode does.
 */
async function fakeClaude(script: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "leaflogue-claude-")));
  const record = join(root, "record.json");
  const command = join(root, "claude");
  await writeFile(command, `#!${process.execPath}
const fs = require("node:fs");
let stdin = "";
process.stdin.on("data", (chunk) => { stdin += chunk; });
process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), stdin, cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()), configDir: process.env.CLAUDE_CONFIG_DIR ?? null, apiKey: process.env.ANTHROPIC_API_KEY ?? null, home: process.env.HOME ?? null, claudeMds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? null, connectors: process.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? null }));
  ${script}
});
`);
  await chmod(command, 0o755);
  return { root, command, recorded: async () => JSON.parse(await readFile(record, "utf8")) as { argv: string[]; stdin: string; cwd: string; cwdEntries: string[]; configDir: string | null; apiKey: string | null; home: string | null; claudeMds: string | null; connectors: string | null } };
}

describe.skipIf(process.platform === "win32")("running the reader's own Claude Code", () => {
  it("finds the OS user's login when the app has an isolated HOME", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ is_error: false, result: "OK" }));`);
    const previous = process.env.HOME;
    try {
      process.env.HOME = claude.root;
      await runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" });
      expect((await claude.recorded()).home).toBe(userInfo().homedir);
      expect((await claude.recorded()).configDir).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.HOME; else process.env.HOME = previous;
    }
  });

  it("reads the result from the current CLI's JSON event array", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify([{ type: "system" }, { type: "result", is_error: false, result: "OK" }]));`);
    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" })).resolves.toBe("OK");
  });

  it("answers from print mode with every tool, plugin and saved session turned off", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "A short explanation." }));`);

    const text = await runLocalClaude({ command: claude.command, model: "default" }, { system: "Explain passages.", prompt: "I am a sick man." });

    expect(text).toBe("A short explanation.");
    const { argv, stdin, claudeMds, connectors } = await claude.recorded();
    expect(stdin).toBe("I am a sick man.");
    expect(argv).toEqual(expect.arrayContaining(["--print", "--output-format", "json", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands"]));
    // No user, project or local settings, so none of the reader's hooks or plugins;
    // no CLAUDE.md files and no claude.ai connectors either.
    expect(argv[argv.indexOf("--setting-sources") + 1]).toBe("");
    expect(claudeMds).toBe("1");
    expect(connectors).toBe("false");
    expect(argv[argv.indexOf("--tools") + 1]).toBe("");
    expect(argv[argv.indexOf("--max-turns") + 1]).toBe("1");
    expect(argv[argv.indexOf("--effort") + 1]).toBe("low");
    expect(argv[argv.indexOf("--system-prompt") + 1]).toBe("Explain passages.");
    expect(argv).not.toContain("--model");
    expect(argv.join(" ")).not.toContain("I am a sick man.");
  });

  it("reaches only Leaflogue's own MCP server and tools when the Assistant may look things up", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Two quotes mention the sea." }));`);
    const mcp = { command: "/Applications/Leaflogue.app/Contents/MacOS/Leaflogue", args: ["--mcp", "--assistant-session=session-a1B2c3"], tools: ["search_passages", "get_app_state"] };
    await runLocalClaude({ command: claude.command, model: "default" }, { system: "Answer.", prompt: "Which quotes mention the sea?", mcp });
    const { argv } = await claude.recorded();
    expect(JSON.parse(argv[argv.indexOf("--mcp-config") + 1]!)).toEqual({ mcpServers: { leaflogue: { command: mcp.command, args: mcp.args } } });
    expect(argv[argv.indexOf("--allowedTools") + 1]).toBe("mcp__leaflogue__search_passages,mcp__leaflogue__get_app_state");
    // Still no built-in tools, none of the reader's own MCP servers, and a capped number of turns.
    expect(argv[argv.indexOf("--tools") + 1]).toBe("");
    expect(argv).toContain("--strict-mcp-config");
    // Safe mode makes Claude Code ignore every MCP server, Leaflogue's own included.
    expect(argv).not.toContain("--safe-mode");
    expect(Number(argv[argv.indexOf("--max-turns") + 1])).toBeGreaterThan(1);
  });

  it("pins an older Haiku version without sending its unsupported effort option", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ is_error: false, result: "OK" }));`);
    await runLocalClaude({ command: claude.command, model: "claude-haiku-4-5-20251001" }, { system: "s", prompt: "p" });
    const { argv } = await claude.recorded();
    expect(argv[argv.indexOf("--model") + 1]).toBe("claude-haiku-4-5-20251001");
    expect(argv).not.toContain("--effort");
    expect(argv).toContain("--max-turns");
  });

  it("passes the reader's chosen effort on", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ is_error: false, result: "OK" }));`);
    await runLocalClaude({ command: claude.command, model: "claude-opus-5-5" }, { system: "s", prompt: "p", effort: "high" });
    const { argv } = await claude.recorded();
    expect(argv[argv.indexOf("--effort") + 1]).toBe("high");
  });

  it("passes on Claude Code's thinking summaries as they stream, before it has answered", async () => {
    const claude = await fakeClaude(`
const line = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
line({ type: "system", subtype: "init" });
line({ type: "assistant", message: { content: [{ type: "thinking", thinking: "I should check what is open." }, { type: "tool_use", name: "mcp__leaflogue__get_app_state" }] } });
line({ type: "assistant", message: { content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Writing." }] } });
setTimeout(() => line({ type: "result", subtype: "success", is_error: false, result: "You are on Writing." }), 300);`);
    const thoughts: { text: string; at: number }[] = [];
    const started = Date.now();
    const text = await runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p", onThought: (thought) => thoughts.push({ text: thought, at: Date.now() - started }) });
    expect(text).toBe("You are on Writing.");
    expect(thoughts.map(({ text }) => text)).toEqual(["I should check what is open."]);
    // It arrived while Claude Code was still working, not with the answer.
    expect(thoughts[0]!.at).toBeLessThan(Date.now() - started - 150);
    const { argv } = await claude.recorded();
    expect(argv[argv.indexOf("--output-format") + 1]).toBe("stream-json");
    expect(argv).toContain("--verbose");
    expect(argv[argv.indexOf("--thinking-display") + 1]).toBe("summarized");
  });

  it("still answers, without thoughts, from a Claude Code too old to show them", async () => {
    const claude = await fakeClaude(`
if (process.argv.includes("--thinking-display")) { process.stderr.write("error: unknown option '--thinking-display'\\n"); process.exit(1); }
process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "OK" }) + "\\n");`);
    const onThought = vi.fn();
    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p", onThought })).resolves.toBe("OK");
    expect((await claude.recorded()).argv).not.toContain("--thinking-display");
    expect(onThought).not.toHaveBeenCalled();
  });

  it("asks for no thinking display when nothing shows it", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ is_error: false, result: "OK" }));`);
    await runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" });
    const { argv } = await claude.recorded();
    expect(argv).not.toContain("--thinking-display");
    expect(argv).not.toContain("--verbose");
  });

  it("reports Claude Code's own error instead of passing it off as an answer", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Credit balance is too low" })); process.exit(1);`);

    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" }))
      .rejects.toThrow("Claude subscription could not answer: Credit balance is too low");
  });

  it("reports an expired sign-in as signed out, so the panel can say so without reading the words", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate: this login reached its time limit and cannot be renewed." })); process.exit(1);`);

    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" }))
      .rejects.toMatchObject({ code: "signed-out" });
  });

  it("explains a Claude Code that exits without an answer, such as one too old for these options", async () => {
    const claude = await fakeClaude(`process.stderr.write("error: unknown option '--safe-mode'\\n"); process.exit(1);`);

    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" }))
      .rejects.toThrow("Claude subscription stopped without an answer (error: unknown option '--safe-mode'). Update Claude Code and try again.");
  });

  it("stops Claude Code when the reader cancels or it runs past the time limit", async () => {
    const claude = await fakeClaude(`setInterval(() => {}, 1000);`);
    const controller = new AbortController();
    const cancelled = runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 100);

    await expect(cancelled).rejects.toThrow("The AI request was cancelled");
    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p", timeoutMs: 200 }))
      .rejects.toThrow("Claude subscription took too long to answer");
  });

  it("refuses an answer larger than Leaflogue will hold", async () => {
    const claude = await fakeClaude(`process.stdout.write("x".repeat(3 * 1024 * 1024)); setInterval(() => {}, 1000);`);

    await expect(runLocalClaude({ command: claude.command, model: "default" }, { system: "s", prompt: "p" }))
      .rejects.toThrow("Claude subscription sent an answer too large to use");
  });

  it("uses the reader's chosen Claude folder and model, from an empty folder, without Leaflogue's other keys", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ is_error: false, result: "ok" }));`);
    const previous = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-not-for-claude-code";
    try {
      await runLocalClaude({ command: claude.command, model: "sonnet", configDirectory: join(claude.root, ".claude_personal") }, { system: "s", prompt: "p" });
    } finally {
      if (previous === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = previous;
    }

    const recorded = await claude.recorded();
    expect(recorded.configDir).toBe(join(claude.root, ".claude_personal"));
    expect(recorded.apiKey).toBeNull();
    expect(recorded.home).toBe(userInfo().homedir);
    expect(recorded.argv[recorded.argv.indexOf("--model") + 1]).toBe("sonnet");
    expect(recorded.cwd).not.toBe(process.cwd());
    expect(recorded.cwdEntries).toEqual([]);
  });

  it("says plainly when Claude Code is not where Leaflogue was told to look", async () => {
    await expect(runLocalClaude({ command: join(tmpdir(), "no-such-claude"), model: "default" }, { system: "s", prompt: "p" }))
      .rejects.toThrow("Claude subscription was not found on this computer. Install it or choose where it is in Settings.");
  });
});

describe.skipIf(process.platform === "win32")("finding the reader's Claude Code", () => {
  it("finds Claude Code in the usual install folder without the shell's PATH and reports the plan, never the account", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "reader@example.com", orgName: "Reader", subscriptionType: "pro" }));`);
    const home = await realpath(await mkdtemp(join(tmpdir(), "leaflogue-home-")));
    await mkdir(join(home, ".local", "bin"), { recursive: true });
    await copyFile(claude.command, join(home, ".local", "bin", "claude"));
    await chmod(join(home, ".local", "bin", "claude"), 0o755);

    const found = await findLocalClaude({}, { home, path: "" });

    expect(found).toEqual({ state: "ready", command: join(home, ".local", "bin", "claude"), plan: "pro" });
    expect((await claude.recorded()).argv).toEqual(["auth", "status", "--json"]);
  });

  it("tells signed-out and missing apart, checking the chosen Claude folder", async () => {
    const claude = await fakeClaude(`process.stdout.write(JSON.stringify({ loggedIn: process.env.CLAUDE_CONFIG_DIR === "/elsewhere" }));`);

    expect(await findLocalClaude({ command: claude.command }, { home: claude.root, path: "" })).toEqual({ state: "signed-out", command: claude.command });
    expect(await findLocalClaude({ command: claude.command, configDirectory: "/elsewhere" }, { home: claude.root, path: "" })).toEqual({ state: "ready", command: claude.command });
    expect(await findLocalClaude({ command: join(claude.root, "not-claude") }, { home: claude.root, path: "" })).toEqual({ state: "missing" });
    expect(await findLocalClaude({}, { home: join(claude.root, "empty-home"), path: "" })).toEqual({ state: "missing" });
  });
});
