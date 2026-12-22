import { CONVEX_SCHEMA_VERSION, describeRemoteProvider, validateShortcutOverrides, type RemoteProviderId, type RemoteSetupInput, type ShortcutOverrides } from "@leaflogue/contracts";
import { previewReader } from "./preview-reader";
import { AiFailure, aiProviderName, aiTrainsOnFreeTier, isLocalAiProvider, markAiFailure } from "@leaflogue/ai";
import { chosenAiConnection } from "@leaflogue/contracts";
import type { AiChoice, AiConfigurationSummary, AiConnectionInput, AssistantProgress, AssistantStep, AiConnectionSummary, AiSettingsInput, AppearanceConfiguration, AppearanceSettingsInput, Book, BookContents, BookOrganization, Collection, DailyHighlight, DashboardId, DashboardLayouts, DashboardPlacement, Highlight, HighlightListEntry, HighlightQuery, Note, ReadingStatusEvent, RemoteConfigurationSummary, SyncConflict, Tag, Thread, UpdateBookMetadata, UpdateChannelName, Work, WorkMedium } from "@leaflogue/contracts";
import { appearanceConfiguration } from "@leaflogue/appearance";
import { previewDashboards as previewCustomDashboards, previewWidgetsBridge } from "./preview-widgets";
import { previewMediaStatistics } from "./preview-statistics";

/** Sample hosts the preview shows after a save. */
const PREVIEW_REMOTE_HOSTS: Partial<Record<RemoteProviderId, string>> = { postgres: "saved.example.test", convex: "quiet-otter-123.convex.cloud" };

/**
 * An in-memory library for running the interface in a plain browser during
 * development and in the visual tests. Nothing here reaches a real library.
 */
