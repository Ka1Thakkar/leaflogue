/**
 * How a Mac MCP server opens the app the reader asked for.
 *
 * An agent's MCP server is this same app started with `--mcp`, so macOS counts
 * it as Leaflogue already running: choosing Leaflogue in the Dock or Finder
 * only wakes the server, which has no window. The server then starts the app
 * itself, as a separate copy (`open -n`). With a window already open, that copy
 * hands over to it and quits, as any second launch does.
 *
 * Undefined outside an app bundle. Only for the packaged app: in development the
 * bundle is Electron's own.
 */
export function openBesideMcp(executable: string, args: readonly string[]): { readonly command: string; readonly args: readonly string[] } | undefined {
  const bundle = /^(.+\.app)\/Contents\/MacOS\/[^/]+$/u.exec(executable)?.[1];
  if (!bundle) return undefined;
  // The same library, when the server was pointed at one.
  const library = args.filter((arg) => arg.startsWith("--user-data-dir="));
  return { command: "/usr/bin/open", args: ["-n", bundle, ...(library.length > 0 ? ["--args", ...library] : [])] };
}
