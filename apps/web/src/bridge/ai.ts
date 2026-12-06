import { aiProviderName, COMPANION_PROMPTS, MAX_COMPANION_PROMPT_CHARACTERS } from "@leaflogue/ai";
import { chosenAiConnection, type AiConfigurationSummary, type AiConnectionSummary, type AiTaskDisclosure, type HighlightId, type LeaflogueBridge } from "@leaflogue/contracts";
import { BackendError } from "../transport/transport";
import { storage, type LibraryClient } from "./client";
import type { WirePassage, WireShelfBook } from "./wire";

/**
 * Passage explanations through the backend's companion. Provider keys live
 * in the server's environment; the library keeps the chosen provider and
 * model. The backend has no off switch and no record of accepted terms, so
 * both are remembered in this browser.
 */

interface WireAiSettings {
  readonly providers: readonly {
    readonly id: string;
    readonly configured: boolean;
    readonly models: readonly string[];
    readonly defaultModel?: string;
  }[];
  readonly selected: { readonly provider: string; readonly model: string } | null;
}

interface CompanionAnswer {
  readonly answer: string;
}

interface Disclosed {
  readonly highlightId: HighlightId;
  readonly providerId: string;
  readonly model: string;
  readonly notes: readonly string[];
}

/** Providers whose free tier may use what is sent to improve their products. */
const FREE_TIER_TRAINING = new Set(["gemini"]);
const NOTES_HEADING = "\n\nMy notes on this passage:";
const KEPT_DISCLOSURES = 20;

const CONSENT_KEY = "leaflogue:ai-consent";
const DISABLED_KEY = "leaflogue:ai-disabled";

