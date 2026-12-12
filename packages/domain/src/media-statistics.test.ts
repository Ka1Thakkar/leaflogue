import { describe, expect, it } from "vitest";
import type { BookContents, BookId, Highlight, LibraryExportDocument, Note, ReadingStatus, ScopeStatistics, WorkContents, WorkCredit, WorkMedium } from "@leaflogue/contracts";
import { dailyIndex, dailyWorkPick, finishedMediumOf, listStatisticsPolicies, mediaStatistics, scopeMedia, statisticsMediumOf } from "./media-statistics";
import { getWorkAdapter, listWorkAdapters } from "./works";

let next = 0;
const id = <T>() => `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}` as T;
// Noon local time, so a day never slips across midnight in any time zone the tests run in.
const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
const now = new Date(2026, 10, 9, 15);

function quotes(workId: BookId, days: readonly string[], options: { reflected?: boolean; device?: boolean } = {}): Highlight[] {
  return days.map((day) => {
    const highlightId = id<Highlight["id"]>();
    const notes: Note[] = options.reflected ? [{ id: id(), bookId: workId, highlightId, markdown: "mine", origin: "reader", createdAt: at(day), updatedAt: at(day), revision: 1 }] : [];
    return {
      id: highlightId, bookId: workId, text: `${day} quote`, createdAt: options.device ? at("2026-11-01") : at(day), updatedAt: at(day), revision: 1, notes,
      ...(options.device ? { sourceCreatedAt: at(day) } : {}),
    };
  });
}

function book(title: string, options: { status?: ReadingStatus; completedOn?: string; series?: string; days?: string[]; reflected?: boolean; device?: boolean; authors?: string[] } = {}): BookContents {
  const bookId = id<BookId>();
  return {
    book: {
      id: bookId, title, authors: options.authors ?? ["Imogen Vale"], status: options.status ?? "reading", archived: false, createdAt: 0, updatedAt: 0, revision: 1, highlightCount: 0,
      ...(options.completedOn ? { completedOn: options.completedOn } : {}), ...(options.series ? { series: options.series } : {}),
    },
    highlights: quotes(bookId, options.days ?? [], options),
    standaloneNotes: [],
  };
}

function work(medium: WorkMedium, title: string, options: { status?: ReadingStatus; completedOn?: string; days?: string[]; authors?: string[]; credits?: WorkCredit[] } = {}): WorkContents {
  const workId = id<BookId>();
  const statuses = getWorkAdapter(medium).statuses.length > 0;
  return {
    work: {
      id: workId, medium, title, authors: options.authors ?? [], details: options.credits ? { credits: options.credits } : {}, archived: false, createdAt: 0, updatedAt: 0, revision: 1, highlightCount: 0,
      ...(statuses ? { status: options.status ?? "unread", ...(options.completedOn ? { completedOn: options.completedOn } : {}) } : {}),
    } as WorkContents["work"],
    highlights: quotes(workId, options.days ?? []),
    standaloneNotes: [],
  };
}

const orchard = book("The Glass Orchard", { status: "finished", completedOn: "2026-03-01", series: "Orchards", days: ["2026-02-01", "2026-02-02", "2026-02-03"], reflected: true, device: true });
const harbour = book("Harbour", { status: "finished", series: "Orchards", days: ["2025-06-01"] });
const arrival = work("film", "Arrival", { status: "finished", completedOn: "2026-05-04", days: ["2026-05-04"], authors: ["Denis Villeneuve"], credits: [{ role: "Writer", name: "Eric Heisserer" }, { role: "Cast", name: "Amy Adams", character: "Louise" }] });
const undatedFilm = work("film", "Old Favourite", { status: "finished" });
const mushishi = work("show", "Mushishi", { status: "reading", authors: ["Artland"] });
const greenSeat = work("episode", "The Green Seat", { days: ["2026-05-04", "2026-05-05"], credits: [{ role: "Director", name: "Hiroshi Nagahama" }] });
// Watched in Leaflogue this year, and last year with only the reader's own dated mark.
const silk = work("episode", "Silk", { status: "finished", completedOn: "2026-06-01" });
const pasture = work("episode", "Pillow Pasture", { status: "finished" });
const blonde = work("album", "Blonde", { status: "finished", completedOn: "2026-01-01", authors: ["Frank Ocean"] });
const selfControl = work("recording", "Self Control", { days: ["2026-07-01"], authors: ["Frank Ocean"] });
const elysium = work("game", "Disco Elysium", { status: "finished", days: ["2024-01-01"] });
const thread = { id: id<never>(), name: "Rooms that remember", passageCount: 2, createdAt: 0, updatedAt: 0, revision: 1 };
const bookOnly = { id: id<never>(), name: "Only books", passageCount: 1, createdAt: 0, updatedAt: 0, revision: 1 };

