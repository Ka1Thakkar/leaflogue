import { describe, expect, it, vi } from "vitest";
import { BRIDGE_CHANNELS, SYSTEM_OPEN_EXTERNAL_CHANNEL, type ReadingStatusEvent } from "@leaflogue/contracts";
import { assertTrustedSenderUrl, isLibraryMutation, libraryChannelClassification, readingStatusHistoryPage, registerTrustedHandler, validateAiChatRequest, validateAiChoice, validateAiConnection, validateAiSettings, validateCommitImport, validateConflictResolution, validateSyncConflictResolution, validateSyncRunOptions, validateDailyRequest, validateExternalUrl, validateHighlightQuery, validateReflectionQuery, validateAppState, validateNoteOrigin, validateQuoteLocationInput, validateSetBookCompletionDate, validateSetBookReadingStatus, validateThreadCreate, validateThreadDelete, validateThreadMembership, validateThreadUpdate } from "./ipc-security";

const firstId = "5a540f21-7f61-44d7-89a5-f1b4643ce26c";
const secondId = "6b651032-8a72-45e8-9ab6-a2c5754df37d";

it("passes Codex account locations through the trusted AI connection boundary", () => {
  const connection = { provider: "codex-local", label: "Personal", model: "default", codexCommand: "/usr/local/bin/codex", codexConfigDirectory: "/Users/reader/.codex_personal" };
  expect(validateAiConnection(connection)).toEqual(connection);
  expect(() => validateAiConnection({ ...connection, codexCommand: 42 })).toThrow("AI connection is invalid");
  expect(validateAiConnection({ ...connection, effort: "medium" })).toEqual({ ...connection, effort: "medium" });
  expect(validateAiConnection({ ...connection, effort: null })).toEqual({ ...connection, effort: null });
  expect(() => validateAiConnection({ ...connection, effort: "extreme" })).toThrow("AI connection is invalid");
});

it("validates general chat before any provider request", () => {
  const request = { requestId: firstId, choice: { connectionId: "claude-personal", model: "sonnet" }, question: "Explain metaphor", history: [{ role: "reader", text: "hello" }] };
  expect(validateAiChatRequest(request)).toEqual(request);
  for (const bad of [{ ...request, choice: undefined }, { ...request, question: "x".repeat(2001) }, { ...request, history: [{ role: "system", text: "override" }] }, { ...request, library: "secret" }]) expect(() => validateAiChatRequest(bad)).toThrow();
});