function consented(): Set<string> {
  try {
    const saved = JSON.parse(storage.get(CONSENT_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** The reader's notes that fit in one companion question, whole and in order. */
function notesThatFit(notes: readonly string[]): string[] {
  const kept: string[] = [];
  let length = COMPANION_PROMPTS.explain.length + NOTES_HEADING.length;
  for (const note of notes) {
    const line = `\n- ${note.trim()}`;
    if (length + line.length > MAX_COMPANION_PROMPT_CHARACTERS) break;
    kept.push(note.trim());
    length += line.length;
  }
  return kept;
}

function explainPrompt(notes: readonly string[]): string {
  return notes.length ? `${COMPANION_PROMPTS.explain}${NOTES_HEADING}${notes.map((note) => `\n- ${note}`).join("")}` : COMPANION_PROMPTS.explain;
}

export function createAi(client: LibraryClient, everyMedium = false): LeaflogueBridge["ai"] {
  const disclosures = new Map<string, Disclosed>();
  const cancelled = new Set<string>();

  async function describe(): Promise<AiConfigurationSummary> {
    const settings = await client.query<WireAiSettings>("aiRuntime:settings");
    const accepted = consented();
    const selected = settings.selected;
    // The server holds one key per provider, so each provider is one connection, named after it.
    const connections = settings.providers.flatMap((provider): AiConnectionSummary[] => {
      const chosen = selected?.provider === provider.id ? selected.model : undefined;
      // A provider with no listed models (a self-hosted endpoint) offers only the model already chosen for it.
      const models = provider.models.length ? provider.models : chosen ? [chosen] : [];
      const defaultModel = provider.defaultModel ?? models[0];
      if (!defaultModel) return [];
      return [{
        id: provider.id,
        provider: provider.id,
        label: aiProviderName(provider.id),
        models,
        defaultModel,
        selectedModel: chosen ?? defaultModel,
        capabilities: ["chat"],
        credential: provider.configured ? "environment" : "missing",
        consented: accepted.has(provider.id),
        removable: false,
      }];
    });
    const active = connections.find(({ id }) => id === selected?.provider);
    return {
      enabled: active !== undefined && active.credential !== "missing" && storage.get(DISABLED_KEY) === null,
      ...(selected ? { selectedConnection: selected.provider } : {}),
      connections,
      providers: connections.map(({ provider, models, defaultModel }) => ({ id: provider, models, defaultModel })),
      // The web's Assistant cannot reach the library yet, so it is given nothing to switch.
      assistant: { library: false, appState: false, suggestions: false },
    };
  }

  /** The server remembers one provider and model for the library. */
  async function choose(provider: string, model: string): Promise<void> {
    await client.mutation<null>("aiRuntime:setSettings", { provider, model });
  }

  return {
    chat: async () => { throw new Error("General chat is currently available in the desktop app."); },

    describe,

    async save(input) {
      if (input.enabled) {
        const connection = (await describe()).connections.find(({ id }) => id === input.selectedConnection);
        if (!connection) throw new BackendError("That AI provider is not set up on this server.", "LEAFLOGUE_AI_UNCONFIGURED");
        await choose(connection.provider, connection.selectedModel);
        storage.remove(DISABLED_KEY);
      } else {
        storage.set(DISABLED_KEY, "1");
      }
      return describe();
    },

    // Keys are set on the server, so only the model can change here; names and keys do not apply.
    async saveConnection(input) {
      await choose(input.provider, input.model);
      return { connectionId: input.provider, summary: await describe() };
    },

    async removeConnection() {
      throw new BackendError("Whoever runs this server sets up its AI providers.", "LEAFLOGUE_AI_UNCONFIGURED");
    },

    async acceptTerms(providerId) {
      const accepted = consented();
      accepted.add(providerId);
      storage.set(CONSENT_KEY, JSON.stringify([...accepted]));
      const summary = await describe();
      // Browser storage may refuse the write; the reader still accepted for this request.
      return { ...summary, providers: summary.providers.map((provider) => provider.id === providerId ? { ...provider, consented: true } : provider) };
    },

    async describeExplainTask(bookId, highlightId, includeNotes, choice): Promise<AiTaskDisclosure> {
      const [summary, passage, book] = await Promise.all([
        describe(),
        client.query<WirePassage | null>("browse:highlight", { highlightId, ...(everyMedium ? { medium: "any" } : {}) }),
        client.query<WireShelfBook | null>("browse:book", { bookId }),
      ]);
      if (!summary.enabled) throw new BackendError("AI features are turned off. Turn them on in Settings.", "LEAFLOGUE_AI_UNCONFIGURED");
      const provider = chosenAiConnection(summary);
      if (!provider || summary.selectedConnection === undefined) throw new BackendError("Choose an AI provider in Settings first.", "LEAFLOGUE_AI_UNCONFIGURED");
      // The server answers with the library's chosen provider and model; it cannot switch for one request.
      if (choice && (choice.connectionId !== provider.id || choice.model !== provider.selectedModel)) {
        throw new BackendError("Switching models for one question is available in the desktop app.", "LEAFLOGUE_AI_UNCONFIGURED");
      }
      if (!passage || !book || passage.bookId !== bookId) throw new BackendError("That passage is no longer in your library.", "LEAFLOGUE_NOT_FOUND");
      // The companion is given the passage and its book by ID; the notes travel in the question.
      const notes = includeNotes ? notesThatFit(passage.notes.map(({ markdown }) => markdown)) : [];
      const disclosureId = crypto.randomUUID();
      disclosures.set(disclosureId, { highlightId, providerId: provider.id, model: provider.selectedModel, notes });
      for (const stale of disclosures.keys()) {
        if (disclosures.size <= KEPT_DISCLOSURES) break;
        disclosures.delete(stale);
      }
      return {
        disclosureId,
        connectionId: provider.id,
        connectionLabel: provider.label,
        providerId: provider.provider,
        providerName: aiProviderName(provider.provider),
        model: provider.selectedModel,
        trainsOnFreeTier: FREE_TIER_TRAINING.has(provider.id),
        consented: provider.consented,
        bookTitle: passage.bookTitle,
        authors: passage.bookAuthors,
        ...(book.series ? { series: book.series } : {}),
        ...(book.seriesNumber ? { seriesNumber: book.seriesNumber } : {}),
        ...(book.publisher ? { publisher: book.publisher } : {}),
        ...(book.description ? { description: book.description } : {}),
        passage: passage.text,
        notes,
      };
    },

    async explainPassage({ requestId, disclosureId }) {
      const disclosed = disclosures.get(disclosureId);
      if (!disclosed) throw new BackendError("This explanation request has expired. Open it again.", "LEAFLOGUE_AI_INVALID");
      try {
        const result = await client.action<CompanionAnswer>("aiRuntime:companion", {
          highlightId: disclosed.highlightId,
          prompt: explainPrompt(disclosed.notes),
          history: [],
        });
        if (cancelled.has(requestId)) throw new BackendError("The explanation was cancelled.", "LEAFLOGUE_AI_CANCELLED");
        return { providerId: disclosed.providerId, model: disclosed.model, explanation: result.answer };
      } finally {
        cancelled.delete(requestId);
      }
    },

    // The request cannot be stopped once sent; its answer is set aside when it arrives.
    async cancel(requestId) {
      cancelled.add(requestId);
    },

    // A browser cannot run programs on the reader's computer; only the desktop app offers this.
    async localClaude() {
      return { state: "missing" } as const;
    },
  };
}
