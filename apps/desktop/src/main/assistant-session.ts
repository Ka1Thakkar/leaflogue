import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { MAX_ASSISTANT_PROPOSALS, MAX_ASSISTANT_STEPS, type AppStateSnapshot, type AssistantProposal, type AssistantToolStep } from "@leaflogue/contracts";
import { allowedTools, MAX_CITED_QUOTES, MAX_NAMED_CARDS, type CitedQuote, type NamedCard, type ToolPermissions, type ToolSession } from "@leaflogue/library-tools";
import type { LocalCliMcp, McpCommand } from "./local-cli";
import { readProposalCards } from "./proposal-cards";

/** How long one answer's session may be used; a subscription CLI is given a little over its own time limit. */
const SESSION_MS = 10 * 60_000;
/** A session's name inside the app's own sessions folder: nothing that could reach outside it. */
const SESSION_ID = /^session-[A-Za-z0-9]{6}$/u;

/** Where the app keeps its Assistant sessions: inside its own config folder, never the shared temporary directory. */
export function assistantSessionsRoot(configDirectory: string): string {
  return join(configDirectory, "assistant-sessions");
}

/**
 * One subscription answer's link to the library: a private folder in the
 * app's own sessions folder holding the reader's view and what they allowed,
 * the MCP server command that names it, and the suggestions that come back.
 * The server is given only the session's name and finds it in its own config
 * folder, so a folder made anywhere else is never a session. Disposing
 * removes the folder, which ends the session for a server still running.
 */
export function createAssistantSession(input: {
  readonly root: string;
  readonly appState?: AppStateSnapshot;
  readonly permissions: ToolPermissions;
  readonly mcp: McpCommand;
  readonly now?: number;
}): {
  readonly mcp: LocalCliMcp;
  readonly proposals: ReturnType<typeof readProposalCards>;
  /** What the agent has looked up so far, read from the session as it works. */
  readonly steps: () => AssistantToolStep[];
  /** The quotes its look-ups returned, for citing the reply's quotes (citeQuotes). */
  readonly quotes: () => CitedQuote[];
  /** The works, threads and statistics its look-ups returned, for the reply's [[Title]] cards (linkCards). */
  readonly cards: () => NamedCard[];
  readonly dispose: () => void;
} {
  const now = input.now ?? Date.now();
  mkdirSync(input.root, { recursive: true, mode: 0o700 });
  clearEndedSessions(input.root, now);
  const directory = mkdtempSync(join(input.root, "session-"));
  writeFileSync(join(directory, "app-state.json"), JSON.stringify({
    expiresAt: now + SESSION_MS,
    permissions: input.permissions,
    ...(input.permissions.appState && input.appState ? { appState: input.appState } : {}),
  }), { mode: 0o600 });
  return {
    mcp: {
      command: input.mcp.command,
      args: [...input.mcp.args, `--assistant-session=${basename(directory)}`],
      ...(input.mcp.env ? { env: input.mcp.env } : {}),
      tools: allowedTools(input.permissions).map(({ name }) => name),
    },
    proposals: readProposalCards(join(directory, "proposals.jsonl")),
    steps: () => readSteps(join(directory, "steps.jsonl")),
    quotes: () => readCitedQuotes(join(directory, "quotes.jsonl")),
    cards: () => readNamedCards(join(directory, "cards.jsonl")),
    dispose: () => rmSync(directory, { recursive: true, force: true }),
  };
}

/** The look-ups a session's server wrote, each checked: a damaged line is skipped, never shown. */
export function readSteps(file: string): AssistantToolStep[] {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return []; }
  const steps: AssistantToolStep[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || steps.length >= MAX_ASSISTANT_STEPS) continue;
    try {
      const value = JSON.parse(line) as Partial<AssistantToolStep>;
      if (typeof value.tool === "string" && typeof value.title === "string" && typeof value.at === "number") {
        steps.push({ tool: value.tool.slice(0, 80), title: value.title.slice(0, 300), at: value.at });
      }
    } catch { /* a line cut short while being written */ }
  }
  return steps;
}

const QUOTE_LINK = /^leaflogue:\/\/quote\/[\da-f-]{36}\/[\da-f-]{36}(\?reader)?$/iu;
const words = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : undefined;

/**
 * The quotes a session's server noted, each checked: only the app's own quote
 * links, bounded text, and a damaged line skipped.
 */
export function readCitedQuotes(file: string): CitedQuote[] {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return []; }
  const quotes: CitedQuote[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || quotes.length >= MAX_CITED_QUOTES) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      const quote = words(value.text, 20_000);
      const title = words(value.title, 1000);
      const link = typeof value.link === "string" && QUOTE_LINK.test(value.link) ? value.link : undefined;
      if (!quote || title === undefined || !link) continue;
      const authors = Array.isArray(value.authors) ? value.authors.filter((author): author is string => typeof author === "string").slice(0, 20).map((author) => author.slice(0, 500)) : [];
      const location = words(value.location, 1000);
      quotes.push({ text: quote, title, authors, link, ...(location ? { location } : {}) });
    } catch { /* a line cut short while being written */ }
  }
  return quotes;
}

const CARD_LINK = /^leaflogue:\/\/(?:(?:work|thread)\/[\da-f-]{36}|stats\/(?:year|all)(?:\/[a-z]+)?)$/iu;