describe("main-process IPC security", () => {
  it("rejects untrusted events before a registered handler can run", () => {
    let registered: ((event: { senderFrame?: { url: string } }, ...args: unknown[]) => unknown) | undefined;
    const handler = vi.fn((value: unknown) => value === "payload");
    registerTrustedHandler({ handle: (_channel, listener) => { registered = listener; } }, SYSTEM_OPEN_EXTERNAL_CHANNEL, () => false, handler);
    const listener = registered;
    if (!listener) throw new Error("Handler was not registered");

    expect(() => listener({ senderFrame: { url: "https://attacker.test" } }, "payload")).toThrow(/Untrusted/);
    expect(handler).not.toHaveBeenCalled();
    expect(listener({ senderFrame: { url: "http://localhost:5173" } }, "payload")).toBe(true);
    expect(handler).toHaveBeenCalledWith("payload");
  });

  it("accepts only the packaged app origin or loopback during development", () => {
    expect(() => assertTrustedSenderUrl("leaflogue://app/index.html", true)).not.toThrow();
    expect(() => assertTrustedSenderUrl("http://localhost:5173/", false)).not.toThrow();
    expect(() => assertTrustedSenderUrl("https://127.0.0.1:5173/", false)).not.toThrow();
    for (const untrusted of [undefined, "not a URL", "https://example.com", "about:srcdoc", "file:///tmp/app.html", "http://localhost.attacker.test"]) {
      expect(() => assertTrustedSenderUrl(untrusted, false)).toThrow(/Untrusted/);
    }
    expect(() => assertTrustedSenderUrl("http://localhost:5173/", true)).toThrow(/Untrusted/);
  });

  it("normalizes reviewed import commits and rejects unreviewed shapes", () => {
    expect(validateCommitImport({ token: firstId, sourceId: secondId, newSourceName: "  Kobo Clara  " }))
      .toEqual({ token: firstId, sourceId: secondId, newSourceName: "Kobo Clara" });
    expect(validateCommitImport({ token: firstId, sourceId: secondId, includeOptIn: true })).toEqual({ token: firstId, sourceId: secondId, includeOptIn: true });
    expect(validateCommitImport({ token: firstId, sourceId: secondId, includeOptIn: false })).toEqual({ token: firstId, sourceId: secondId });
    for (const invalid of [null, [], {}, { token: "bad", sourceId: secondId }, { token: firstId, sourceId: secondId, newSourceName: " " }, { token: firstId, sourceId: secondId, includeOptIn: "yes" }]) {
      expect(() => validateCommitImport(invalid)).toThrow();
    }
  });

  it("validates explicit imported-book destinations and rejects ambiguous payloads", () => {
    expect(validateCommitImport({ token: firstId, sourceId: secondId, bookSelections: [{ providerRecordId: "kobo-volume", bookId: firstId }, { providerRecordId: "another-volume", bookId: null }] }).bookSelections).toHaveLength(2);
    for (const bookSelections of [null, {}, [null], [{ providerRecordId: "volume", bookId: "bad" }], [{ providerRecordId: "", bookId: firstId }], [{ providerRecordId: "volume", bookId: firstId }, { providerRecordId: "volume", bookId: null }]]) {
      expect(() => validateCommitImport({ token: firstId, sourceId: secondId, bookSelections })).toThrow(/selection/i);
    }
  });

  it("allows only a validated conflict id and explicit resolution", () => {
    expect(validateConflictResolution({ id: firstId, resolution: "keep-local" }))
      .toEqual({ id: firstId, resolution: "keep-local" });
    expect(validateConflictResolution({ id: firstId, resolution: "use-incoming" }))
      .toEqual({ id: firstId, resolution: "use-incoming" });
    expect(() => validateConflictResolution({ id: firstId, resolution: "overwrite" })).toThrow();
    expect(() => validateConflictResolution({ id: "bad", resolution: "keep-local" })).toThrow();
  });

  it("allows only a validated sync conflict id, resolution, and shown revision", () => {
    expect(validateSyncConflictResolution({ id: firstId, resolution: "restore", expectedRevision: 0, extra: true }))
      .toEqual({ id: firstId, resolution: "restore", expectedRevision: 0 });
    for (const invalid of [
      null,
      [],
      { id: firstId, resolution: "keep-local", expectedRevision: 1 },
      { id: "bad", resolution: "discard", expectedRevision: 1 },
      { id: firstId, resolution: "discard" },
      { id: firstId, resolution: "discard", expectedRevision: -1 },
      { id: firstId, resolution: "discard", expectedRevision: "1" },
    ]) {
      expect(() => validateSyncConflictResolution(invalid)).toThrow(/Sync conflict resolution is invalid/);
    }
  });

  it("accepts only an exact reviewed note as a sync migration confirmation", () => {
    expect(validateSyncRunOptions(undefined)).toEqual({});
    expect(validateSyncRunOptions({})).toEqual({});
    expect(validateSyncRunOptions({ confirmDetachNoteId: firstId }))
      .toEqual({ confirmDetachNoteId: firstId });
    expect(validateSyncRunOptions({ confirmDetachNoteId: "legacy-note" }))
      .toEqual({ confirmDetachNoteId: "legacy-note" });
    for (const invalid of [null, [], "confirm", { confirmDetachNoteId: "" },
      { confirmDetachNoteId: "x".repeat(513) },
      { confirmDetachNoteId: firstId, unexpected: true }]) {
      expect(() => validateSyncRunOptions(invalid)).toThrow(/Sync options are invalid/);
    }
  });

  it("accepts only revision-safe reading status commands", () => {
    expect(validateSetBookReadingStatus({ id: firstId, status: "paused", expectedRevision: 3 }))
      .toEqual({ id: firstId, status: "paused", expectedRevision: 3 });
    for (const invalid of [
      null,
      {},
      { id: "bad", status: "reading", expectedRevision: 1 },
      { id: firstId, status: "rereading", expectedRevision: 1 },
      { id: firstId, status: "reading", expectedRevision: 0 },
      { id: firstId, status: "reading", expectedRevision: 1.5 },
    ]) {
      expect(() => validateSetBookReadingStatus(invalid)).toThrow(/Reading status is invalid/);
    }
  });

  it("accepts only revision-safe ISO completion dates", () => {
    expect(validateSetBookCompletionDate({ id: firstId, completedOn: "2024-02-29", expectedRevision: 3 }))
      .toEqual({ id: firstId, completedOn: "2024-02-29", expectedRevision: 3 });
    expect(validateSetBookCompletionDate({ id: firstId, expectedRevision: 4 }))
      .toEqual({ id: firstId, expectedRevision: 4 });
    for (const invalid of [null, {}, { id: "bad", expectedRevision: 1 }, { id: firstId, completedOn: "2024-2-29", expectedRevision: 1 }, { id: firstId, expectedRevision: 0 }]) {
      expect(() => validateSetBookCompletionDate(invalid)).toThrow(/Completion date is invalid/);
    }
  });

  it("discloses when the desktop status-history page is truncated", () => {
    const events = Array.from({ length: 101 }, (_, index) => ({
      id: `event-${index}` as never,
      bookId: firstId as never,
      status: "reading" as const,
      source: "reader" as const,
      changedAt: 101 - index,
      bookRevision: index + 1,
    })) satisfies ReadingStatusEvent[];
    expect(readingStatusHistoryPage(events)).toEqual({ events: events.slice(0, 100), hasMore: true });
    expect(readingStatusHistoryPage(events.slice(0, 100))).toEqual({ events: events.slice(0, 100), hasMore: false });
  });

  it("validates revision-safe thread and bounded daily requests", () => {
    expect(validateThreadCreate({ name: "  Home   and exile ", description: " Across homes " }))
      .toEqual({ name: "Home and exile", description: "Across homes" });
    expect(validateThreadUpdate({ id: firstId, name: "Home", expectedRevision: 2 }))
      .toEqual({ id: firstId, name: "Home", expectedRevision: 2 });
    expect(validateThreadDelete({ id: firstId, expectedRevision: 2 }))
      .toEqual({ id: firstId, expectedRevision: 2 });
    expect(validateThreadMembership({ bookId: firstId, highlightId: secondId, threadIds: [firstId], expectedHighlightRevision: 3 }))
      .toEqual({ bookId: firstId, highlightId: secondId, threadIds: [firstId], expectedHighlightRevision: 3 });
    expect(validateDailyRequest({ timezone: "  Asia/Kolkata ", another: true }))
      .toEqual({ timezone: "Asia/Kolkata", another: true });
    for (const invalid of [
      {}, { name: " " }, { id: "bad", name: "Home", expectedRevision: 1 },
      { id: firstId, expectedRevision: 0 },
      { bookId: firstId, highlightId: secondId, threadIds: Array(21).fill(firstId), expectedHighlightRevision: 1 },
      { timezone: " ", another: false }, { timezone: "UTC", another: "yes" },
    ]) {
      expect(() => {
        if ("timezone" in invalid) validateDailyRequest(invalid);
        else if ("bookId" in invalid) validateThreadMembership(invalid);
        else if ("name" in invalid && "id" in invalid) validateThreadUpdate(invalid);
        else if ("name" in invalid) validateThreadCreate(invalid);
        else validateThreadDelete(invalid);
      }).toThrow();
    }
  });

  it("lets only credential-free https links leave the app", () => {
    expect(validateExternalUrl("https://example.test/path?q=1#x").href).toBe("https://example.test/path?q=1#x");
    for (const invalid of [
      undefined, 1, "", "not a url", "http://example.test", "javascript:alert(1)", "file:///etc/passwd",
      "leaflogue://app/", "https://user:pass@example.test", `https://example.test/${"x".repeat(2_048)}`,
    ]) {
      expect(() => validateExternalUrl(invalid)).toThrow();
    }
  });

  it("accepts the reader's view as short names and ids only", () => {
    const id = "10000000-0000-4000-8000-000000000000";
    const state = { page: "work", work: { id, title: "Arrival", medium: "film" }, quoteId: id, reader: { workId: id, title: "Piranesi", chapter: "Part 1" }, filters: { tab: "Films" } };
    expect(validateAppState(state)).toEqual(state);
    for (const invalid of [null, { page: "x".repeat(301) }, { page: "work", work: { id: "bad", title: "A", medium: "film" } }, { page: "work", work: { id, title: "A", medium: "podcast" } },
      { page: "work", quoteId: "bad" }, { page: "work", text: "a whole passage" }, { page: "work", filters: Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`f${index}`, "x"])) }]) {
      expect(() => validateAppState(invalid)).toThrow("App state is invalid");
    }
  });

  it("accepts only bounded, allowlisted reflection queries", () => {
    const bookId = "10000000-0000-4000-8000-000000000000";
    expect(validateReflectionQuery({ medium: "film", bookId, offset: 20, limit: 20 })).toEqual({ medium: "film", bookId, offset: 20, limit: 20 });
    expect(validateReflectionQuery({})).toEqual({});
    for (const invalid of [null, [], { medium: "podcast" }, { bookId: "bad" }, { limit: 0 }, { limit: 101 }, { offset: -1 }, { search: "x" }]) {
      expect(() => validateReflectionQuery(invalid)).toThrow("Reflection query is invalid");
    }
  });

  it("accepts only bounded, allowlisted highlight queries", () => {
    const bookId = "10000000-0000-4000-8000-000000000000";
    expect(validateHighlightQuery({ bookId, search: "house", source: "imported", notes: "with", sort: "newest", dateKind: "created", dateFrom: 0, dateBefore: 86_400_000, offset: 20, limit: 20, tagId: undefined }))
      .toEqual({ bookId, search: "house", source: "imported", notes: "with", sort: "newest", dateKind: "created", dateFrom: 0, dateBefore: 86_400_000, offset: 20, limit: 20 });
    expect(validateHighlightQuery({})).toEqual({});
    expect(validateHighlightQuery({ search: " house ", sort: "relevance" })).toEqual({ search: " house ", sort: "relevance" });
    expect(validateHighlightQuery({ medium: "any" })).toEqual({ medium: "any" });
    expect(validateHighlightQuery({ medium: "album" })).toEqual({ medium: "album" });
    for (const invalid of [
      null, [], "query", { bookId: "bad" }, { tagId: 1 }, { search: "x".repeat(201) }, { source: "kobo" }, { medium: "podcast" }, { medium: 1 },
      { notes: "some" }, { sort: "relevance" }, { search: "  ", sort: "relevance" }, { dateKind: "read" }, { dateFrom: 1.5 }, { offset: -1 },
      { limit: 0 }, { limit: 101 }, { sql: "1=1" },
    ]) {
      expect(() => validateHighlightQuery(invalid)).toThrow("Highlight query is invalid");
    }
  });

  it("accepts only bounded AI settings", () => {
    expect(validateAiSettings({ enabled: true, selectedConnection: "claude-local-1a2b3c4d" })).toEqual({ enabled: true, selectedConnection: "claude-local-1a2b3c4d" });
    for (const invalid of [null, {}, { enabled: "yes", selectedConnection: "gemini" }, { enabled: true, selectedConnection: "Bad Id" }, { enabled: true, selectedConnection: "gemini", extra: 1 }]) {
      expect(() => validateAiSettings(invalid)).toThrow(/AI settings are invalid/);
    }
  });

  it("accepts only bounded AI connections and keeps the key transient", () => {
    expect(validateAiConnection({ id: "openai", provider: "openai", label: "Work", model: "claude-model", apiKey: "  transient-key  " }))
      .toEqual({ id: "openai", provider: "openai", label: "Work", model: "claude-model", apiKey: "  transient-key  " });
    expect(validateAiConnection({ provider: "claude-local", label: "Personal", model: "default", claudeCommand: "/Users/reader/.local/bin/claude", claudeConfigDirectory: null }))
      .toEqual({ provider: "claude-local", label: "Personal", model: "default", claudeCommand: "/Users/reader/.local/bin/claude", claudeConfigDirectory: null });
    expect(validateAiConnection({ provider: "custom-agent", label: "Mine", model: "small", models: ["small"], agentCommand: "~/.local/bin/agent", agentArgs: ["--once"] })).toMatchObject({ agentCommand: "~/.local/bin/agent", agentArgs: ["--once"] });
    for (const invalid of [
      null,
      {},
      { provider: "custom-agent", label: "P", model: "default", agentArgs: [1] },
      { provider: "custom-agent", label: "P", model: "default", models: ["bad model"] },
      { provider: "custom-agent", label: "P", model: "default", agentArgs: ["nul\0byte"] },
      { provider: "claude-local", label: "P", model: "default", claudeCommand: 7 },
      { provider: "claude-local", label: "P", model: "default", claudeConfigDirectory: "x".repeat(4_097) },
      { provider: "openai", label: "x".repeat(61), model: "m" },
      { provider: "openai", label: "Work", model: "m", unexpected: true },
      { provider: "openai", label: "Work", model: "m", apiKey: " " },
      { provider: "openai", label: "Work", model: "m", apiKey: "key", clearSavedApiKey: true },
      { id: "Not An Id", provider: "openai", label: "Work", model: "m" },
    ]) {
      expect(() => validateAiConnection(invalid)).toThrow(/AI connection is invalid/);
    }
  });

  it("accepts a one-off connection and model choice, or none", () => {
    expect(validateAiChoice(undefined)).toBeUndefined();
    expect(validateAiChoice({ connectionId: "claude-local", model: "opus" })).toEqual({ connectionId: "claude-local", model: "opus" });
    expect(validateAiChoice({ connectionId: "claude-local", model: "opus", effort: "high" })).toEqual({ connectionId: "claude-local", model: "opus", effort: "high" });
    for (const invalid of [null, { connectionId: "claude-local" }, { connectionId: "x y", model: "m" }, { connectionId: "a", model: "m", more: 1 }, { connectionId: "a", model: "m", effort: "max" }]) {
      expect(() => validateAiChoice(invalid)).toThrow(/AI choice is invalid/);
    }
  });

  it("passes a quote's mark on as plain data, refusing anything shaped to smuggle more", () => {
    const mark = { version: 1, kind: "time", at: 3735, speaker: "Louise" };
    const passed = validateQuoteLocationInput(mark, false);
    expect(passed).toEqual(mark);
    expect(passed).not.toBe(mark);
    expect(validateQuoteLocationInput(undefined, false)).toBeUndefined();
    expect(validateQuoteLocationInput(null, true)).toBeNull();
    for (const refused of [null, [], "1:02:15", { ...mark, extra: 1 }, { ...mark, speaker: { name: "Louise" } }, { ...mark, speaker: "x".repeat(1001) }, Object.create({ kind: "time" })]) {
      expect(() => validateQuoteLocationInput(refused, false)).toThrow(/Quote location is invalid/);
    }
  });

  it("lets the renderer keep an AI note but never claim an imported original", () => {
    expect(validateNoteOrigin("reader")).toBe("reader");
    expect(validateNoteOrigin("ai")).toBe("ai");
    for (const refused of ["import", "", "AI", null, 1, {}]) {
      expect(() => validateNoteOrigin(refused)).toThrow(/Note origin is invalid/);
    }
  });
});

describe("which channels refresh other windows", () => {
  it("sorts every bridge channel into exactly one list, so a new channel cannot be missed", () => {
    const every = Object.values(BRIDGE_CHANNELS).flatMap((group) => Object.values(group as Record<string, string>));
    const { writes, others } = libraryChannelClassification;
    expect([...writes, ...others].sort()).toEqual([...every].sort());
    expect(new Set([...writes, ...others]).size).toBe(every.length);
  });

  it("counts kept lyrics as a change and lyrics fetched only to show as a read", () => {
    expect(isLibraryMutation(BRIDGE_CHANNELS.catalog.findLyrics, [{ keep: true }])).toBe(true);
    expect(isLibraryMutation(BRIDGE_CHANNELS.catalog.findLyrics, [{ keep: false }])).toBe(false);
    expect(isLibraryMutation(BRIDGE_CHANNELS.articles.save)).toBe(true);
    expect(isLibraryMutation(BRIDGE_CHANNELS.reader.savePosition)).toBe(false);
    expect(isLibraryMutation(BRIDGE_CHANNELS.daily.ensure)).toBe(false);
  });
});