const link = (from: WorkContents, to: WorkContents) => ({ id: id<never>(), kind: "contains" as const, fromWorkId: from.work.id, toWorkId: to.work.id, createdAt: 0, updatedAt: 0, revision: 1 });

const document: LibraryExportDocument = {
  format: "leaflogue-library",
  formatVersion: 5,
  exportedAt: now.toISOString(),
  books: [orchard, harbour],
  works: [arrival, undatedFilm, mushishi, greenSeat, silk, pasture, blonde, selfControl, elysium],
  workLinks: [link(mushishi, greenSeat), link(mushishi, silk), link(mushishi, pasture), link(blonde, selfControl)],
  noteMemberships: [],
  dailyMedia: { media: ["book"] },
  collections: [],
  tags: [],
  organizations: [],
  readingStatusEvents: [
    // Marked finished by an import: when the file was read, not when the game was finished.
    { id: id(), bookId: elysium.work.id, status: "finished", source: "kobo", changedAt: at("2026-06-01"), bookRevision: 1 },
    // Marked finished by the reader in Leaflogue last year.
    { id: id(), bookId: harbour.book.id, status: "finished", source: "reader", changedAt: Date.UTC(2025, 6, 1), bookRevision: 1 },
    { id: id(), bookId: pasture.work.id, status: "finished", source: "reader", changedAt: Date.UTC(2025, 8, 1), bookRevision: 1 },
  ],
  threads: [thread, bookOnly],
  threadHighlightMemberships: [
    { threadId: thread.id, highlightId: orchard.highlights[0]!.id, addedAt: 0 },
    { threadId: thread.id, highlightId: greenSeat.highlights[0]!.id, addedAt: 0 },
    { threadId: thread.id, highlightId: selfControl.highlights[0]!.id, addedAt: 0 },
    { threadId: bookOnly.id, highlightId: harbour.highlights[0]!.id, addedAt: 0 },
  ],
  dailySelections: [],
};

const stats = mediaStatistics(document, now);
const scope = (name: keyof typeof stats.scopes, period: "year" | "all" = "year"): ScopeStatistics => stats.scopes[name]![period];

describe("statistics tabs", () => {
  it("takes each tab's words from its adapter and counts episodes under shows and songs under music", () => {
    expect(listStatisticsPolicies().map(({ label, title }) => [label, title])).toEqual([
      ["Books", "Your reading"], ["Films", "Your watching"], ["Shows", "Your watching"], ["Music", "Your listening"], ["Games", "Your playing"],
    ]);
    expect(statisticsMediumOf("episode")).toBe("show");
    expect(statisticsMediumOf("album")).toBe("music");
    expect(statisticsMediumOf("recording")).toBe("music");
    expect(scopeMedia("all", ["book", "film"])).toEqual(["book", "film"]);
    expect(scopeMedia("film", ["book", "film"])).toEqual(["film"]);
  });

  it("names voices only by roles the medium credits", () => {
    for (const adapter of listWorkAdapters()) for (const role of adapter.voiceRoles) expect(adapter.creditRoles).toContain(role);
  });

  it("offers only the media the library has", () => {
    expect(stats.media).toEqual(["book", "film", "show", "music", "game"]);
    expect(Object.keys(stats.scopes)).toEqual(["all", "book", "film", "show", "music", "game"]);
    const books = mediaStatistics({ ...document, works: [], workLinks: [] }, now);
    expect(books.media).toEqual(["book"]);
    expect(Object.keys(books.scopes)).toEqual(["all", "book"]);
  });
});