/**
 * The works, threads and statistics a session's server noted, each checked:
 * only the app's own card links, bounded names, and a damaged line skipped. A
 * card noted twice keeps its latest place, so [[Statistics]] is the last asked for.
 */
export function readNamedCards(file: string): NamedCard[] {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return []; }
  const cards = new Map<string, NamedCard>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      const title = words(value.title, 1000);
      const link = typeof value.link === "string" && CARD_LINK.test(value.link) ? value.link : undefined;
      if (!title || !link || (!cards.has(link) && cards.size >= MAX_NAMED_CARDS)) continue;
      const medium = words(value.medium, 40);
      const kind = words(value.kind, 80);
      cards.delete(link);
      cards.set(link, { title, link, ...(medium ? { medium } : {}), ...(kind ? { kind } : {}) });
    } catch { /* a line cut short while being written */ }
  }
  return [...cards.values()];
}

/** Sessions left by an answer that never finished, such as when the app quit mid-answer. */
function clearEndedSessions(root: string, now: number): void {
  let names: string[];
  try { names = readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!SESSION_ID.test(name)) continue;
    const directory = join(root, name);
    try { if (lstatSync(directory).mtimeMs + 2 * SESSION_MS < now) rmSync(directory, { recursive: true, force: true }); } catch { /* already gone */ }
  }
}

interface SessionRecord { readonly expiresAt: number; readonly appState?: AppStateSnapshot; readonly permissions: ToolPermissions }

function readRecord(directory: string, now: number): SessionRecord | undefined {
  let stored: { expiresAt?: unknown; appState?: unknown; permissions?: unknown };
  try {
    if (!lstatSync(directory).isDirectory()) return undefined;
    stored = JSON.parse(readFileSync(join(directory, "app-state.json"), "utf8")) as typeof stored;
  } catch { return undefined; }
  if (typeof stored.expiresAt !== "number" || stored.expiresAt < now || stored.expiresAt > now + SESSION_MS) return undefined;
  // What the reader allowed when the app asked; anything unreadable allows nothing beyond reading.
  const granted = stored.permissions && typeof stored.permissions === "object" ? stored.permissions as Record<string, unknown> : {};
  const permissions: ToolPermissions = { library: granted.library !== false, appState: granted.appState === true, suggestions: granted.suggestions === true };
  return {
    expiresAt: stored.expiresAt, permissions,
    ...(permissions.appState && stored.appState && typeof stored.appState === "object" ? { appState: stored.appState as AppStateSnapshot } : {}),
  };
}

/**
 * The session a subscription CLI's server was started for, found by name in
 * the app's own sessions folder. `alive` is asked again before every call,
 * so a session that expires or is disposed stops answering at once.
 */
export function readAssistantSession(root: string, id: string, clock: () => number = Date.now): {
  readonly session: ToolSession;
  readonly permissions: ToolPermissions;
  readonly alive: () => boolean;
} | undefined {
  if (!SESSION_ID.test(id)) return undefined;
  const directory = join(root, id);
  const record = readRecord(directory, clock());
  if (!record) return undefined;
  const { permissions } = record;
  const alive = () => readRecord(directory, clock()) !== undefined;
  const proposals = join(directory, "proposals.jsonl");
  const steps = join(directory, "steps.jsonl");
  const quotes = join(directory, "quotes.jsonl");
  const cards = join(directory, "cards.jsonl");
  let stepCount = 0;
  let cardCount = 0;
  const cited = new Set<string>();
  const named = new Set<string>();
  return {
    permissions,
    alive,
    session: {
      ...(record.appState ? { appState: record.appState } : {}),
      propose(proposal: AssistantProposal) {
        if (!permissions.suggestions) throw new Error("Suggestions are switched off");
        if (!alive()) throw new Error("This Assistant session has ended. Ask again in Leaflogue.");
        const index = readProposalCards(proposals)().length;
        if (index >= MAX_ASSISTANT_PROPOSALS) throw new Error("Too many suggestions in one answer");
        const id = `proposal-${index + 1}`;
        appendFileSync(proposals, `${JSON.stringify({ id, proposal })}\n`, { mode: 0o600 });
        return id;
      },
      step(tool: string, title: string) {
        if (stepCount >= MAX_ASSISTANT_STEPS || !alive()) return;
        stepCount += 1;
        appendFileSync(steps, `${JSON.stringify({ tool, title, at: clock() })}\n`, { mode: 0o600 });
      },
      cite(quote: CitedQuote) {
        if (cited.has(quote.link) || cited.size >= MAX_CITED_QUOTES || !alive()) return;
        cited.add(quote.link);
        appendFileSync(quotes, `${JSON.stringify(quote)}\n`, { mode: 0o600 });
      },
      card(card: NamedCard) {
        // Statistics are written each time, so the latest asked for is the one [[Statistics]] shows.
        const again = card.link.startsWith("leaflogue://stats/");
        if ((named.has(card.link) && !again) || cardCount >= MAX_NAMED_CARDS || !alive()) return;
        named.add(card.link);
        cardCount += 1;
        appendFileSync(cards, `${JSON.stringify(card)}\n`, { mode: 0o600 });
      },
    },
  };
}