export function installPreviewBridge(): void {
  const now = Date.now();
  // `?edge`: awkward content for layout tests — long titles, names, credits and a long pinned quote.
  // `?edge=quote` makes only the pinned quote long, to test it on its own.
  const edgeQuote = new URLSearchParams(window.location.search).has("edge");
  const edge = edgeQuote && new URLSearchParams(window.location.search).get("edge") !== "quote";
  // `?covers`: every sample work wears a cover of its own colours, drawn here so nothing is fetched.
  const sampleCovers = new URLSearchParams(window.location.search).has("covers");
  const sampleCover = (from: string, to: string) => sampleCovers
    ? { coverUrl: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="400" height="600" fill="url(#g)"/></svg>`)}` }
    : {};
  const LONG_QUOTE ="You don't let go once. That's your first mistake. You say goodbye over a lifetime. You might not have thought about her for ten years, then you'll hear a song or you'll walk past somewhere you once went together, something will come to the surface that you'd totally forgotten about. And you say another goodbye. You have to be prepared to let go and let go and let go a thousand times.";
  let previewBook: Book = {
    id: "bd809783-25e1-4d95-80a0-d03442a57d5c" as never,
    title: edge ? "Piranesi, or The House of Infinite Halls and Uncountable Statues, Its Tides and Its Clouds" : "Piranesi",
    authors: edge ? ["Susanna Clarke", "Bartholomew Montgomery-Featherstonehaugh"] : ["Susanna Clarke"],
    description: "A house of infinite rooms, tides, statues, and one careful observer.",
    status: "reading",
    archived: false,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    highlightCount: 1,
    // ?cover shows a real cover; ?cover=bright a vivid one, to check text over a bright artwork wash.
    ...(new URLSearchParams(window.location.search).get("cover") === "bright"
      ? { coverUrl: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe14d"/><stop offset="0.5" stop-color="#ff9a3c"/><stop offset="1" stop-color="#ff4f9a"/></linearGradient></defs><rect width="400" height="600" fill="url(#g)"/></svg>')}` }
      : new URLSearchParams(window.location.search).has("cover")
        ? { coverUrl: "https://covers.openlibrary.org/b/isbn/9781635575637-L.jpg" }
        : sampleCover("#2f6f8f", "#c9b27c")),
  };
  // One work of each other medium, so the shelf shows its tabs, statuses and frames.
  const previewWorks: readonly Work[] = Object.freeze([
    edge
      ? { id: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41", medium: "film", title: "Perfect Days in the Public Toilets of Shibuya, Tokyo, Told Slowly", authors: ["Wim Wenders", "Takuma Takasaki-Yamamoto"], releaseYear: 2023, status: "finished", highlightCount: 2,
        pinnedHighlightId: "2f3e4d5c-6b7a-4899-8a7b-6c5d4e3f2a1b",
        details: { durationSeconds: 7440, credits: [
          { role: "Writer", name: "Takuma Takasaki" },
          ...["Koji Yakusho", "Tokio Emoto", "Arisa Nakano", "Aoi Yamada", "Yumi Asō", "Sayuri Ishikawa"].map((name) => ({ role: "Cast", name })),
        ] } }
      : { id: "5f0c2a5e-8f0d-4a39-9d7a-2b6f3c1e9a41", medium: "film", title: "Perfect Days", authors: ["Wim Wenders"], releaseYear: 2023, status: "finished", details: {}, highlightCount: edgeQuote ? 2 : 1,
        ...(edgeQuote ? { pinnedHighlightId: "2f3e4d5c-6b7a-4899-8a7b-6c5d4e3f2a1b" } : {}) },
    { id: "0b8f5c3e-2d1a-4f6b-9c7e-5a3d2e1f0c9b", medium: "show", title: "Mushishi", authors: ["Artland"], releaseYear: 2005, status: "reading", details: {} },
    { id: "7e6d5c4b-3a29-4180-8f7e-6d5c4b3a2918", medium: "album", title: "In a Silent Way", authors: ["Miles Davis"], releaseYear: 1969, status: "finished", details: {} },
    { id: "3c2b1a09-8f7e-4d6c-a5b4-c3d2e1f0a9b8", medium: "game", title: "Outer Wilds", authors: ["Mobius Digital"], releaseYear: 2019, status: "reading", details: {} },
  ].map((work, index) => {
    const [from, to] = [["#d9a441", "#5b3a29"], ["#4f8a4b", "#1d3b2f"], ["#3b4fa8", "#b04a7a"], ["#e0703a", "#2a2f5f"]][index] ?? ["#888888", "#333333"];
    return { archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0, ...sampleCover(from!, to!), ...work } as unknown as Work;
  }));
  // One quote marked at the moment it is said, so the film's page shows a mark.
  const previewWorkQuotes: readonly Highlight[] = Object.freeze([{
    id: "1e2d3c4b-5a69-4788-9a6b-5c4d3e2f1a0b" as Highlight["id"], bookId: previewWorks[0]!.id, text: "Next time is next time. Now is now.",
    location: { version: 1, kind: "time", at: 3735, speaker: "Hirayama" }, createdAt: now, updatedAt: now, revision: 1, notes: [],
  }, ...(edgeQuote ? [{
    id: "2f3e4d5c-6b7a-4899-8a7b-6c5d4e3f2a1b" as Highlight["id"], bookId: previewWorks[0]!.id, text: LONG_QUOTE,
    location: { version: 1, kind: "time", at: 5530, speaker: "Hirayama's sister, who has come to take her daughter home" }, createdAt: now, updatedAt: now, revision: 1, notes: [],
  } satisfies Highlight] : [])]);
  let targetBook: Book = {
    id: "ad97b895-7fd8-46af-8de1-c12b1ca284af" as never,
    title: "Jonathan Strange & Mr Norrell",
    authors: ["Susanna Clarke"],
    status: "finished",
    archived: false,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    highlightCount: 0,
    ...sampleCover("#7a2e3a", "#e8d9b0"),
  };
  let previewSyncConflicts: SyncConflict[] = new URLSearchParams(window.location.search).has("sync-conflicts") ? [{
    id: "5d1f2c7e-8a44-4c1b-9e0f-3b6a2d9c7e10" as never,
    kind: "note",
    bookId: "bd809783-25e1-4d95-80a0-d03442a57d5c" as never,
    bookTitle: "Piranesi",
    preservedBody: "The tides here feel like a liturgy: the House keeps its own calendar, and he keeps it with it.",
    preservedOnThisDevice: true,
    currentBody: "The tides are his calendar.",
    passageText: "Every room of the House keeps its weather; its stairs keep count.",
      restore: "copy",
    currentRevision: 3,
    createdAt: now,
  }, {
    id: "7a0e9b3c-1d2f-4e5a-8b6c-9d0e1f2a3b4c" as never,
    kind: "highlight",
    bookId: "ad97b895-7fd8-46af-8de1-c12b1ca284af" as never,
    bookTitle: "Jonathan Strange & Mr Norrell",
    preservedBody: "Can a magician kill a man by magic? Lord Wellington asked Strange.",
    preservedOnThisDevice: false,
    restore: "copy",
    currentRevision: 5,
    createdAt: now - 60_000,
  }] : [];
  let previewContents: BookContents = {
    book: previewBook,
    highlights: [{
      id: "98da45c8-a8ea-42fc-aaae-8d75ec12dc16" as never,
      bookId: previewBook.id,
      text: "Every room of the House keeps its weather; its stairs keep count.",
      createdAt: now,
      updatedAt: now,
      revision: 1,
      notes: [{
        id: "c6f3205a-3d79-424a-a078-8aec9a66c7a1" as never,
        bookId: previewBook.id,
        highlightId: "98da45c8-a8ea-42fc-aaae-8d75ec12dc16" as never,
        markdown: "A reminder that place can be both mystery and shelter.",
        origin: "import",
        createdAt: now,
        updatedAt: now,
        revision: 1,
      }],
    }],
    standaloneNotes: [],
  };
  let previewStatusHistory: ReadingStatusEvent[] = [{
    id: "72ed4f39-f7e7-40ae-8c5b-450ce678c0e1" as never,
    bookId: previewBook.id,
    status: "reading",
    source: "reader",
    changedAt: now - 3 * 24 * 60 * 60 * 1_000,
    bookRevision: 1,
  }];
  let previewDashboards: DashboardLayouts = previewCustomDashboards(new URLSearchParams(window.location.search));
  let previewAutomaticUpdates = false;
  let previewUpdateChannel: UpdateChannelName = "stable";
  const previewConnection = (connection: Omit<AiConnectionSummary, "label" | "removable"> & Partial<Pick<AiConnectionSummary, "label" | "removable">>): AiConnectionSummary =>
    ({ label: aiProviderName(connection.provider), removable: true, ...connection });
  let previewAiConfig: AiConfigurationSummary = {
    enabled: false,
    selectedConnection: "anthropic",
    connections: [
      previewConnection({ id: "anthropic", provider: "anthropic", models: ["claude-sonnet", "claude-haiku"], defaultModel: "claude-sonnet", selectedModel: "claude-sonnet", capabilities: ["chat"], credential: "saved", consented: true }),
      previewConnection({ id: "openai", provider: "openai", models: ["gpt-standard", "gpt-mini"], defaultModel: "gpt-standard", selectedModel: "gpt-mini", capabilities: ["chat", "structured-output"], credential: "environment", consented: false }),
      previewConnection({ id: "gemini", provider: "gemini", models: ["gemini-2.5-flash", "gemini-2.5-flash-lite"], defaultModel: "gemini-2.5-flash", selectedModel: "gemini-2.5-flash", capabilities: ["chat", "structured-output"], credential: "missing", consented: false, removable: false }),
      previewConnection({ id: "claude-local", provider: "claude-local", models: ["default", "sonnet", "opus", "haiku"], defaultModel: "default", selectedModel: "default", capabilities: ["chat"], credential: "local", consented: false, removable: false }),
    ],
    providers: [
      { id: "anthropic", models: ["claude-sonnet", "claude-haiku"], defaultModel: "claude-sonnet" },
      { id: "openai", models: ["gpt-standard", "gpt-mini"], defaultModel: "gpt-standard" },
      { id: "gemini", models: ["gemini-2.5-flash", "gemini-2.5-flash-lite"], defaultModel: "gemini-2.5-flash" },
      { id: "claude-local", models: ["default", "sonnet", "opus", "haiku"], defaultModel: "default" },
    ],
    // ?ai-assistant=unasked: a reader who accepted terms before the Assistant could look things up.
    ...(new URLSearchParams(window.location.search).get("ai-assistant") === "unasked"
      ? { assistant: { library: false, appState: false, suggestions: false }, assistantUnasked: true }
      : { assistant: { library: true, appState: true, suggestions: true } }),
  };
  const updatePreviewConnection = (id: string, change: (connection: AiConnectionSummary) => AiConnectionSummary) => {
    previewAiConfig = { ...previewAiConfig, connections: previewAiConfig.connections.map((connection) => connection.id === id ? change(connection) : connection) };
  };
  // The browser preview can open in any theme: ?theme=nord&mode=light.
  const previewQuery = new URLSearchParams(window.location.search);
/** Listeners for the preview Assistant's steps as it "works". */
const chatProgress = new Set<(progress: AssistantProgress) => void>();
  let previewAppearance: AppearanceConfiguration = appearanceConfiguration({
    themeId: previewQuery.get("theme") ?? "rose-pine",
    mode: previewQuery.get("mode") === "light" ? "light" : "dark",
  });
  let previewRemoteConfig: RemoteConfigurationSummary = {
    configured: false,
  };
  let previewCollections: Collection[] = [{ id: "ba043082-c430-4ec1-a0dd-29fd80792fbd" as never, name: "Quiet wonders", description: "Books that reward close attention.", bookCount: 1, createdAt: now, updatedAt: now, revision: 1 }];
  let previewTags: Tag[] = [{ id: "a4f12f7f-ea09-45e3-a92a-d414ae8d4019" as never, name: "Revisit", color: "ochre", bookCount: 1, highlightCount: 1, createdAt: now, updatedAt: now, revision: 1 }];
  /**
   * Apply a change to the book a mutation actually names. The preview holds two
   * books, and a stub that edits whichever one it has to hand shows another
   * book wearing the edit you just made — a bug in the preview that is
   * indistinguishable from a bug in the product.
   */
  const deletedBooks = new Set<Book["id"]>();
  function changePreviewBook(id: Book["id"], change: (book: Book) => Book): Book {
    if (id === previewBook.id) {
      previewBook = change(previewBook);
      previewContents = { ...previewContents, book: previewBook };
      return previewBook;
    }
    if (id === targetBook.id) {
      targetBook = change(targetBook);
      return targetBook;
    }
    throw new Error("Book changed elsewhere or no longer exists");
  }

  let previewOrganization: BookOrganization = { bookId: previewBook.id, collectionIds: [previewCollections[0]!.id], tagIds: [previewTags[0]!.id], highlightTags: [{ highlightId: previewContents.highlights[0]!.id, tagIds: [previewTags[0]!.id] }] };
  let previewThreads: Thread[] = [{ id: "737b142b-13a4-424c-a909-55901c759eff" as never, name: "Impossible architecture", description: "Places that are larger on the inside.", passageCount: 1, createdAt: now, updatedAt: now, revision: 1 }];
  let previewMembership = [previewThreads[0]!.id];
  const previewDaily: DailyHighlight = {
    selection: { id: "582d4f52-e5cb-455f-a314-278b9253758e" as never, localDay: new Date().toISOString().slice(0, 10), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", highlightId: previewContents.highlights[0]!.id, candidateDigest: "preview", recentHighlightIds: [], selectedAt: now, updatedAt: now, revision: 1 },
    passage: { highlightId: previewContents.highlights[0]!.id, bookId: previewBook.id, bookTitle: previewBook.title, authors: previewBook.authors, text: previewContents.highlights[0]!.text, notes: previewContents.highlights[0]!.notes },
    hasAlternatives: false,
  };
  let mcpEnabled = false;
  let mcpSuggestions = false;
  let previewShortcuts: ShortcutOverrides = {};
  const mcpClient = JSON.stringify({ mcpServers: { leaflogue: { command: "/opt/leaflogue/leaflogue", args: ["--mcp"] } } }, null, 2);
  Object.defineProperty(window, "leaflogue", {
    value: Object.freeze({
      ...(["epub", "article"].includes(new URLSearchParams(window.location.search).get("reader") ?? "") ? { reader: previewReader(new URLSearchParams(window.location.search).get("reader") === "article" ? "article" : "epub") } : {}),
      system: Object.freeze({
        lookupWord: async (word: string) => ({ word: word.toLocaleLowerCase(), definitions: word.toLocaleLowerCase() === "unknownword" ? [] : [{ partOfSpeech: "noun", definition: "A place that provides protection from danger or bad weather.", synonyms: ["refuge", "protection"] }, { partOfSpeech: "verb", definition: "To provide protection or a safe place.", synonyms: ["protect"] }] }),
        describeMcp: async () => ({ enabled: mcpEnabled, suggestions: mcpSuggestions, clientConfiguration: mcpClient }),
        configureMcp: async (enabled: boolean, suggestions?: boolean) => {
          mcpEnabled = enabled; mcpSuggestions = enabled && (suggestions ?? mcpSuggestions);
          return { enabled, suggestions: mcpSuggestions, clientConfiguration: mcpClient };
        },
        listAgentSuggestions: async () => [],
        resolveAgentSuggestion: async () => undefined,
        describeShortcuts: async () => previewShortcuts,
        saveShortcuts: async (overrides: ShortcutOverrides) => { previewShortcuts = validateShortcutOverrides(overrides); return previewShortcuts; },
        getCapabilities: async () => ({
          appVersion: "0.0.0-dev",
          databaseSchemaVersion: 10,
          features: { ai: false, metadata: false, sync: true },
          persistenceAvailable: true,
          setupRequired: new URLSearchParams(window.location.search).has("setup"),
          platform: "linux" as const,
          storagePaths: {
            configFile: "/home/reader/.config/leaflogue/config.json",
            libraryFile: "/home/reader/.local/share/leaflogue/library.sqlite",
            cacheDirectory: "/home/reader/.cache/leaflogue",
            stateDirectory: "/home/reader/.local/state/leaflogue",
          },
        }),
        completeSetup: async () => ({
          ...(await window.leaflogue.system.getCapabilities()),
          setupRequired: false,
        }),
        openExternal: async (url: string) => window.confirm(`Open this link in your browser?\n${url}`),
      }),
      ...(new URLSearchParams(window.location.search).has("capture") ? {
        catalog: { search: async () => ({ items: [], source: "google-books" as const }) },
        articles: {
          preview: async (url: string) => ({ token: "preview", url, title: "A captured article", author: "A Writer", excerpt: "A short synthetic article for visual review.", paragraphs: 2, existing: false }),
          save: async () => previewBook,
          cancel: async () => undefined,
        },
      } : {}),
      // ?publishing: a host with public pages, so passages offer Publish and its embed options.
      ...(new URLSearchParams(window.location.search).has("publishing") ? {
        publishing: (() => {
          const published = new Map<string, { publicId: string; noteIds: readonly string[] }>();
          return {
            passageUrl: (publicId: string) => `https://example.org/p/${publicId}`,
            embedUrl: (publicId: string) => `https://example.org/embed/${publicId}`,
            settings: async (highlightId: string) => {
              const entry = published.get(highlightId);
              return entry ? { ...entry, active: true, needsReview: false } : null;
            },
            publish: async ({ highlightId, noteIds }: { highlightId: string; noteIds: readonly string[] }) => {
              const publicId = published.get(highlightId)?.publicId ?? "preview-passage";
              published.set(highlightId, { publicId, noteIds });
              return { publicId };
            },
            withdraw: async (publicId: string) => {
              for (const [key, entry] of published) if (entry.publicId === publicId) published.delete(key);
            },
          };
        })(),
      } : {}),
      library: Object.freeze({
        findDuplicates: async () => ({ books: [], passages: [] }),
        listBooks: async (options?: { includeArchived?: boolean }) => [previewBook, targetBook].filter((book) => !deletedBooks.has(book.id) && (options?.includeArchived || !book.archived)),
        createBook: async (input: { title: string; authors?: readonly string[]; isbn13?: string }) => ({
          id: crypto.randomUUID() as never,
          title: input.title.trim(),
          authors: input.authors ?? [],
          ...(input.isbn13 ? { isbn13: input.isbn13 } : {}),
          status: "unread" as const,
          archived: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          revision: 1,
          highlightCount: 0,
        }),
        updateBookMetadata: async (input: UpdateBookMetadata) => changePreviewBook(input.id, (book) => ({
          // Metadata is replaced wholesale, so an omitted optional field is
          // cleared. Reading state is not metadata and survives the edit.
          id: book.id, status: book.status, archived: book.archived, createdAt: book.createdAt,
          highlightCount: book.highlightCount,
          ...(book.completedOn ? { completedOn: book.completedOn } : {}),
          title: input.title, authors: input.authors,
          ...(input.description ? { description: input.description } : {}),
          ...(input.publisher ? { publisher: input.publisher } : {}),
          ...(input.series ? { series: input.series } : {}),
          ...(input.seriesNumber ? { seriesNumber: input.seriesNumber } : {}),
          ...(input.language ? { language: input.language } : {}),
          ...(input.isbn13 ? { isbn13: input.isbn13 } : {}),
          ...(input.coverUrl ? { coverUrl: input.coverUrl } : {}),
          revision: input.expectedRevision + 1,
          updatedAt: Date.now(),
        })),
        getMetadataSource: async (id: Book["id"]) => id === previewBook.id
          ? { sourceName: "Kobo Clara", lastSeenAt: now, values: { title: "Piranesi", authors: ["Susanna Clarke"], publisher: "Bloomsbury" } }
          : undefined,
        getBookContents: async (id: Book["id"]) => deletedBooks.has(id) ? undefined : id === previewBook.id ? previewContents : id === targetBook.id ? { book: targetBook, highlights: [], standaloneNotes: [] } : undefined,
        listHighlights: async (query: HighlightQuery) => {
          const work = previewWorks.find(({ id }) => id === query.bookId);
          if (work) {
            const entries = previewWorkQuotes.filter(({ bookId }) => bookId === work.id)
              .map((quote) => ({ ...quote, bookTitle: work.title, authors: work.authors, medium: work.medium, imported: false, tagIds: [] }));
            return { entries, hasMore: false };
          }
          const needle = query.search?.toLocaleLowerCase() ?? "";
          const wanted = (medium: WorkMedium) => query.bookId !== undefined || query.medium === "any" || (query.medium ?? "book") === medium;
          const workEntries: HighlightListEntry[] = previewWorks.filter((work) => !query.bookId && wanted(work.medium)).flatMap((work) =>
            previewWorkQuotes.filter(({ bookId }) => bookId === work.id)
              .map((quote) => ({ ...quote, bookTitle: work.title, authors: work.authors, medium: work.medium, imported: false, tagIds: [] })));
          const entries = [previewContents]
            .filter(({ book }) => !book.archived && (!query.bookId || query.bookId === book.id) && wanted("book"))
            .flatMap(({ book, highlights }): HighlightListEntry[] => highlights.map((highlight) => ({
              ...highlight,
              bookTitle: book.title,
              authors: book.authors,
              imported: highlight.notes.some(({ origin }) => origin === "import"),
              tagIds: previewOrganization.highlightTags.find((entry) => entry.highlightId === highlight.id)?.tagIds ?? [],
            })))
            .concat(workEntries)
            .filter((entry) => !needle || entry.text.toLocaleLowerCase().includes(needle) || entry.notes.some(({ markdown }) => markdown.toLocaleLowerCase().includes(needle)))
            .filter((entry) => !query.source || entry.imported === (query.source === "imported"))
            .filter((entry) => !query.notes || (entry.notes.length > 0) === (query.notes === "with"))
            .filter((entry) => !query.tagId || entry.tagIds.includes(query.tagId))
            .sort((left, right) => {
              if (query.sort !== "relevance" || !needle) return 0;
              const rank = (entry: typeof left) => {
                const text = entry.text.toLocaleLowerCase();
                if (text === needle) return 0;
                if (text.startsWith(needle)) return 1;
                if (text.includes(needle)) return 2;
                if (entry.notes.some(({ markdown }) => markdown.toLocaleLowerCase() === needle)) return 3;
                if (entry.notes.some(({ markdown }) => markdown.toLocaleLowerCase().startsWith(needle))) return 4;
                return 5;
              };
              return rank(left) - rank(right) || right.updatedAt - left.updatedAt || right.id.localeCompare(left.id);
            });
          const offset = query.offset ?? 0;
          const limit = query.limit ?? 20;
          return { entries: entries.slice(offset, offset + limit), hasMore: entries.length > offset + limit };
        },
        createHighlight: async (input: { bookId: Book["id"]; text: string; colour?: Highlight["colour"]; sourceLocation?: string; noteMarkdown?: string }) => {
          const highlightId = crypto.randomUUID() as Highlight["id"];
          const note = input.noteMarkdown ? {
            id: crypto.randomUUID() as never,
            bookId: input.bookId,
            highlightId,
            markdown: input.noteMarkdown.trim(),
            origin: "reader" as const,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            revision: 1,
          } : undefined;
          const highlight = {
            id: highlightId,
            bookId: input.bookId,
            text: input.text.trim(),
            ...(input.colour ? { colour: input.colour } : {}),
            ...(input.sourceLocation ? { sourceLocation: input.sourceLocation.trim() } : {}),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            revision: 1,
            notes: note ? [note] : [],
          } satisfies Highlight;
          previewContents = { ...previewContents, book: { ...previewContents.book, highlightCount: previewContents.book.highlightCount + 1 }, highlights: [...previewContents.highlights, highlight] };
          return highlight;
        },
        updateHighlight: async (input: { id: Highlight["id"]; bookId: Book["id"]; text: string; sourceLocation?: string; expectedRevision: number }) => {
          const current = previewContents.highlights.find((highlight) => highlight.id === input.id)!;
          const updated = { ...current, text: input.text.trim(), ...(input.sourceLocation ? { sourceLocation: input.sourceLocation.trim() } : {}), updatedAt: Date.now(), revision: current.revision + 1 } satisfies Highlight;
          previewContents = { ...previewContents, highlights: previewContents.highlights.map((highlight) => highlight.id === input.id ? updated : highlight) };
          return updated;
        },
        createNote: async (input: { bookId: Book["id"]; highlightId?: Highlight["id"]; markdown: string; origin?: "reader" | "ai" }) => {
          const note = { id: crypto.randomUUID() as never, bookId: input.bookId, ...(input.highlightId ? { highlightId: input.highlightId } : {}), markdown: input.markdown.trim(), origin: input.origin ?? "reader", createdAt: Date.now(), updatedAt: Date.now(), revision: 1 } satisfies Note;
          previewContents = input.highlightId
            ? { ...previewContents, highlights: previewContents.highlights.map((highlight) => highlight.id === input.highlightId ? { ...highlight, notes: [...highlight.notes, note] } : highlight) }
            : { ...previewContents, standaloneNotes: [...previewContents.standaloneNotes, note] };
          return note;
        },
        updateNote: async (input: { id: Note["id"]; bookId: Book["id"]; markdown: string; expectedRevision: number }) => {
          let updated: Note | undefined;
          const replace = (note: Note) => note.id === input.id ? (updated = { ...note, markdown: input.markdown.trim(), origin: "reader", updatedAt: Date.now(), revision: note.revision + 1 }) : note;
          previewContents = { ...previewContents, highlights: previewContents.highlights.map((highlight) => ({ ...highlight, notes: highlight.notes.map(replace) })), standaloneNotes: previewContents.standaloneNotes.map(replace) };
          if (!updated) throw new Error("Note missing");
          return updated;
        },
        deleteHighlight: async (input: { id: Highlight["id"]; bookId: Book["id"]; expectedRevision: number }) => {
          const removed = previewContents.highlights.find((highlight) => highlight.id === input.id);
          previewContents = { ...previewContents, highlights: previewContents.highlights.filter((highlight) => highlight.id !== input.id) };
          return { bookId: input.bookId, bookRevision: previewBook.revision, revision: input.expectedRevision + 1, notesDeleted: removed?.notes.length ?? 0 };
        },
        deleteNote: async (input: { id: Note["id"]; bookId: Book["id"]; expectedRevision: number }) => {
          previewContents = {
            ...previewContents,
            highlights: previewContents.highlights.map((highlight) => ({ ...highlight, notes: highlight.notes.filter((note) => note.id !== input.id) })),
            standaloneNotes: previewContents.standaloneNotes.filter((note) => note.id !== input.id),
          };
          return { bookId: input.bookId, bookRevision: previewBook.revision, revision: input.expectedRevision + 1, notesDeleted: 1 };
        },
        getHighlightSource: async (bookId: Book["id"], highlightId: Highlight["id"]) => {
          const highlight = previewContents.highlights.find((entry) => entry.id === highlightId && entry.bookId === bookId);
          if (!highlight) return undefined;
          return {
            disclosureId: crypto.randomUUID(),
            sourceName: "Kobo Clara",
            text: "Every Room of the House keeps its weather; its stairs keep count.",
            location: "Part 1",
            note: "Imported from the current Kobo library.",
            differs: true,
            resetToken: "a".repeat(64),
          };
        },
        resetHighlightToSource: async (input: { id: Highlight["id"]; bookId: Book["id"]; expectedRevision: number }) => {
          const current = previewContents.highlights.find((highlight) => highlight.id === input.id && highlight.bookId === input.bookId);
          if (!current || current.revision !== input.expectedRevision) throw new Error("Passage changed elsewhere");
          const importedNote = current.notes.find(({ origin }) => origin === "import");
          const updated = {
            ...current,
            text: "Every Room of the House keeps its weather; its stairs keep count.",
            sourceLocation: "Part 1",
            notes: importedNote ? current.notes.map((note) => note.id === importedNote.id
              ? { ...note, markdown: "Imported from the current Kobo library.", updatedAt: Date.now(), revision: note.revision + 1 }
              : note) : current.notes,
            updatedAt: Date.now(),
            revision: current.revision + 1,
          } satisfies Highlight;
          previewContents = { ...previewContents, highlights: previewContents.highlights.map((highlight) => highlight.id === input.id ? updated : highlight) };
          return updated;
        },
        deleteBook: async (input: { id: Book["id"]; expectedRevision: number }) => {
          const book = [previewBook, targetBook].find(({ id }) => id === input.id);
          if (!book || !book.archived || book.revision !== input.expectedRevision || deletedBooks.has(input.id)) throw new Error("Only an unchanged archived item can be deleted");
          deletedBooks.add(input.id);
        },
        setBookArchived: async (input: { id: Book["id"]; archived: boolean; expectedRevision: number }) => {
          const updatedAt = Date.now();
          const changed = changePreviewBook(input.id, (book) => ({ ...book, archived: input.archived, revision: book.revision + 1, updatedAt }));
          return { bookId: input.id, archived: input.archived, revision: changed.revision, updatedAt };
        },
        listReadingStatusHistory: async (id: Book["id"]) => ({
          events: id === previewBook.id ? [...previewStatusHistory].reverse() : [],
          hasMore: false,
        }),
        setBookReadingStatus: async (input: { id: Book["id"]; status: Book["status"]; expectedRevision: number }) => {
          if (input.id !== previewBook.id || previewBook.archived || input.expectedRevision !== previewBook.revision) {
            throw new Error("Book changed elsewhere or no longer exists");
          }
          if (input.status === previewBook.status) return { changed: false, book: previewBook };
          const changedAt = Date.now();
          const completedOn = input.status === "finished" ? new Date(changedAt).toISOString().slice(0, 10) : undefined;
          previewBook = { ...previewBook, status: input.status, ...(completedOn ? { completedOn } : { completedOn: undefined }), revision: previewBook.revision + 1, updatedAt: changedAt };
          previewContents = { ...previewContents, book: previewBook };
          const event = { id: crypto.randomUUID() as never, bookId: input.id, status: input.status, source: "reader" as const, changedAt, ...(completedOn ? { completedOn } : {}), bookRevision: previewBook.revision } satisfies ReadingStatusEvent;
          previewStatusHistory = [...previewStatusHistory, event];
          return { changed: true, book: previewBook, event };
        },
        setBookCompletionDate: async (input: { id: Book["id"]; completedOn?: string; expectedRevision: number }) => {
          if (input.id !== previewBook.id || previewBook.archived || previewBook.status !== "finished" || input.expectedRevision !== previewBook.revision) {
            throw new Error("Book changed elsewhere or is not finished");
          }
          if (input.completedOn === previewBook.completedOn) return previewBook;
          previewBook = { ...previewBook, completedOn: input.completedOn, revision: previewBook.revision + 1, updatedAt: Date.now() };
          previewContents = { ...previewContents, book: previewBook };
          return previewBook;
        },
        mergeBooks: async (input: { sourceBookId: Book["id"]; targetBookId: Book["id"]; expectedSourceRevision: number; expectedTargetRevision: number }) => {
          const updatedAt = Date.now();
          previewBook = { ...previewBook, archived: true, revision: previewBook.revision + 1, updatedAt };
          targetBook = { ...targetBook, highlightCount: targetBook.highlightCount + previewContents.highlights.length, revision: targetBook.revision + 1, updatedAt };
          previewContents = { ...previewContents, book: previewBook };
          return { sourceBookId: input.sourceBookId, targetBookId: input.targetBookId, highlightsMoved: previewContents.highlights.length, notesMoved: previewContents.standaloneNotes.length + previewContents.highlights.reduce((total, highlight) => total + highlight.notes.length, 0), sourceRevision: previewBook.revision, targetRevision: targetBook.revision };
        },
      }),
      covers: Object.freeze({
        resolve: async (sourceUrl: string) => ({ url: sourceUrl, accent: "rgb(235 111 146)" }),
        cancel: async () => undefined,
      }),
      organization: Object.freeze({
        listCollections: async () => previewCollections,
        listTags: async () => previewTags,
        getBook: async (id: Book["id"]) => id === previewBook.id ? previewOrganization : { bookId: id, collectionIds: [], tagIds: [], highlightTags: [] },
        createCollection: async (input: { name: string; description?: string }) => {
          const item = { id: crypto.randomUUID() as never, name: input.name.trim(), ...(input.description ? { description: input.description.trim() } : {}), bookCount: 0, createdAt: Date.now(), updatedAt: Date.now(), revision: 1 } satisfies Collection;
          previewCollections = [...previewCollections, item];
          return item;
        },
        updateCollection: async (input: { id: Collection["id"]; name: string; description?: string }) => {
          const current = previewCollections.find((item) => item.id === input.id)!;
          const item = { ...current, name: input.name.trim(), ...(input.description ? { description: input.description.trim() } : {}), updatedAt: Date.now(), revision: current.revision + 1 } satisfies Collection;
          previewCollections = previewCollections.map((candidate) => candidate.id === item.id ? item : candidate);
          return item;
        },
        deleteCollection: async (input: { id: Collection["id"] }) => { previewCollections = previewCollections.filter((item) => item.id !== input.id); },
        createTag: async (input: { name: string; color?: string }) => {
          const item = { id: crypto.randomUUID() as never, name: input.name.trim(), ...(input.color ? { color: input.color.trim() } : {}), bookCount: 0, highlightCount: 0, createdAt: Date.now(), updatedAt: Date.now(), revision: 1 } satisfies Tag;
          previewTags = [...previewTags, item];
          return item;
        },
        updateTag: async (input: { id: Tag["id"]; name: string; color?: string }) => {
          const current = previewTags.find((item) => item.id === input.id)!;
          const item = { ...current, name: input.name.trim(), ...(input.color ? { color: input.color.trim() } : {}), updatedAt: Date.now(), revision: current.revision + 1 } satisfies Tag;
          previewTags = previewTags.map((candidate) => candidate.id === item.id ? item : candidate);
          return item;
        },
        deleteTag: async (input: { id: Tag["id"] }) => { previewTags = previewTags.filter((item) => item.id !== input.id); },
        setBookCollection: async (input: { bookId: Book["id"]; collectionId: Collection["id"]; included: boolean }) => previewOrganization = { ...previewOrganization, collectionIds: input.included ? [...new Set([...previewOrganization.collectionIds, input.collectionId])] : previewOrganization.collectionIds.filter((id) => id !== input.collectionId) },
        setBookTag: async (input: { bookId: Book["id"]; tagId: Tag["id"]; included: boolean }) => previewOrganization = { ...previewOrganization, tagIds: input.included ? [...new Set([...previewOrganization.tagIds, input.tagId])] : previewOrganization.tagIds.filter((id) => id !== input.tagId) },
        setHighlightTag: async (input: { highlightId: Highlight["id"]; tagId: Tag["id"]; included: boolean }) => {
          const current = previewOrganization.highlightTags.find((entry) => entry.highlightId === input.highlightId)?.tagIds ?? [];
          const tagIds = input.included ? [...new Set([...current, input.tagId])] : current.filter((id) => id !== input.tagId);
          previewOrganization = { ...previewOrganization, highlightTags: [...previewOrganization.highlightTags.filter((entry) => entry.highlightId !== input.highlightId), { highlightId: input.highlightId, tagIds }] };
          return previewOrganization;
        },
      }),
      threads: Object.freeze({
        list: async () => previewThreads,
        get: async (id: Thread["id"]) => {
          const thread = previewThreads.find((item) => item.id === id);
          const kept = previewMembership.includes(id) ? [{ highlightId: previewContents.highlights[0]!.id, bookId: previewBook.id, bookTitle: previewBook.title, authors: previewBook.authors, text: previewContents.highlights[0]!.text, notes: previewContents.highlights[0]!.notes, addedAt: now }] : [];
          // ?thread-works=1: the thread also gathers quotes from a second book.
          const more = previewQuery.get("thread-works") === "1" ? ["Can a magician kill a man by magic? Lord Wellington asked Strange.", "I would rather be a magician than anything."].map((text, index) => ({
            highlightId: `7a0e9b3c-1d2f-4e5a-8b6c-9d0e1f2a3b5${index}` as never, bookId: "ad97b895-7fd8-46af-8de1-c12b1ca284af" as never, bookTitle: "Jonathan Strange & Mr Norrell", authors: ["Susanna Clarke"], text, notes: [], addedAt: now - index,
          })) : [];
          return thread ? { thread, passages: [...kept, ...more] } : undefined;
        },
        getHighlightMembership: async () => previewMembership,
        create: async (input: { name: string; description?: string }) => {
          const thread = {
          id: crypto.randomUUID() as never,
          name: input.name.trim(),
          ...(input.description ? { description: input.description.trim() } : {}),
          passageCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          revision: 1,
          } satisfies Thread;
          previewThreads = [...previewThreads, thread];
          return thread;
        },
        update: async (input: { id: never; name: string; description?: string; expectedRevision: number }) => ({
          id: input.id,
          name: input.name.trim(),
          ...(input.description ? { description: input.description.trim() } : {}),
          passageCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          revision: input.expectedRevision + 1,
        }),
        delete: async (input: { id: Thread["id"] }) => { previewThreads = previewThreads.filter((thread) => thread.id !== input.id); },
        setHighlightMembership: async (input: { bookId: never; highlightId: never; threadIds: readonly never[]; expectedHighlightRevision: number }) => {
          previewMembership = [...input.threadIds];
          return {
          changed: true,
          bookId: input.bookId,
          highlightId: input.highlightId,
          highlightRevision: input.expectedHighlightRevision + 1,
          threadIds: input.threadIds,
          };
        },
      }),
      daily: Object.freeze({
        get: async () => previewDaily,
        ensure: async () => previewDaily,
      }),
      imports: Object.freeze({
        // ?reader shows a plugged-in Kobo, as the import page and the palette offer it.
        listReaders: async () => previewQuery.has("reader") ? [{ id: "a".repeat(32), kind: "kobo" as const, label: "KOBOeReader" }] : [],
        chooseReader: async () => undefined,
        chooseFolder: async () => undefined,
        onReadersChanged: () => () => undefined,
        listApprovals: async () => [],
        approveReader: async () => { throw new Error("The preview can't approve readers"); },
        removeApproval: async () => undefined,
        chooseFile: async () => ({
          token: crypto.randomUUID(),
          fileName: "KoboReader.sqlite",
          provider: "kobo" as const,
          sourceProfiles: [{
            id: "918eb58a-f9c1-4e4a-8d93-a773087c2674",
            provider: "kobo" as const,
            name: "Kobo Clara",
            lastImportedAt: Date.now() - 86_400_000,
          }],
          newSourceId: "9b3b2cca-0e42-4423-ae4e-c1318247095c",
          suggestedSourceId: "918eb58a-f9c1-4e4a-8d93-a773087c2674",
          suggestedSourceName: "Kobo — KoboReader",
          preview: {
            document: {
              formatVersion: 1 as const,
              books: [{ providerRecordId: "preview-book", title: "Piranesi", authors: ["Susanna Clarke"] }],
              annotations: [{ providerRecordId: "preview-highlight", bookProviderRecordId: "preview-book", text: "Every room of the House keeps its weather." }],
            },
            warnings: [],
          },
        }),
        commit: async () => ({
          booksCreated: 0,
          booksReused: 0,
          highlightsCreated: 0,
          annotationsUpdated: 0,
          notesCreated: 0,
          conflictsCreated: 1,
        }),
        listConflicts: async () => [{
          id: "78f05c4d-699a-4aeb-b9c1-8e7e753e40a4" as never,
          sourceName: "Kobo Clara",
          bookTitle: "Piranesi",
          kind: "highlight" as const,
          base: { providerRecordId: "highlight", bookProviderRecordId: "book", text: "Every room of the House keeps its weather.", location: "Entry 7" },
          local: { providerRecordId: "highlight", bookProviderRecordId: "book", text: "Every Room of the House keeps its weather; its stairs keep count.", location: "Entry 7", note: "Keep this wording." },
          incoming: { providerRecordId: "highlight", bookProviderRecordId: "book", text: "Every room of the House forgets nothing.", location: "Entry 8" },
          createdAt: Date.now(),
        }],
        resolveConflict: async () => undefined,
      }),
      sync: Object.freeze({
        // Opt in with ?sync-conflicts so the committed visual baselines keep a quiet bell.
        listConflicts: async () => ({ conflicts: previewSyncConflicts, total: previewSyncConflicts.length }),
        resolveConflict: async (input: { readonly id: string }) => {
          previewSyncConflicts = previewSyncConflicts.filter((conflict) => conflict.id !== input.id);
        },
        run: async () => ({ status: "complete" as const, bootstrapped: 0, pushed: 2, superseded: 0, pulled: 1 }),
        // No provider in the preview, so the header keeps its local-only state.
        status: async () => ({ state: "off" as const }),
        onStatus: () => () => undefined,
      }),
      exports: Object.freeze({
        create: async () => ({ fileName: "Leaflogue-library-preview.json", booksExported: 2, worksExported: 1, highlightsExported: 1, notesExported: 1 }),
        createMarkdown: async () => ({ folderName: "Leaflogue Markdown preview", booksExported: 2, worksExported: 1, highlightsExported: 1, notesExported: 1 }),
      }),
      backups: Object.freeze({
        create: async () => ({ fileName: "Leaflogue-backup.sqlite" }),
        restore: async () => ({
          fileName: "Leaflogue-backup.sqlite",
          booksRestored: 1,
          databaseSchemaVersion: 3,
        }),
      }),
      // The preview's one book, beside one sample work of each other medium.
      works: Object.freeze({
        list: async (query?: { medium?: string }) => ({
          items: [{ ...previewBook, medium: "book", details: {} }, ...previewWorks].filter((work) => !query?.medium || work.medium === query.medium),
          hasMore: false,
        }),
        // `?edge` pins the book's quote too, so its page lays out a pinned quote beside the split reader.
        get: async (id: string) => id === previewBook.id ? { ...previewBook, medium: "book", details: {}, ...(edgeQuote && previewContents.highlights[0] ? { pinnedHighlightId: previewContents.highlights[0].id } : {}) } : previewWorks.find((work) => work.id === id)
          ?? (id === targetBook.id && !deletedBooks.has(targetBook.id) ? { ...targetBook, medium: "book", details: {} } : undefined),
        getContents: async (id: string) => {
          if (id === previewBook.id) return { ...previewContents, work: { ...previewBook, medium: "book", details: {} } };
          const work = previewWorks.find((candidate) => candidate.id === id);
          return work ? { work, highlights: previewWorkQuotes.filter(({ bookId }) => bookId === work.id), standaloneNotes: [] } : undefined;
        },
        create: async () => { throw new Error("The preview cannot add works"); },
        updateMetadata: async () => { throw new Error("The preview cannot edit works"); },
        setStatus: async () => { throw new Error("The preview cannot change a status"); },
        pinQuote: async () => { throw new Error("The preview cannot pin a quote"); },
        previewMediumChange: async () => { throw new Error("The preview cannot change a medium"); },
        changeMedium: async () => { throw new Error("The preview cannot change a medium"); },
        listLinks: async () => ({ items: [], hasMore: false }),
        listContained: async () => [],
        createLink: async () => { throw new Error("The preview cannot link works"); },
        createContained: async () => { throw new Error("The preview cannot add episodes"); },
        updateLink: async () => { throw new Error("The preview cannot link works"); },
        deleteLink: async () => { throw new Error("The preview cannot link works"); },
        // Every medium, as a new library starts.
        getDailyMedia: async () => ({ media: ["book", "film", "show", "episode", "album", "recording", "game"], revision: 0 }),
        setDailyMedia: async () => { throw new Error("The preview cannot change daily media"); },
      }),
      remote: Object.freeze({
        google: async () => false,
        describe: async () => previewRemoteConfig,
        save: async (input: RemoteSetupInput) => {
          const { detail, syncKey } = describeRemoteProvider(input.provider);
          const host = PREVIEW_REMOTE_HOSTS[input.provider] ?? `${input.provider}.example.test`;
          const keptKey = previewRemoteConfig.provider === input.provider && previewRemoteConfig.syncKeySaved === true;
          previewRemoteConfig = {
            configured: true, provider: input.provider, source: "config", host, transport: "tls",
            [detail.summaryField]: detail.summaryField === "database" ? "leaflogue" : host.split(".")[0],
            ...(syncKey ? { syncKeySaved: Boolean("syncKey" in input && input.syncKey) || keptKey } : {}),
          };
          return previewRemoteConfig;
        },
        check: async () => previewRemoteConfig.configured ? ({
          ...previewRemoteConfig,
          reachable: true,
          // A provider whose own tools create the schema is ready once reachable.
          ...(previewRemoteConfig.provider && !describeRemoteProvider(previewRemoteConfig.provider).initialize
            ? { initialized: true, schemaVersion: CONVEX_SCHEMA_VERSION } : { initialized: false }),
        }) : ({ configured: false, reachable: false, initialized: false, problem: "Save a connection before checking it." }),
        initialize: async () => ({
          ...previewRemoteConfig,
          reachable: true,
          initialized: true,
          schemaVersion: 1,
        }),
      }),
      ai: Object.freeze({
        chat: async (request: { readonly requestId: string }) => {
          // ?ai-steps=1: the Assistant looks things up first, step by step, as a library-reading answer does.
          // ?ai-thoughts=1 adds the model's thoughts between its look-ups.
          const thoughts = previewQuery.get("ai-thoughts") === "1";
          const thought = (text: string): AssistantStep[] => thoughts ? [{ kind: "thought", text, at: Date.now() }] : [];
          const steps: AssistantStep[] = previewQuery.get("ai-steps") === "1" || thoughts ? [
            ...thought("**Finding the book**\n\nThe reader is asking about a quote about gods. I'll check what they have open, then find the book."),
            { tool: "get_app_state", title: "Checked what you have open", at: Date.now() },
            { tool: "list_works", title: "Searched your books for “the gate of the feral gods”", at: Date.now() },
            ...thought("The Gate of the Feral Gods is in the library. Searching its saved quotes for “gods” should find the passage."),
            { tool: "get_work", title: "Read about The Gate of the Feral Gods", at: Date.now() },
            { tool: "search_passages", title: "Searched quotes in The Gate of the Feral Gods for “gods”", at: Date.now() },
            ...thought("One quote matches closely. I'll quote it and link it to the reader."),
          ] : [];
          const pause = Number(previewQuery.get("ai-step-ms") ?? 350);
          for (let index = 0; index < steps.length; index++) {
            await new Promise(resolve => setTimeout(resolve, pause));
            for (const listener of chatProgress) listener({ requestId: request.requestId, steps: steps.slice(0, index + 1) });
          }
          await new Promise(resolve => setTimeout(resolve, steps.length ? pause : 300));
          if (steps.length) {
            return { providerId: "anthropic", model: "preview", saveable: false, steps,
              explanation: `You have two quotes about the gods in **The Gate of the Feral Gods**.\n\n> “The gods are not kind, but they are just; they keep the ledger we forget.”\n>\n> — [The Gate of the Feral Gods · Matt Dinniman](leaflogue://quote/${previewBook.id}/98da45c8-a8ea-42fc-aaae-8d75ec12dc16?reader)\n\n> “Even a god can be talked out of a bad bargain, if you bring snacks.”\n>\n> — The Gate of the Feral Gods · Matt Dinniman · chapter 12\n\nNeither has a note yet.` };
          }
          // ?ai-cards=1: the reply names works and a thread on lines of their own, which show as cards.
          if (previewQuery.get("ai-cards") === "1") {
            const card = (kind: string, id: string, title: string) => `[${title}](leaflogue://${kind}/${id})`;
            const [film, album, game] = previewWorks;
            const [, show, , wilds] = previewWorks;
            // Statistics are drawn from the preview's own figures; picks are works it holds, each with a reason.
            return { providerId: "anthropic", model: "preview", saveable: false,
              explanation: `This is the one you asked about:\n\n${card("work", previewBook.id, previewBook.title)}\n\nA line you kept from it:\n\n> ${previewContents.highlights[0]!.text}\n>\n> — [${previewBook.title} · ${previewBook.authors.join(", ")}](leaflogue://quote/${previewBook.id}/${previewContents.highlights[0]!.id})\n\nBoth of its author's books:\n\n${card("work", previewBook.id, previewBook.title)}\n${card("work", targetBook.id, targetBook.title)}\n\nAnd what you finished lately, across media:\n\n${[film, album, game].map((work) => card("work", work!.id, work!.title)).join("\n")}\n\nIts quotes sit in a thread:\n\n${card("thread", previewThreads[0]!.id, previewThreads[0]!.name)}\n\nEverything you've kept so far:\n\n[Statistics](leaflogue://stats/all)\n\nTwo you haven't finished that fit the same mood:\n\n${card("work", show!.id, show!.title)} — Quiet episodes about small living things, one a night.\n${card("work", wilds!.id, wilds!.title)} — A solar system that rewards *noticing* more than winning.` };
          }
          // ?ai-proposals=1: the reply suggests changes for the reader to confirm.
          const proposals = previewQuery.get("ai-proposals") === "1" ? [
            { id: "proposal-1", proposal: { kind: "keep_quote" as const, workId: previewBook.id, workTitle: previewBook.title, text: "The Beauty of the House is immeasurable; its Kindness infinite.", reflection: "You keep returning to how the House provides; this line is the plainest statement of that trust, and worth setting beside the tides passage." } },
            { id: "proposal-2", proposal: { kind: "set_status" as const, workId: previewBook.id, workTitle: previewBook.title, medium: "book" as const, status: "finished" as const } },
          ] : undefined;
          return { providerId: "anthropic", model: "preview", explanation: proposals ? "Here are two things you could do with **Piranesi**." : "A **preview reply**. This conversation contains only your messages.", saveable: false, ...(proposals ? { proposals } : {}) };
        },
        onChatProgress: (listener: (progress: AssistantProgress) => void) => {
          chatProgress.add(listener);
          return () => { chatProgress.delete(listener); };
        },
        saveAssistantAccess: async (assistant: AiConfigurationSummary["assistant"]) => {
          const next: { -readonly [K in keyof AiConfigurationSummary]: AiConfigurationSummary[K] } = { ...previewAiConfig, assistant };
          delete next.assistantUnasked;
          previewAiConfig = next;
          return previewAiConfig;
        },
        describe: async () => previewAiConfig,
        acceptTerms: async (connectionId: string) => {
          updatePreviewConnection(connectionId, (connection) => ({ ...connection, consented: true }));
          return previewAiConfig;
        },
        describeExplainTask: async (_bookId: never, highlightId: never, includeNotes: boolean, choice?: AiChoice) => {
          const passage = previewContents.highlights.find(({ id }) => id === highlightId);
          const connection = chosenAiConnection(previewAiConfig, choice?.connectionId)!;
          return {
            connectionId: connection.id,
            connectionLabel: connection.label,
            providerId: connection.provider,
            providerName: aiProviderName(connection.provider),
            model: choice?.model ?? connection.selectedModel,
            trainsOnFreeTier: aiTrainsOnFreeTier(connection.provider),
            consented: connection.consented,
            bookTitle: previewBook.title,
            authors: previewBook.authors,
            ...(previewBook.description ? { description: previewBook.description } : {}),
            passage: passage?.text ?? "",
            notes: includeNotes ? (passage?.notes ?? []).map(({ markdown }) => markdown) : [],
          };
        },
        explainPassage: async () => {
          await new Promise((resolve) => setTimeout(resolve, 600));
          if (previewQuery.get("ai-error") === "expired") throw markAiFailure(new AiFailure("signed-out", "Claude subscription could not answer: Failed to authenticate: this login reached its time limit and cannot be renewed."));
          return {
            providerId: "anthropic",
            model: "claude-sonnet",
            explanation: "The narrator treats the House as a **living presence**, not merely a setting. Its vastness matters because every room asks for care and attention.\n\nThe passage also turns observation into a kind of friendship. The tides and statues are not clues to solve and discard; they are things the narrator learns to live alongside. That patient attention makes the House feel less like a maze and more like a home.\n\nEven so, the warmth is uneasy. A place that provides shelter can also limit what its inhabitant knows about the world beyond it. The passage invites the reader to hold both feelings at once: gratitude for the House and curiosity about what it may conceal.",
          };
        },
        cancel: async () => undefined,
        save: async (input: AiSettingsInput) => {
          previewAiConfig = { ...previewAiConfig, enabled: input.enabled, selectedConnection: input.selectedConnection };
          return previewAiConfig;
        },
        saveConnection: async (input: AiConnectionInput) => {
          const connectionId = input.id ?? `${input.provider}-${previewAiConfig.connections.length}`;
          const option = previewAiConfig.providers.find(({ id }) => id === input.provider)!;
          const existing = previewAiConfig.connections.find(({ id }) => id === connectionId);
          const saved: { -readonly [K in keyof AiConnectionSummary]: AiConnectionSummary[K] } = {
            ...(existing ?? previewConnection({ id: connectionId, provider: input.provider, models: option.models, defaultModel: option.defaultModel, selectedModel: input.model, capabilities: ["chat"], credential: isLocalAiProvider(input.provider) ? "local" : "missing", consented: false })),
            label: input.label,
            selectedModel: input.model,
            ...(input.effort ? { selectedEffort: input.effort } : {}),
            ...(input.apiKey ? { credential: "saved" as const } : input.clearSavedApiKey ? { credential: "missing" as const } : {}),
          };
          if (input.effort === null) delete saved.selectedEffort;
          previewAiConfig = { ...previewAiConfig, connections: existing ? previewAiConfig.connections.map((connection) => connection.id === connectionId ? saved : connection) : [...previewAiConfig.connections, saved] };
          return { connectionId, summary: previewAiConfig };
        },
        removeConnection: async (connectionId: string) => {
          previewAiConfig = {
            ...previewAiConfig,
            ...(previewAiConfig.selectedConnection === connectionId ? { selectedConnection: undefined } : {}),
            connections: previewAiConfig.connections.filter(({ id }) => id !== connectionId),
          };
          return previewAiConfig;
        },
        localClaude: async () => ({ state: "ready" as const, command: "/Users/reader/.local/bin/claude", plan: "pro" }),
        listModels: async (connectionId: string) => previewAiConfig.connections.find(({ id }) => id === connectionId)?.models ?? null,
      }),
      appearance: Object.freeze({
        describe: async () => previewAppearance,
        save: async (input: AppearanceSettingsInput) => {
          previewAppearance = appearanceConfiguration({ artwork: previewAppearance.artwork, ...(previewAppearance.accent ? { accent: previewAppearance.accent } : {}), frosted: previewAppearance.frosted, reduceMotion: previewAppearance.reduceMotion, ...input });
          return previewAppearance;
        },
        exportTheme: async (themeId: string) => ({ fileName: `${themeId}-custom.json`, themeName: `${previewAppearance.themes.find(({ id }) => id === themeId)?.name ?? themeId} custom` }),
        importTheme: async () => undefined,
        openThemesFolder: async () => "~/.config/leaflogue/themes",
        onChanged: () => () => undefined,
      }),
      statistics: Object.freeze({
        get: async () => ({
          totals: { books: 2, reading: 1, finished: 1, highlights: 14, notes: 6, threads: 1 },
          finishedByYear: [{ year: 2024, books: 3 }, { year: 2025, books: 7 }, { year: 2026, books: 4 }],
          highlightsByMonth: ["2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]
            .map((month, index) => ({ month, highlights: [2, 0, 5, 3, 1, 0, 4, 8, 2, 6, 3, 1][index]! })),
          topBooks: [{ bookId: previewBook.id, title: previewBook.title, highlights: 9 }],
          topAuthors: [{ name: "Susanna Clarke", highlights: 478, books: 2 }],
          // A plausible three months of reading, so the overview has something to draw.
          days: Array.from({ length: 68 }, (_, index) => {
            const date = new Date(2026, 6, 20 + index);
            const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
            return { day, highlights: (index * 37 + 11) % 9 === 0 ? 0 : ((index * 53) % 41) + 1 };
          }).filter(({ highlights }) => highlights > 0),
          books: [
            { bookId: previewBook.id, title: previewBook.title, authors: previewBook.authors, status: previewBook.status, highlights: 292, notes: 17, activeDays: 4, averageLength: 403, firstDay: "2026-08-31", lastDay: "2026-09-03" },
            { bookId: targetBook.id, title: targetBook.title, authors: targetBook.authors, status: targetBook.status, highlights: 186, notes: 5, activeDays: 10, averageLength: 260, firstDay: "2026-07-20", lastDay: "2026-08-02" },
          ],
          series: [{ name: "The Heroes of Olympus", books: 4, finished: 4, highlights: 178 }],
          lengths: [199, 730, 587, 334] as const,
          averageLength: 403,
          highlightsWithNotes: 6,
          longestLength: 5193,
          coverage: { highlightsDated: 14, booksWithSeries: 1, finishedDated: 1 },
          hours: [0, 0, 0, 0, 0, 0, 1, 3, 2, 1, 0, 0, 1, 2, 0, 0, 1, 2, 3, 5, 8, 11, 9, 4],
          onThisDay: [
            { highlightId: "00000000-0000-4000-8000-0000000000a1" as never, bookId: previewBook.id, title: previewBook.title, text: "The quiet rooms held a different kind of weather.", day: `${new Date().getFullYear() - 1}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}` },
          ],
          recent: [
            { highlightId: "00000000-0000-4000-8000-0000000000a2" as never, bookId: targetBook.id, title: targetBook.title, text: "I realised that the search for the Knowledge had encouraged us to think of the House as if it were a sort of riddle to be unravelled.", day: "2026-09-25" },
            { highlightId: "00000000-0000-4000-8000-0000000000a3" as never, bookId: previewBook.id, title: previewBook.title, text: "I am the Beloved Child of the House.", day: "2026-09-24" },
          ],
          inProgress: [
            { bookId: previewBook.id, title: previewBook.title, authors: previewBook.authors, status: "reading" as const, highlights: 292, lastDay: "2026-09-03", latest: { highlightId: "00000000-0000-4000-8000-0000000000a3" as never, bookId: previewBook.id, title: previewBook.title, text: "I am the Beloved Child of the House.", day: "2026-09-03" } },
            { bookId: targetBook.id, title: targetBook.title, authors: targetBook.authors, status: "paused" as const, highlights: 186, lastDay: "2026-08-02" },
          ],
          media: previewMediaStatistics([previewBook, targetBook], previewWorks),
        }),
      }),
      dashboards: Object.freeze({
        describe: async () => previewDashboards,
        save: async (dashboard: DashboardId, layout: readonly DashboardPlacement[] | null) => {
          const next: { -readonly [K in DashboardId]?: readonly DashboardPlacement[] } = { ...previewDashboards };
          if (layout) next[dashboard] = layout;
          else delete next[dashboard];
          previewDashboards = next;
          return previewDashboards;
        },
      }),
      widgets: previewWidgetsBridge({ get: () => previewDashboards, set: (next) => { previewDashboards = next; } }),
      updates: Object.freeze({
        check: async () => ({ state: "unavailable" as const, reason: "development" as const, currentVersion: "0.0.0-preview" }),
        install: async () => undefined,
        describe: async () => ({ automaticCheck: previewAutomaticUpdates, channel: previewUpdateChannel, buildChannel: "stable" as const }),
        setAutomaticCheck: async (enabled: boolean) => {
          previewAutomaticUpdates = enabled;
          return { automaticCheck: enabled, channel: previewUpdateChannel, buildChannel: "stable" as const };
        },
        setChannel: async (channel: UpdateChannelName) => {
          previewUpdateChannel = channel;
          return {
            settings: { automaticCheck: previewAutomaticUpdates, channel, buildChannel: "stable" as const },
            status: { state: "unavailable" as const, reason: "development" as const, currentVersion: "0.0.0-preview" },
          };
        },
        onAvailable: () => () => undefined,
      }),
    }),
  });
}