describe("writing", () => {
  it("counts quotes, reflections and works with writing in the period, episodes as shows' writing", () => {
    expect(scope("all")).toMatchObject({ quotes: 7, reflections: 3, quotesWithReflection: 3, works: 4 });
    expect(scope("all", "all")).toMatchObject({ quotes: 9, reflections: 3, works: 6 });
    expect(scope("show")).toMatchObject({ quotes: 2, works: 1, worksByMedium: [{ medium: "episode", count: 1 }] });
    expect(scope("music").worksByMedium).toEqual([{ medium: "recording", count: 1 }]);
  });

  it("counts active days and the longest run in the period, and says which medium a day mostly came from", () => {
    const all = scope("all");
    expect(all).toMatchObject({ activeDays: 6, longestRun: 3, busiest: { day: "2026-02-01", count: 2 } });
    // 9 November is the 313th day of 2026.
    expect(all.spanDays).toBe(313);
    expect(all.days.find(({ day }) => day === "2026-05-04")).toEqual({ day: "2026-05-04", count: 2, medium: "film" });
    expect(all.days.find(({ day }) => day === "2026-05-05")?.medium).toBe("show");
  });

  it("stacks this year's months, or every year for all time, by medium", () => {
    const months = scope("all").buckets;
    expect(months.map(({ key }) => key)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(months[1]!.counts.find(({ medium }) => medium === "book")?.count).toBe(6);
    expect(months[4]!.counts.filter(({ count }) => count > 0)).toEqual([{ medium: "film", count: 1 }, { medium: "show", count: 2 }]);
    expect(scope("all", "all").buckets.map(({ key }) => key)).toEqual(["2024", "2025", "2026"]);
    expect(scope("film").buckets[0]!.counts.map(({ medium }) => medium)).toEqual(["film"]);
  });

  it("ranks works by writing, with their medium and cover shape", () => {
    expect(scope("all").topWorks.map(({ title, medium, quotes: q, reflections }) => [title, medium, q, reflections])).toEqual([
      ["The Glass Orchard", "book", 3, 3], ["The Green Seat", "episode", 2, 0], ["Arrival", "film", 1, 0], ["Self Control", "recording", 1, 0],
    ]);
  });

  it("lists creators and voice credits with their roles, leaving out cast", () => {
    expect(scope("film").voices).toEqual([
      { name: "Denis Villeneuve", roles: ["Director"], media: ["film"], quotes: 1 },
      { name: "Eric Heisserer", roles: ["Writer"], media: ["film"], quotes: 1 },
    ]);
    expect(scope("all").voices.find(({ name }) => name === "Hiroshi Nagahama")).toEqual({ name: "Hiroshi Nagahama", roles: ["Director"], media: ["show"], quotes: 2 });
    expect(scope("all").voices.find(({ name }) => name === "Frank Ocean")).toMatchObject({ roles: ["Artist"], media: ["music"] });
  });
});

describe("finished", () => {
  it("counts each medium in its own unit, this year only from known finish dates, and never music", () => {
    expect(scope("all").finished).toEqual([{ medium: "book", count: 1 }, { medium: "film", count: 1 }, { medium: "show", count: 1 }, { medium: "game", count: 0 }]);
    // All time counts every finished work, dated or not; the album marked listened still does not count.
    expect(scope("all", "all").finished).toEqual([{ medium: "book", count: 2 }, { medium: "film", count: 2 }, { medium: "show", count: 2 }, { medium: "game", count: 1 }]);
    expect(scope("show").finished).toEqual([{ medium: "show", count: 1 }]);
  });

  it("counts shows by their episodes watched, never the show itself", () => {
    expect(finishedMediumOf("show")).toBe("episode");
    expect(finishedMediumOf("film")).toBe("film");
    expect(finishedMediumOf("music")).toBeUndefined();
    const watchedShow = { ...mushishi, work: { ...mushishi.work, status: "finished" as const, completedOn: "2026-02-01" } } as WorkContents;
    const counted = mediaStatistics({ ...document, works: document.works.map((entry) => entry === mushishi ? watchedShow : entry) }, now);
    expect(counted.scopes.show!.all.finished).toEqual([{ medium: "show", count: 2 }]);
    expect(scope("music").finished).toEqual([]);
    expect(scope("music").finishedByYear).toEqual([]);
  });

  it("puts dated finishes in their year, ignoring an import's own time", () => {
    expect(scope("all").finishedByYear).toEqual([
      { year: 2025, counts: [{ medium: "book", count: 1 }, { medium: "film", count: 0 }, { medium: "show", count: 1 }, { medium: "game", count: 0 }] },
      { year: 2026, counts: [{ medium: "book", count: 1 }, { medium: "film", count: 1 }, { medium: "show", count: 1 }, { medium: "game", count: 0 }] },
    ]);
    expect(scope("game", "all").finishedByYear).toEqual([{ year: 2026, counts: [{ medium: "game", count: 0 }] }]);
  });
});

describe("series, shows and albums", () => {
  it("shows books finished, episodes watched and songs with quotes, of those listed", () => {
    expect(scope("all", "all").progress).toEqual([
      { kind: "series", title: "Orchards", medium: "book", done: 2, of: 2, writing: 7 },
      // Watched episodes count, whether or not they have quotes; the quoted one was not watched.
      { kind: "show", title: "Mushishi", workId: mushishi.work.id, medium: "show", done: 2, of: 3, writing: 2 },
      { kind: "album", title: "Blonde", workId: blonde.work.id, medium: "music", done: 1, of: 1, writing: 1 },
    ]);
    expect(scope("show").progress.map(({ kind }) => kind)).toEqual(["show"]);
  });

  it("leaves shows and albums out where the host has no links between works", () => {
    const web = mediaStatistics(document, now, { gaps: ["work-links"] });
    expect(web.gaps).toEqual(["work-links"]);
    expect(web.scopes.all!.all.progress.map(({ kind }) => kind)).toEqual(["series"]);
  });
});

describe("threads across media", () => {
  it("keeps threads spanning more than one medium, and those touching the tab", () => {
    expect(scope("all").threads).toEqual([{
      threadId: thread.id, name: "Rooms that remember", media: ["book", "show", "music"],
      works: [
        { workId: orchard.book.id, title: "The Glass Orchard", medium: "book" },
        { workId: greenSeat.work.id, title: "The Green Seat", medium: "episode" },
        { workId: selfControl.work.id, title: "Self Control", medium: "recording" },
      ],
    }]);
    expect(scope("music").threads).toHaveLength(1);
    expect(scope("film").threads).toEqual([]);
  });
});

describe("coverage", () => {
  it("says how much of each tab has dates, finish dates, series, credits, episodes and tracks", () => {
    expect(scope("all").coverage).toEqual([
      // Harbour's quote came from a device that did not say when it was highlighted.
      { key: "dates", have: 8, of: 9 },
      // The undated film and the game an import marked finished have no known finish date.
      { key: "finish-dates", have: 5, of: 7 },
      { key: "credits", have: 7, of: 11 },
      { key: "episodes", have: 1, of: 1 },
      { key: "tracks", have: 1, of: 1 },
    ]);
    expect(scope("book").coverage).toEqual([{ key: "dates", have: 3, of: 4 }, { key: "finish-dates", have: 2, of: 2 }, { key: "series", have: 2, of: 2 }]);
    expect(scope("music").coverage.map(({ key }) => key)).toEqual(["dates", "credits", "tracks"]);
  });
});

describe("today's quote", () => {
  it("picks one of the tab's quotes, the same all day", () => {
    expect(dailyIndex("2026-11-09:film", 5)).toBe(dailyIndex("2026-11-09:film", 5));
    expect(dailyIndex("anything", 0)).toBe(0);
    expect(scope("film").today).toMatchObject({ title: "Arrival", medium: "film", day: "2026-05-04" });
    expect(mediaStatistics(document, now).scopes.show!.year.today?.highlightId).toBe(scope("show").today?.highlightId);
  });

  it("finds a medium's quote as one work and a place in it, whatever order the works arrive in", () => {
    const works = [{ id: "c", highlightCount: 3 }, { id: "a", highlightCount: 2 }, { id: "b", highlightCount: 0 }];
    const seen = new Set<string>();
    for (let day = 1; day <= 60; day += 1) {
      const pick = dailyWorkPick(`2026-12-${day}:show`, works)!;
      expect(pick).toEqual(dailyWorkPick(`2026-12-${day}:show`, [...works].reverse()));
      expect(pick.workId).not.toBe("b");
      expect(pick.offset).toBeLessThan(works.find(({ id }) => id === pick.workId)!.highlightCount);
      seen.add(`${pick.workId}:${pick.offset}`);
    }
    // Every one of the five quotes comes up over two months.
    expect(seen.size).toBe(5);
    expect(dailyWorkPick("2026-12-08:game", [{ id: "a", highlightCount: 0 }])).toBeUndefined();
  });
});
