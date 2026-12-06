import type { BookId, HighlightId, ReadingStatus, ThreadId, WorkMedium } from "./index";
import type { QuoteLocation } from "./works";

/**
 * What the reader is looking at when they ask the Assistant something: names
 * and ids only. Any text the Assistant needs it fetches with library tools,
 * so a question never carries more of the library than it uses.
 */
export interface AppStateSnapshot {
  /** The page: "library", "work", "writing", "threads", "statistics", "settings"… */
  readonly page: string;
  /** The work open on the page, if any. */
  readonly work?: { readonly id: BookId; readonly title: string; readonly medium: WorkMedium };
  /** The quote the reader has in hand: focused, selected or opened. */
  readonly quoteId?: HighlightId;
  /** Where the side-panel reader is, in the book open there. */
  readonly reader?: { readonly workId: BookId; readonly title: string; readonly chapter?: string };
  /** The page's tab, search and filters, as the reader set them. */
  readonly filters?: Readonly<Record<string, string>>;
}

/** A saved quote a thread suggestion would add, as it read when suggested. */
export interface ThreadQuoteSuggestion { readonly bookId: BookId; readonly highlightId: HighlightId; readonly highlightRevision: number; readonly excerpt: string }

/**
 * A change the Assistant suggests. Nothing is written until the reader
 * confirms its card; the app then carries it out with its usual checks.
 */
export type AssistantProposal =
  | { readonly kind: "keep_quote"; readonly workId: BookId; readonly workTitle: string; readonly text: string; readonly location?: QuoteLocation; readonly reflection?: string }
  | { readonly kind: "add_to_thread"; readonly bookId: BookId; readonly highlightId: HighlightId; readonly highlightRevision: number; readonly excerpt: string; readonly threadId?: ThreadId; readonly threadName: string; readonly also?: readonly ThreadQuoteSuggestion[] }
  | { readonly kind: "tag_quote"; readonly bookId: BookId; readonly highlightId: HighlightId; readonly highlightRevision: number; readonly excerpt: string; readonly tagName: string }
  | { readonly kind: "set_status"; readonly workId: BookId; readonly workTitle: string; readonly medium: WorkMedium; readonly status: ReadingStatus }
  | { readonly kind: "open"; readonly workId: BookId; readonly workTitle: string; readonly medium: WorkMedium; readonly highlightId?: HighlightId };

/** A proposal as the reader sees it: an id to confirm or dismiss by. */
export interface AssistantProposalCard {
  readonly id: string;
  readonly proposal: AssistantProposal;
}

/** The longest an app-state value may be, and how many filters travel. */
export const MAX_APP_STATE_TEXT = 300;
export const MAX_APP_STATE_FILTERS = 12;
/** At most this many suggestions come back from one answer. */
export const MAX_ASSISTANT_PROPOSALS = 8;

/** One thing the Assistant did while answering, as the reader reads it: "Searched quotes for “tides”". */
export interface AssistantToolStep {
  readonly kind?: "tool";
  /** The tool it used, e.g. `search_passages`. */
  readonly tool: string;
  readonly title: string;
  readonly at: number;
}
/** What the model said it was thinking, in the provider's own summary. */
export interface AssistantThoughtStep {
  readonly kind: "thought";
  readonly text: string;
  readonly at: number;
}
/** The Assistant's way to a reply: its thoughts and look-ups, in the order they happened. */
export type AssistantStep = AssistantToolStep | AssistantThoughtStep;
export const isThoughtStep = (step: AssistantStep): step is AssistantThoughtStep => step.kind === "thought";
/** At most this many steps are kept for one answer, thoughts included. */
export const MAX_ASSISTANT_STEPS = 60;
/** The longest one thought may be; a longer one is cut at a word. */
export const MAX_THOUGHT_CHARACTERS = 4_000;
/** A thought as kept: trimmed and bounded, or nothing when it is empty. */
export function boundedThought(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= MAX_THOUGHT_CHARACTERS) return trimmed;
  const cut = trimmed.slice(0, MAX_THOUGHT_CHARACTERS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), MAX_THOUGHT_CHARACTERS / 2))}…`;
}
/** The steps so far of the answer `requestId` asked for, sent while it works. */
export interface AssistantProgress {
  readonly requestId: string;
  readonly steps: readonly AssistantStep[];
}
