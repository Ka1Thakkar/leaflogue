import type { Book, BookContents, BookId, Highlight, LibraryExportDocument, MediaStatistics, ReadingStatus, Work, WorkContents, WorkCredit, WorkLink } from "@leaflogue/contracts";
import { mediaStatistics } from "@leaflogue/domain";

/*
 * The preview's statistics for every medium, counted by the same code the app
 * uses, over a plausible few months of quotes from the preview's own works,
 * so the stat sheet has something real to draw.
 */

const QUOTES = [
  "The Beauty of the House is immeasurable; its Kindness infinite.",
  "Next time is next time. Now is now.",
  "They are simply living, the way they are.",
  "In a silent way, the room fills up.",
  "It's a small world, after all, and it's ending.",
];

const id = (prefix: string, index: number) => `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;

/** Quotes spread over the last few months, busier for books, with a reflection on every fourth. */
function quotes(work: { readonly id: BookId }, count: number, offset: number, now: number): Highlight[] {
  return Array.from({ length: count }, (_, index) => {
    const at = now - ((index * 5 + offset * 3) % 160) * 86_400_000 - (index % 3) * 3_600_000;
    const highlightId = id(`7a${String(offset).padStart(6, "0")}`, index) as Highlight["id"];
    return {
      id: highlightId, bookId: work.id, text: QUOTES[(index + offset) % QUOTES.length]!, createdAt: at, updatedAt: at, revision: 1,
      notes: index % 4 === 0 ? [{ id: id(`7b${String(offset).padStart(6, "0")}`, index) as never, bookId: work.id, highlightId, markdown: "Worth coming back to.", origin: "reader" as const, createdAt: at, updatedAt: at, revision: 1 }] : [],
    };
  });
}

export function previewMediaStatistics(books: readonly Book[], works: readonly Work[], now = Date.now()): MediaStatistics {
  const bookContents: BookContents[] = books.map((book, index) => ({ book: { ...book, series: "The House" }, highlights: quotes(book, 18 - index * 6, index, now), standaloneNotes: [] }));
  const show = works.find(({ medium }) => medium === "show");
  const album = works.find(({ medium }) => medium === "album");
  const episode = show && { id: id("6e000000", 1) as BookId, medium: "episode", title: "The Green Seat", authors: [], details: {}, archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0 } as unknown as Work;
  const song = album && { id: id("6e000000", 2) as BookId, medium: "recording", title: "Shhh/Peaceful", authors: ["Miles Davis"], details: {}, archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0 } as unknown as Work;
  const all = [...works, ...(episode ? [episode] : []), ...(song ? [song] : [])];
  const workContents: WorkContents[] = all.map((work, index) => ({
    work, highlights: work.medium === "show" || work.medium === "album" ? [] : quotes(work, 6 - (index % 3), index + 10, now), standaloneNotes: [],
  }));
  const contains = (from: Work | undefined, to: Work | undefined, index: number): WorkLink[] => from && to
    ? [{ id: id("6f000000", index) as never, kind: "contains", fromWorkId: from.id, toWorkId: to.id, createdAt: now, updatedAt: now, revision: 1 }] : [];
  const thread = { id: id("6d000000", 1) as never, name: "Rooms that remember", passageCount: 3, createdAt: now, updatedAt: now, revision: 1 };
  const members = [bookContents[0]?.highlights[0], workContents[0]?.highlights[0], workContents.find(({ work }) => work.medium === "game")?.highlights[0]]
    .flatMap((highlight) => (highlight ? [{ threadId: thread.id, highlightId: highlight.id, addedAt: now }] : []));
  const document: LibraryExportDocument = {
    format: "leaflogue-library", formatVersion: 5, exportedAt: new Date(now).toISOString(),
    books: bookContents, works: workContents, workLinks: [...contains(show, episode, 1), ...contains(album, song, 2)],
    noteMemberships: [], dailyMedia: { media: ["book"] }, collections: [], tags: [], organizations: [], readingStatusEvents: [],
    threads: [thread], threadHighlightMemberships: members, dailySelections: [],
  };
  return mediaStatistics(document, new Date(now));
}

/** One made-up work for `?statistics=full`: how much was kept from it, and who is on it. */
interface Sample {
  readonly medium: Work["medium"];
  readonly title: string;
  readonly by: readonly string[];
  readonly quotes: number;
  readonly status?: ReadingStatus;
  readonly year?: number;
  /** Full years ago it was finished. */
  readonly finished?: number;
  readonly series?: string;
  readonly minutes?: number;
  readonly credits?: readonly WorkCredit[];
  readonly speakers?: readonly string[];
  readonly platforms?: readonly string[];
  readonly anime?: boolean;
  /** The title of the show or album it sits in. */
  readonly inside?: string;
}

const starring = (...names: readonly [string, string][]): WorkCredit[] => names.map(([name, character]) => ({ role: "Cast", name, character }));
const by = (role: string, ...names: readonly string[]): WorkCredit[] => names.map((name) => ({ role, name }));

const SAMPLES: readonly Sample[] = [
  { medium: "book", title: "The Hitchhiker's Guide to the Galaxy: The Complete Trilogy of Five", by: ["Douglas Adams"], quotes: 612, status: "finished", finished: 0, series: "The Hitchhiker's Guide to the Galaxy" },
  { medium: "book", title: "Mostly Harmless", by: ["Douglas Adams"], quotes: 148, status: "finished", finished: 1, series: "The Hitchhiker's Guide to the Galaxy" },
  { medium: "book", title: "A Wizard of Earthsea", by: ["Ursula K. Le Guin"], quotes: 421, status: "finished", finished: 1, series: "Earthsea" },
  { medium: "book", title: "The Tombs of Atuan", by: ["Ursula K. Le Guin"], quotes: 97, status: "reading", series: "Earthsea" },
  { medium: "book", title: "One Hundred Years of Solitude", by: ["Gabriel García Márquez"], quotes: 266, status: "paused" },
  { medium: "book", title: "Piranesi", by: ["Susanna Clarke"], quotes: 38, status: "reading" },
  { medium: "book", title: "Circe", by: ["Madeline Miller"], quotes: 9, status: "unread" },
  { medium: "film", title: "Everything Everywhere All at Once", by: ["Daniel Kwan", "Daniel Scheinert"], quotes: 24, status: "finished", finished: 0, year: 2022, minutes: 139, speakers: ["Waymond Wang", "Evelyn Wang"], credits: [...starring(["Michelle Yeoh", "Evelyn Wang"], ["Ke Huy Quan", "Waymond Wang"]), ...by("Composer", "Son Lux")] },
  { medium: "film", title: "Crouching Tiger, Hidden Dragon", by: ["Ang Lee"], quotes: 11, status: "finished", finished: 1, year: 2000, minutes: 120, speakers: ["Li Mu Bai"], credits: [...starring(["Michelle Yeoh", "Yu Shu Lien"], ["Chow Yun-fat", "Li Mu Bai"]), ...by("Composer", "Tan Dun")] },
  { medium: "film", title: "Perfect Days", by: ["Wim Wenders"], quotes: 8, status: "finished", finished: 0, year: 2023, minutes: 124, speakers: ["Hirayama"], credits: starring(["Kōji Yakusho", "Hirayama"]) },
  { medium: "film", title: "Paris, Texas", by: ["Wim Wenders"], quotes: 6, status: "reading", year: 1984, minutes: 145, speakers: ["Travis Henderson"], credits: starring(["Harry Dean Stanton", "Travis Henderson"]) },
  { medium: "film", title: "Stalker", by: ["Andrei Tarkovsky"], quotes: 0, status: "unread", year: 1979 },
  { medium: "show", title: "Succession", by: ["Jesse Armstrong"], quotes: 0, status: "reading", year: 2018, credits: [...starring(["Brian Cox", "Logan Roy"]), ...by("Composer", "Nicholas Britell")] },
  { medium: "episode", title: "Too Much Birthday", by: [], quotes: 14, status: "finished", finished: 0, year: 2021, minutes: 62, inside: "Succession", speakers: ["Kendall Roy", "Logan Roy"] },
  { medium: "episode", title: "Connor's Wedding", by: [], quotes: 19, status: "finished", finished: 0, year: 2023, minutes: 64, inside: "Succession", speakers: ["Kendall Roy", "Siobhan “Shiv” Roy"] },
  { medium: "episode", title: "With Open Eyes", by: [], quotes: 0, status: "unread", year: 2023, inside: "Succession" },
  { medium: "show", title: "Frieren: Beyond Journey's End", by: ["Keiichirō Saitō"], quotes: 0, status: "reading", year: 2023, anime: true },
  { medium: "episode", title: "The Journey's End", by: [], quotes: 12, status: "finished", finished: 0, year: 2023, minutes: 24, inside: "Frieren: Beyond Journey's End", speakers: ["Himmel", "Frieren"] },
  { medium: "album", title: "The Rise and Fall of Ziggy Stardust and the Spiders from Mars", by: ["David Bowie"], quotes: 0, year: 1972, credits: by("Producer", "Ken Scott", "David Bowie") },
  { medium: "recording", title: "Five Years", by: ["David Bowie"], quotes: 9, year: 1972, minutes: 5, inside: "The Rise and Fall of Ziggy Stardust and the Spiders from Mars" },
  { medium: "recording", title: "Rock 'n' Roll Suicide", by: ["David Bowie"], quotes: 4, year: 1972, minutes: 3, inside: "The Rise and Fall of Ziggy Stardust and the Spiders from Mars" },
  { medium: "album", title: "Hunky Dory", by: ["David Bowie"], quotes: 3, year: 1971, credits: by("Producer", "Ken Scott") },
  { medium: "game", title: "Disco Elysium: The Final Cut", by: ["ZA/UM"], quotes: 57, status: "finished", finished: 1, year: 2021, platforms: ["PC", "Nintendo Switch"], speakers: ["Kim Kitsuragi", "Harrier “Harry” Du Bois"], credits: by("Writer", "Robert Kurvitz") },
  { medium: "game", title: "Outer Wilds", by: ["Mobius Digital"], quotes: 21, status: "reading", year: 2019, platforms: ["PC"], speakers: ["Solanum"] },
  { medium: "game", title: "The Legend of Zelda: Breath of the Wild", by: ["Nintendo"], quotes: 2, status: "paused", year: 2017, platforms: ["Nintendo Switch"] },
];

/** The preview's statistics for `?statistics=full`: long titles, four-figure counts and few finishes, as a real library has. */
export function previewFullStatistics(now = Date.now()): MediaStatistics {
  const today = new Date(now);
  const base = (index: number) => ({ id: id("5a000000", index) as BookId, archived: false, createdAt: now, updatedAt: now, revision: 1, highlightCount: 0 });
  const kept = SAMPLES.map((sample, index): readonly Highlight[] => Array.from({ length: sample.quotes }, (_, at) => {
    const when = new Date(now - ((at * 7 + index * 13) % 640) * 86_400_000);
    // The last quote of each work was kept on this day a year ago.
    if (at === sample.quotes - 1) when.setTime(new Date(today.getFullYear() - 1, today.getMonth(), today.getDate()).getTime());
    when.setHours([21, 22, 20, 7, 13, 23, 19, 8][(at + index) % 8]!, (at * 13) % 60);
    const time = Math.min(when.getTime(), now);
    const highlightId = id(`5b${String(index).padStart(6, "0")}`, at) as Highlight["id"];
    const speaker = sample.speakers?.[at % (sample.speakers.length + 1)];
    return {
      id: highlightId, bookId: base(index).id, createdAt: time, updatedAt: time, revision: 1, ...(sample.medium === "book" ? { sourceCreatedAt: time } : {}),
      text: Array.from({ length: 1 + (at % 5) }, (_line, line) => QUOTES[(at + index + line) % QUOTES.length]!).join(" "),
      ...(speaker ? { location: { version: 1 as const, kind: "time" as const, speaker } } : {}),
      notes: at % 9 === 0 ? [{ id: id(`5c${String(index).padStart(6, "0")}`, at) as never, bookId: base(index).id, highlightId, markdown: "Worth coming back to.", origin: "reader" as const, createdAt: time, updatedAt: time, revision: 1 }] : [],
    };
  }));
  const completed = (sample: Sample) => sample.finished === undefined ? {} : { completedOn: `${today.getFullYear() - sample.finished}-01-01` };
  const books: BookContents[] = [];
  const works: WorkContents[] = [];
  SAMPLES.forEach((sample, index) => {
    const shared = { ...base(index), title: sample.title, authors: [...sample.by], ...(sample.status ? { status: sample.status } : {}), ...completed(sample) };
    const contents = { highlights: kept[index]!, standaloneNotes: [] };
    if (sample.medium === "book") books.push({ ...contents, book: { ...shared, ...(sample.series ? { series: sample.series } : {}) } as Book });
    else works.push({ ...contents, work: {
      ...shared, medium: sample.medium, releaseYear: sample.year,
      details: { ...(sample.credits ? { credits: sample.credits } : {}), ...(sample.minutes ? { durationSeconds: sample.minutes * 60 } : {}), ...(sample.platforms ? { platforms: sample.platforms } : {}), ...(sample.anime ? { format: "anime" } : {}) },
    } as unknown as Work });
  });
  const workLinks = SAMPLES.flatMap((sample, index): WorkLink[] => sample.inside
    ? [{ id: id("5f000000", index) as never, kind: "contains", fromWorkId: base(SAMPLES.findIndex(({ title }) => title === sample.inside)).id, toWorkId: base(index).id, createdAt: now, updatedAt: now, revision: 1 }] : []);
  const threads = ["Leaving, and being left", "What a good day is made of", "Machines that want something"].map((name, index) => ({ id: id("5d000000", index) as never, name, passageCount: 6, createdAt: now, updatedAt: now, revision: 1 }));
  const threadHighlightMemberships = threads.flatMap((thread, index) => kept.filter((quotes, work) => quotes.length > 0 && work % 3 === index)
    .map((quotes) => ({ threadId: thread.id, highlightId: quotes[0]!.id, addedAt: now })));
  return mediaStatistics({
    format: "leaflogue-library", formatVersion: 5, exportedAt: today.toISOString(), books, works, workLinks,
    noteMemberships: [], dailyMedia: { media: ["book"] }, collections: [], tags: [], organizations: [], readingStatusEvents: [],
    threads, threadHighlightMemberships, dailySelections: [],
  }, today);
}
