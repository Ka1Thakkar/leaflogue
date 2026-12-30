/**
 * Where Electron starts. An agent's connection is this same app started with
 * `--mcp`, and an agent can keep several open all day, so one loads only what
 * it uses: none of the window, sync, PDF or article code. Electron waits for
 * these imports before it is ready, so either side can still prepare for that.
 */
if (process.argv.includes("--mcp")) await import("./mcp-app");
else await import("./index");

export {};
