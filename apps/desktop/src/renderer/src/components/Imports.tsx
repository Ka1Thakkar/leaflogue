import { useLibraryRefresh } from "../library-changes";
import { IMPORT_PROVIDER_NAMES } from "@leaflogue/contracts";
import { getWorkAdapter, importedDocument, readablePlace } from "@leaflogue/domain";

import { Select, SelectItem } from "@leaflogue/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, CheckCheck, CircleAlert, Download, FolderOpen, History, Usb, X } from "../components/icons";
import { Panel, StatTile, TitleRow } from "@leaflogue/ui";
import type { AssistantProposalCard, AutomaticImport, BookId, ConnectedReader, ImportAnnotation, ImportBook, ImportConflict, ImportReceipt, PendingImport } from "@leaflogue/contracts";
import { ProposalCards } from "./ProposalCards";
import { useDesktop } from "../host";
import { href } from "../router";
import { importRequests, startImport } from "../palette/actions";
import { countOf, Empty, ImportTrigger, InlineError, Loading, PageHeader } from "./shared";
import { useDetailsDismiss } from "./dismiss";
import sheet from "./import.module.css";

/** Every reader Leaflogue reads, what to choose for it, and where that lives. */
/** `web` is what to choose instead in the web app, which cannot open a folder. */
const SOURCES: readonly { readonly name: string; readonly file: string; readonly where: string; readonly folder?: boolean; readonly web?: { readonly file: string; readonly where: string } }[] = [
  { name: "Kobo", file: "KoboReader.sqlite", where: "In the reader's hidden .kobo folder" },
  { name: "Kindle", file: "My Clippings.txt", where: "In the documents folder on the Kindle" },
  { name: "KOReader", file: "The reader's drive", where: "Or your books folder; every book is found", folder: true, web: { file: "metadata.*.lua", where: "In each book's .sdr folder; choose them all at once" } },
  { name: "PocketBook or Vivlio", file: "books.db", where: "In system/config on the reader" },
  { name: "Tolino", file: "notes.txt", where: "At the top of the reader's drive" },
  { name: "Boox", file: "Exported highlights", where: "Export from NeoReader, then choose the .txt or its folder", folder: true, web: { file: "Exported highlights", where: "Export from NeoReader, then choose every .txt at once, or connect their folder" } },
  { name: "Goodreads", file: "Library export CSV", where: "My Books → Import and export → Export Library" },
  { name: "Letterboxd", file: "Data export ZIP", where: "Settings → Data → Export your data, on letterboxd.com" },
  { name: "Leaflogue", file: "Library JSON", where: "An export from another Leaflogue library" },
];

/** One import run during this session, kept for the notification list. */
export interface ImportRecord {
  readonly id: string;
  readonly fileName: string;
  readonly sourceName: string;
  readonly finishedAt: number;
  readonly receipt?: ImportReceipt;
  readonly failed?: boolean;
  /** What the import's titles are called, such as films. */
  readonly noun?: { readonly one: string; readonly many: string };
  /** Imported, or tried, from an approved reader without being asked. */
  readonly automatic?: boolean;
  /** An approved reader whose import waits for a person to choose. */
  readonly review?: ConnectedReader;
  /** Web: an approved drive the browser wants your OK to read again. */
  readonly permission?: ConnectedReader;
}

/** How an automatic import from an approved reader is listed with the others. */
export function automaticImportRecord(event: AutomaticImport): ImportRecord {
  // The same event, heard live and listed again from this session's recent imports, is one record.
  const base = { id: `automatic:${event.reader.id}:${event.finishedAt}:${event.outcome}`, fileName: event.reader.label, finishedAt: event.finishedAt, automatic: true } as const;
  if (event.outcome === "imported") return { ...base, sourceName: event.sourceName, receipt: event.receipt };
  if (event.outcome === "review") return { ...base, sourceName: "", review: event.reader };
  if (event.outcome === "needs-permission") return { ...base, sourceName: "", permission: event.reader };
  return { ...base, sourceName: "", failed: true };
}

/**
 * The browser's own "Allow" asks only from a click, so the notification
 * carries the button; once allowed, the drive imports as it was approved to.
 */
function AllowReading({ reader, onAllowed }: { readonly reader: ConnectedReader; readonly onAllowed: () => void }) {
  const { allowReader } = window.leaflogue.imports;
  const [error, setError] = useState("");
  if (!allowReader) return null;
  return (
    <>
      <button type="button" className="ll-text-button" onClick={() => {
        setError("");
        allowReader(reader.id).then(onAllowed, () => setError(`Leaflogue couldn't read ${reader.label}. Check it's plugged in, then try again.`));
      }}>
        Allow reading {reader.label}
      </button>
      <InlineError>{error}</InlineError>
    </>
  );
}

/** What a notification about an import says under its name. */
function recordSummary(record: ImportRecord): string {
  if (record.review) return "Some books need a choice before they're imported. Nothing was saved yet.";
  if (record.permission) return `Your browser needs your OK to read ${record.permission.label} again before it imports.`;
  if (record.receipt) return `${record.automatic ? "Imported automatically: " : ""}${receiptSummary(record.receipt, record.noun)}`;
  return record.automatic ? "The automatic import didn't finish. Your library was not changed." : "Import needs attention";
}

/** Per-source wording; `about` explains, in the review, how the source's records become Leaflogue's. */
const PROVIDERS: Record<PendingImport["provider"], { readonly file: string; readonly placeholder: string; readonly actionLabel?: string; readonly about?: string }> = {
  kobo: { file: "Kobo database", placeholder: "My Kobo Clara" },
  kindle: { file: "Kindle My Clippings.txt", placeholder: "My Kindle" },
  koreader: { file: "KOReader highlights", placeholder: "KOReader on my Kobo" },
  pocketbook: { file: "PocketBook library", placeholder: "My PocketBook" },
  tolino: { file: "Tolino notes.txt", placeholder: "My Tolino" },
  boox: { file: "Boox highlights export", placeholder: "My Boox" },
  goodreads: { file: "Goodreads CSV", placeholder: "My Goodreads library", actionLabel: "Import books and reviews" },
  portable: { file: "Leaflogue export", placeholder: "My other library", actionLabel: "Import library" },
  letterboxd: {
    file: "Letterboxd export", placeholder: "My Letterboxd", actionLabel: "Import films and reviews",
    about: "Each review becomes a reflection on its film, with your rating as stars at the top. A rewatch adds a reflection to the same film, never a second copy. Your watchlist comes in as Want to watch.",
  },
};

function providerLabel(provider: PendingImport["provider"]): string {
  return PROVIDERS[provider].file;
}

/** What to call the titles in an import: "book" or "film" when they are all one medium, "title" otherwise. */
export function titleNoun(books: readonly Pick<ImportBook, "work">[]): { readonly one: string; readonly many: string } {
  const media = new Set(books.map(({ work }) => work?.medium ?? "book"));
  if (media.size !== 1) return { one: "title", many: "titles" };
  const adapter = getWorkAdapter([...media][0]!);
  return { one: adapter.label.toLocaleLowerCase(), many: adapter.plural.toLocaleLowerCase() };
}

export function receiptSummary(receipt: ImportReceipt, noun: { readonly one: string; readonly many: string } = { one: "book", many: "books" }): string {
  const added = receipt.highlightsCreated + receipt.notesCreated;
  const name = (count: number) => count === 1 ? noun.one : noun.many;
  return `${added.toLocaleString()} added, ${receipt.annotationsUpdated.toLocaleString()} updated${receipt.booksReused ? `, ${receipt.booksReused.toLocaleString()} existing ${name(receipt.booksReused)} kept` : ""}${receipt.booksCreated ? `, ${receipt.booksCreated.toLocaleString()} new ${name(receipt.booksCreated)}` : ""}`;
}

/** "Film · 2019 · Wim Wenders": what tells two titles apart in the review. */
function titleDetails(book: ImportBook): string {
  if (!book.work) return book.authors.join(", ") || "Author unknown";
  return [getWorkAdapter(book.work.medium).label, book.work.releaseYear, ...book.authors].filter(Boolean).join(" · ");
}

export function ImportTool({ history, onImported }: {
  readonly history: readonly ImportRecord[];
  readonly onImported: (record: ImportRecord) => void;
}) {
  const [pending, setPending] = useState<PendingImport>();
  const [sourceId, setSourceId] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [bookSelections, setBookSelections] = useState<Record<string, string>>({});
  const [includeOptIn, setIncludeOptIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<ImportReceipt>();
  const [receiptNoun, setReceiptNoun] = useState<{ readonly one: string; readonly many: string }>();
  const [readers, setReaders] = useState<readonly ConnectedReader[]>([]);
  /** The reader being imported from, and the one the receipt is for, which can be approved. */
  const [fromReader, setFromReader] = useState<ConnectedReader>();
  const [importedReader, setImportedReader] = useState<ConnectedReader>();
  const [approved, setApproved] = useState<ReadonlySet<string>>(new Set());
  const [approvalError, setApprovalError] = useState("");
  const desktop = useDesktop();
  const { approveReader, listApprovals, connectReader, allowReader } = window.leaflogue.imports;

  useEffect(() => {
    if (!desktop || !listApprovals) return;
    let active = true;
    listApprovals().then((list) => { if (active) setApproved(new Set(list.map(({ readerId }) => readerId))); }, () => undefined);
    return () => { active = false; };
  }, [desktop, listApprovals]);

  async function approve(reader: ConnectedReader) {
    if (!approveReader) return;
    setApprovalError("");
    try {
      await approveReader(reader.id);
      setApproved((current) => new Set([...current, reader.id]));
    } catch {
      setApprovalError(`Leaflogue couldn't remember ${reader.label}. Import from it again, then try once more.`);
    }
  }

  // Offer a plugged-in Kobo or Kindle directly, so no file has to be found.
  // In the web app these are drives the reader connected in this browser.
  useEffect(() => {
    if (!desktop && !connectReader) return;
    let active = true;
    window.leaflogue.imports.listReaders().then((found) => { if (active) setReaders(found); }, () => undefined);
    const stop = window.leaflogue.imports.onReadersChanged(setReaders);
    return () => { active = false; stop(); };
  }, [desktop, connectReader]);

  /**
   * Choose the reader's drive (web) or a folder of Boox exports to watch
   * (desktop) once; its import review opens straight away.
   */
  async function connect() {
    if (!connectReader) return;
    setError("");
    try {
      const reader = await connectReader();
      if (reader) await choose(reader);
    } catch (problem) {
      if (desktop) setError("Leaflogue found no Boox exports in that folder. Choose the folder NeoReader's .txt exports are in.");
      else setError(problem instanceof Error && problem.message.startsWith("Leaflogue") ? problem.message : "Leaflogue couldn't read that drive. Choose the drive itself, such as KOBOeReader.");
    }
  }

  async function allow(reader: ConnectedReader) {
    if (!allowReader) return;
    setError("");
    try { await allowReader(reader.id); }
    catch { setError(`Leaflogue couldn't read ${reader.label}. Check it's plugged in, then try again.`); }
  }

  // The palette's "Import from your Kobo" or "Import from a file" starts here.
  importRequests.useReceiver((request) => void choose(request.kind === "file" ? "file" : request.reader));

  async function choose(from: ConnectedReader | "file" | "folder") {
    setBusy(true);
    setError("");
    setReceipt(undefined);
    setImportedReader(undefined);
    setApprovalError("");
    setFromReader(typeof from === "object" ? from : undefined);
    setStage(from === "file" ? (desktop ? "Reading the file on this computer…" : "Reading the file…") : from === "folder" ? "Looking for highlights in that folder…" : `Reading your ${IMPORT_PROVIDER_NAMES[from.kind]}…`);
    try {
      const next = from === "file"
        ? await window.leaflogue.imports.chooseFile()
        : from === "folder"
          ? await window.leaflogue.imports.chooseFolder()
          : await window.leaflogue.imports.chooseReader(from.id);
      if (next) {
        setPending(next);
        setIncludeOptIn(false);
        setBookSelections(Object.fromEntries((next.bookMatches ?? []).map((match) => [match.providerRecordId, match.candidates.length === 1 && match.confident ? match.candidates[0]!.bookId : "review"])));
        setSourceId(next.suggestedSourceId ?? (next.sourceProfiles.length === 1 ? next.sourceProfiles[0]!.id : next.sourceProfiles.length > 1 ? "review" : ""));
        setSourceName(next.suggestedSourceName);
        setStage("");
      } else {
        setStage("");
      }
    } catch {
      setStage("");
      setError(from === "folder"
        ? "Leaflogue found no KOReader or Boox highlights in that folder. Choose the reader's drive, your books folder, or the folder of Boox exports."
        : "Leaflogue could not read that file. Check that it is one of the files listed under \u201cWhere to find your highlights\u201d.");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!pending || sourceId === "review" || reviewNeeded) return;
    const creating = !sourceId;
    setBusy(true);
    setError("");
    // The desktop saves an import all at once; the web app sends it in batches.
    setStage(desktop ? "Saving books and annotations in one transaction…" : "Saving books and annotations…");
    const chosenProfile = pending.sourceProfiles.find((profile) => profile.id === sourceId);
    try {
      const result = await window.leaflogue.imports.commit({
        token: pending.token,
        ...(includeOptIn ? { includeOptIn: true } : {}),
        ...(pending.bookMatches ? { bookSelections: pending.bookMatches.filter((match) => included.has(match.providerRecordId) && !match.links.some((link) => link.sourceId === sourceId)).map((match) => ({ providerRecordId: match.providerRecordId, bookId: bookSelections[match.providerRecordId] === "new" ? null : bookSelections[match.providerRecordId] as BookId })) } : {}),
        sourceId: creating ? pending.newSourceId : sourceId,
        ...(creating ? { newSourceName: sourceName.trim() } : {}),
      });
      setReceipt(result);
      setReceiptNoun(noun);
      setImportedReader(fromReader);
      setStage("");
      onImported({ id: crypto.randomUUID(), fileName: pending.fileName, sourceName: creating ? sourceName.trim() : chosenProfile?.name ?? "", finishedAt: Date.now(), receipt: result, noun });
      setPending(undefined);
    } catch {
      setStage("");
      setError(desktop
        ? "The import was not saved. Your existing library was not changed."
        : "The import stopped before it finished. Anything already saved stays; import the same file again to finish.");
      onImported({ id: crypto.randomUUID(), fileName: pending.fileName, sourceName: creating ? sourceName.trim() : chosenProfile?.name ?? "", finishedAt: Date.now(), failed: true });
    } finally {
      setBusy(false);
    }
  }

  // What will be written: opt-in titles stay out unless the reader includes them.
  const document = pending ? importedDocument(pending.preview.document, includeOptIn) : undefined;
  const included = new Set(document?.books.map(({ providerRecordId }) => providerRecordId));
  const optIn = pending?.preview.document.books.filter((book) => book.optIn) ?? [];
  const reviewNeeded = pending?.bookMatches?.some((match) => included.has(match.providerRecordId) && !match.links.some((link) => link.sourceId === sourceId) && (!bookSelections[match.providerRecordId] || bookSelections[match.providerRecordId] === "review"));
  const bookMatches = new Map(pending?.bookMatches?.map((match) => [match.providerRecordId, match]));
  const books = document?.books ?? [];
  const annotations = document?.annotations ?? [];
  const noun = titleNoun(pending?.preview.document.books ?? []);
  const capitalNoun = `${noun.many[0]!.toLocaleUpperCase()}${noun.many.slice(1)}`;
  const passages = annotations.filter(({ text }) => text !== undefined).length;
  const notes = annotations.filter(({ note }) => note !== undefined).length;
  const dated = annotations.filter(({ createdAt }) => createdAt !== undefined).length;
  const perBook = new Map<string, { passages: number; notes: number }>();
  for (const annotation of annotations) {
    const entry = perBook.get(annotation.bookProviderRecordId) ?? { passages: 0, notes: 0 };
    if (annotation.text !== undefined) entry.passages += 1;
    if (annotation.note !== undefined) entry.notes += 1;
    perBook.set(annotation.bookProviderRecordId, entry);
  }
  const rows = [...books].sort((a, b) => (perBook.get(b.providerRecordId)?.passages ?? 0) - (perBook.get(a.providerRecordId)?.passages ?? 0));
  return (
    <div className={sheet.page}>
      <TitleRow title="Import" meta={desktop ? "Bring books, films, highlights and reviews in from your e-reader, Goodreads, Letterboxd or another Leaflogue library. Files are read on this computer and never changed." : "Bring books, highlights and reflections in from your e-reader or Goodreads. Files are read in this browser and never changed."} />
      <form className={sheet.form} onSubmit={(event) => { event.preventDefault(); void commit(); }}>
        <fieldset disabled={busy} className={sheet.fieldset}>
          <legend className="sr-only">Import</legend>
          <Panel title="1 · Choose where it comes from">
            {readers.length > 0 && (
              <ul className={sheet.connected} aria-label="Connected readers">
                {readers.map((reader) => reader.access === "needs-permission" ? (
                  <li key={reader.id}>
                    <Usb size={16} aria-hidden="true" />
                    <span>Your browser needs your OK to read <strong>{reader.label}</strong> again.</span>
                    <button type="button" className="ll-button-secondary" onClick={() => void allow(reader)}>Allow reading {reader.label}</button>
                  </li>
                ) : (
                  <li key={reader.id}>
                    <Usb size={16} aria-hidden="true" />
                    <span>{reader.kind === "koreader" ? <>KOReader highlights are on <strong>{reader.label}</strong>.</> : <>Your {IMPORT_PROVIDER_NAMES[reader.kind]} <strong>{reader.label}</strong> is plugged in.</>}</span>
                    <button type="button" className="ll-button" onClick={() => void choose(reader)}>
                      Import from {IMPORT_PROVIDER_NAMES[reader.kind]}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <ul className={sheet.sources} aria-label="Where to find your highlights">
              {SOURCES.map((source) => (
                <li key={source.name} data-current={pending && providerLabel(pending.provider).toLocaleLowerCase().includes(source.name.split(" ")[0]!.toLocaleLowerCase()) ? "" : undefined}>
                  <strong>{source.name}</strong>
                  <code>{(!desktop && source.web?.file) || source.file}</code>
                  <span className="ui-sub">{(!desktop && source.web?.where) || source.where}</span>
                </li>
              ))}
            </ul>
            <div className={sheet.choose}>
              <button type="button" className={pending ? "ll-button-secondary" : "ll-button"} onClick={() => void choose("file")}>
                <FolderOpen size={15} aria-hidden="true" />{pending ? "Choose a different file" : "Choose file"}
              </button>
              {desktop ? (
                <>
                  <button type="button" className="ll-button-secondary" onClick={() => void choose("folder")}>Choose folder</button>
                  {connectReader && <button type="button" className="ll-button-secondary" onClick={() => void connect()}><Usb size={15} aria-hidden="true" />Watch a Boox folder</button>}
                  <span className="ui-sub">{connectReader
                    ? "A folder is for KOReader or a set of Boox exports. Watch a folder of Boox exports, such as one your cloud storage syncs, to import new ones by themselves."
                    : "A folder is for KOReader or a set of Boox exports."}</span>
                </>
              ) : (
                <>
                  {connectReader && <button type="button" className="ll-button-secondary" onClick={() => void connect()}><Usb size={15} aria-hidden="true" />Connect a reader's drive</button>}
                  <span className="ui-sub">{connectReader ? "Connect a Kobo, Kindle, PocketBook, Tolino or KOReader drive, or a folder of Boox exports, once to import from it without finding the file." : "For KOReader or Boox exports, choose all their files at once."}</span>
                </>
              )}
            </div>
          </Panel>

          {pending && (
            <>
              <div className={sheet.tiles}>
                <StatTile label={`${capitalNoun} to import`} value={books.length.toLocaleString()} />
                <StatTile label="Passages" tone="chart" value={passages.toLocaleString()} />
                <StatTile label="Reflections" tone="mark" value={notes.toLocaleString()} />
                <StatTile label="With a highlight date" tone="good" value={`${dated.toLocaleString()}`} sub={`of ${countOf(annotations.length, "annotation")}`} />
              </div>
              <Panel title={<h2 className="ui-label">2 · Check what is in it <span className={sheet.caption}>{pending.fileName} ({providerLabel(pending.provider)}) · nothing is saved until you import</span></h2>}>
                <table className={sheet.table}>
                  <caption className="sr-only">{capitalNoun} to import</caption>
                  <thead>
                    <tr><th scope="col" className="ui-label">{noun.one[0]!.toLocaleUpperCase()}{noun.one.slice(1)}</th><th scope="col" className="ui-label">Passages</th><th scope="col" className="ui-label">Reflections</th>{bookMatches.size > 0 && <th scope="col" className="ui-label">Import into</th>}</tr>
                  </thead>
                  <tbody>
                    {rows.map((book) => (
                      <tr key={book.providerRecordId}>
                        <th scope="row"><span>{book.title}</span><small className="ui-sub">{titleDetails(book)}</small></th>
                        <td className="ui-number">{(perBook.get(book.providerRecordId)?.passages ?? 0).toLocaleString()}</td>
                        <td className="ui-number">{(perBook.get(book.providerRecordId)?.notes ?? 0).toLocaleString()}</td>
                        {bookMatches.size > 0 && <td>{(() => {
                          const match = bookMatches.get(book.providerRecordId);
                          const kind = book.work ? getWorkAdapter(book.work.medium).label.toLocaleLowerCase() : "book";
                          if (!match) return <span className="ui-sub">New {kind}</span>;
                          if (match.links.some((link) => link.sourceId === sourceId)) return <span className="ui-sub">Keep existing {kind}</span>;
                          return <Select aria-label={`Import ${book.title} into`} value={bookSelections[book.providerRecordId] ?? "review"} onValueChange={(value) => setBookSelections((previous) => ({ ...previous, [book.providerRecordId]: value }))}>
                            <SelectItem value="review">Choose an existing {kind} or a new copy</SelectItem>
                            {match.candidates.map((candidate) => <SelectItem key={candidate.bookId} value={candidate.bookId}>Keep existing: {[candidate.title, candidate.releaseYear, candidate.authors.join(", ")].filter(Boolean).join(" · ")}{candidate.archived ? " · archived" : ""}</SelectItem>)}
                            <SelectItem value="new">Create a separate {kind}</SelectItem>
                          </Select>;
                        })()}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {PROVIDERS[pending.provider].about && <p className="ui-sub">{PROVIDERS[pending.provider].about}</p>}
                {optIn.length > 0 && (
                  <label className={sheet.optIn}>
                    <input type="checkbox" checked={includeOptIn} onChange={(event) => setIncludeOptIn(event.target.checked)} />
                    <span>Also import {countOf(optIn.length, titleNoun(optIn).one)} you logged or watched without a review<small className="ui-sub">A rating you gave one comes in as its reflection.</small></span>
                  </label>
                )}
                {pending.preview.warnings.length > 0 && (
                  <ul className={sheet.warnings}>
                    {pending.preview.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                  </ul>
                )}
                {[...bookMatches.keys()].some((id) => included.has(id)) && <p className="ui-sub">Matching {noun.many} are already in this library. Review where to import them. Keeping an existing {noun.one} preserves its details and reuses exact matching highlights and reflections.</p>}
                <div className={sheet.source}>
                  <div>
                    <label className="ll-label" htmlFor="import-source">Import source</label>
                    <Select id="import-source" className="ll-field" value={sourceId} onValueChange={(value) => setSourceId(value)} aria-describedby="source-help">
                      {pending.sourceProfiles.length > 1 && <SelectItem value="review">Choose a source</SelectItem>}
                      <SelectItem value="">Create a new source</SelectItem>
                      {pending.sourceProfiles.map((profile) => (
                        <SelectItem key={profile.id} value={profile.id}>{profile.name}{profile.id === pending.suggestedSourceId ? " (suggested)" : ""}</SelectItem>
                      ))}
                    </Select>
                  </div>
                  {!sourceId && (
                    <div>
                      <label className="ll-label" htmlFor="import-source-name">Name this source</label>
                      <input
                        id="import-source-name"
                        className="ll-field"
                        value={sourceName}
                        onChange={(event) => setSourceName(event.target.value)}
                        placeholder={PROVIDERS[pending.provider].placeholder}
                        maxLength={200}
                        required
                      />
                    </div>
                  )}
                  <p id="source-help" className="ui-sub">Reuse a source to update what you imported before instead of duplicating it.</p>
                </div>
                <div className={sheet.footer}>
                  <span className="ui-sub">Edits you made here are always kept. Anything that changed in both places waits for you to review.</span>
                  <button type="button" className="ll-button-secondary" disabled={busy} onClick={() => { setPending(undefined); setError(""); }}>Cancel import</button>
                  <button type="submit" className="ll-button" disabled={busy || sourceId === "review" || Boolean(reviewNeeded) || (!sourceId && !sourceName.trim())}>{PROVIDERS[pending.provider].actionLabel ?? "Import highlights and reflections"}</button>
                </div>
              </Panel>
            </>
          )}
        </fieldset>
        <InlineError>{error}</InlineError>
        <div role="status" aria-live="polite" className={sheet.status}>
          {stage && <p>{stage}</p>}
          {busy && stage && <progress aria-label="Import progress" />}
          {receipt && (
            <>
              <p>Import complete: {receiptSummary(receipt, receiptNoun)}.</p>
              <div className={sheet.tiles}>
                <StatTile label="New passages and reflections" tone="chart" value={(receipt.highlightsCreated + receipt.notesCreated).toLocaleString()} />
                <StatTile label="Updated" value={receipt.annotationsUpdated.toLocaleString()} />
                <StatTile label={`New ${receiptNoun?.many ?? "books"}`} tone="good" value={receipt.booksCreated.toLocaleString()} sub={`${receipt.booksReused.toLocaleString()} already here`} />
                <StatTile label="Need review" tone="mark" value={receipt.conflictsCreated.toLocaleString()} sub={receipt.conflictsCreated > 0 ? "edited here and on the reader" : "nothing to review"} />
              </div>
              {receipt.conflictsCreated > 0 && <p><a className="ll-text-link" href={href.conflicts()}>{receipt.conflictsCreated} conflicting {receipt.conflictsCreated === 1 ? "version" : "versions"} saved for review</a></p>}
            </>
          )}
        </div>
        {receipt && importedReader && approveReader && (
          <div className={sheet.automatic}>
            {approved.has(importedReader.id) ? (
              <p className="ui-sub" role="status">
                <Check size={15} aria-hidden="true" /> {importedReader.label} imports automatically whenever it's connected while Leaflogue is open. <a className="ll-text-link" href={href.settings()}>Change this in Settings</a>
              </p>
            ) : (
              <>
                <button type="button" className="ll-button-secondary" onClick={() => void approve(importedReader)}>
                  <Usb size={15} aria-hidden="true" />Import from {importedReader.label} automatically
                </button>
                <span className="ui-sub">Each time it's connected, new highlights go into the same source. If a book needs a choice, Leaflogue asks first.</span>
              </>
            )}
            <InlineError>{approvalError}</InlineError>
          </div>
        )}
      </form>
      <Panel title="Import history" actions={<a className="ui-sub" href={href.conflicts()}>Review import conflicts</a>}>
        {history.length === 0 ? (
          <p className={`ui-sub ${sheet.historyEmpty}`}>{desktop ? "No imports on this computer since Leaflogue opened." : "No imports since Leaflogue opened."}</p>
        ) : (
          <ul className={sheet.history}>
            {history.map((record) => (
              <li key={record.id}>
                <div><strong>{record.fileName}</strong><span className="ui-chip" data-tone={record.failed ? "danger" : record.review ? "mark" : "accent"}>{record.failed ? "Failed" : record.review ? "Needs a choice" : record.automatic ? "Imported automatically" : "Completed"}</span></div>
                <p className="ui-sub">{new Date(record.finishedAt).toLocaleString()}{record.sourceName ? ` · ${record.sourceName}` : ""}</p>
                {record.receipt && <p>{receiptSummary(record.receipt, record.noun)}</p>}
                {!!record.receipt?.conflictsCreated && (
                  <p><a className="ll-text-link" href={href.conflicts()}>{record.receipt.conflictsCreated} conflicting {record.receipt.conflictsCreated === 1 ? "version" : "versions"} saved for review</a></p>
                )}
                {record.review && <p><button type="button" className="ll-text-button" onClick={() => void choose(record.review!)}>Review the import from {record.review.label}</button></p>}
                {record.failed && <p className="ll-inline-error">{desktop ? "The import was rolled back. Your library was not changed." : "The import stopped before it finished. Import the same file again to finish."}</p>}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export function ImportNotifications({ history, syncConflicts = 0, updateVersion, agentSuggestions = [], onAgentSuggestionSettled, onOpen, onDismiss, onOpenImport }: {
  readonly history: readonly ImportRecord[];
  /** Preserved sync versions awaiting review; they stay listed until resolved. */
  readonly syncConflicts?: number;
  /** A verified newer version an automatic check found. */
  readonly updateVersion?: string;
  /** Changes outside agents suggested, waiting for the reader to confirm or dismiss. */
  readonly agentSuggestions?: readonly AssistantProposalCard[];
  readonly onAgentSuggestionSettled?: (id: string) => Promise<void> | void;
  /** Opening the bell is a good moment to look for anything new. */
  readonly onOpen?: () => void;
  readonly onDismiss: (id?: string) => void;
  readonly onOpenImport: () => void;
}) {
  const popover = useRef<HTMLDetailsElement>(null);
  useDetailsDismiss(popover);
  const suggested = agentSuggestions.length > 0 ? `${agentSuggestions.length.toLocaleString()} ${agentSuggestions.length === 1 ? "change" : "changes"} suggested by an agent` : "";
  const reviews = history.filter((record) => record.review).length;
  const permissions = history.filter((record) => record.permission).length;
  const waiting = syncConflicts + (updateVersion ? 1 : 0) + agentSuggestions.length + reviews + permissions;
  return (
    <details ref={popover} className="ll-notifications" onToggle={(event) => { if (event.currentTarget.open) onOpen?.(); }}>
      <summary
        className="ll-icon-button"
        aria-label={waiting > 0
          ? `Notifications, ${[syncConflicts ? syncReviewLabel(syncConflicts) : "", updateVersion ? `Leaflogue ${updateVersion} is available` : "", suggested, reviews ? `${countOf(reviews, "reader")} to review` : "", permissions ? `${countOf(permissions, "reader")} waiting for your OK` : ""].filter(Boolean).join(", ")}`
          : "Import notifications"}
        title="Notifications"
      >
        <Bell size={17} aria-hidden="true" />
        {waiting > 0 && <span className="ll-notification-count" aria-hidden="true">{waiting}</span>}
      </summary>
      <section className="ll-popover" aria-label="Import notifications">
        <div className="ll-popover-heading">
          <h2>Notifications</h2>
          <div>
            {history.length > 0 && <button type="button" className="ll-icon-button" aria-label="Clear finished notifications" title="Clear finished notifications" onClick={() => onDismiss()}><CheckCheck size={18} aria-hidden="true" /></button>}
            <button type="button" className="ll-icon-button" title="Close notifications" aria-label="Close notifications" onClick={(event) => event.currentTarget.closest("details")?.removeAttribute("open")}><X size={18} aria-hidden="true" /></button>
          </div>
        </div>
        {syncConflicts > 0 && (
          <p className="ll-popover-alert">
            <CircleAlert size={16} className="ll-status-alert" aria-hidden="true" />
            <a className="ll-text-link" href={href.syncConflicts()}>{syncReviewLabel(syncConflicts)}</a>
          </p>
        )}
        {updateVersion && (
          <p className="ll-popover-alert">
            <Download size={16} aria-hidden="true" />
            <a className="ll-text-link" href={href.settings()}>Leaflogue {updateVersion} is available</a>
          </p>
        )}
        {agentSuggestions.length > 0 && (
          <div aria-label="Suggested by an agent">
            <p className="ll-muted">{suggested}. Nothing changes until you confirm.</p>
            <ProposalCards cards={agentSuggestions} {...(onAgentSuggestionSettled ? { onSettled: onAgentSuggestionSettled } : {})} />
          </div>
        )}
        {history.length === 0 ? (
          syncConflicts === 0 && !updateVersion && agentSuggestions.length === 0 && <p className="ll-muted">All caught up.</p>
        ) : (
          <ul>
            {history.slice(0, 10).map((record) => (
              <li key={record.id}>
                <div>
                  {record.failed || record.review || record.permission ? <CircleAlert size={16} className="ll-status-alert" aria-hidden="true" /> : <Check size={16} className="ll-status-ok" aria-hidden="true" />}
                  <p>{record.fileName}</p>
                  <button type="button" className="ll-icon-button" aria-label={`Dismiss ${record.fileName}`} title="Dismiss notification" onClick={() => onDismiss(record.id)}><X size={16} aria-hidden="true" /></button>
                </div>
                <p className="ll-muted">{recordSummary(record)}</p>
                {record.review && (
                  <button
                    type="button"
                    className="ll-text-button"
                    onClick={(event) => {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      startImport({ kind: "reader", reader: record.review! });
                    }}
                  >
                    Review import
                  </button>
                )}
                {record.permission && <AllowReading reader={record.permission} onAllowed={() => onDismiss(record.id)} />}
              </li>
            ))}
          </ul>
        )}
        <div className="ll-popover-footer">
          <button
            type="button"
            className="ll-text-button"
            onClick={(event) => {
              event.currentTarget.closest("details")?.removeAttribute("open");
              onOpenImport();
            }}
          >
            <History size={16} aria-hidden="true" />Import history
          </button>
        </div>
      </section>
    </details>
  );
}

function syncReviewLabel(count: number): string {
  return `${count} synced ${count === 1 ? "version" : "versions"} to review`;
}

function Version({ title, data }: { readonly title: string; readonly data: ImportAnnotation }) {
  return (
    <section className="ll-conflict-version">
      <h3>{title}</h3>
      <blockquote>{data.text || "No quote text"}</blockquote>
      {readablePlace(data.location) && <p className="ll-muted ll-conflict-note">{readablePlace(data.location)}</p>}
      {data.note && (
        <div>
          <p className="ll-muted">Reflection</p>
          <p>{data.note}</p>
        </div>
      )}
    </section>
  );
}

function Review({ conflict, onResolved }: { readonly conflict: ImportConflict; readonly onResolved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function choose(resolution: "keep-local" | "use-incoming") {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await window.leaflogue.imports.resolveConflict({ id: conflict.id, resolution });
      await onResolved();
    } catch {
      setError("This review could not be saved. The source may have changed; reopen the review and check the current version.");
      setPending(false);
    }
  }
  return (
    <article>
      <div className="ll-conflict-heading">
        <div>
          <h2>{conflict.bookTitle}</h2>
          <p className="ll-muted">{conflict.kind === "note" ? "Reflection" : "Highlight"} from {conflict.sourceName}</p>
        </div>
        <button className="ll-button-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close review" : "Compare versions"}</button>
      </div>
      {open && (
        <>
          <Version title="Your current version" data={conflict.local} />
          <div className="ll-conflict-versions">
            <Version title="Previously accepted source" data={conflict.base} />
            <Version title="Incoming source version" data={conflict.incoming} />
          </div>
          <p className="ll-muted ll-conflict-note">
            Keeping your version remembers the new source state but preserves your edit. Accepting the incoming version
            replaces this imported {conflict.kind} only. Nothing else is changed.
          </p>
          <div className="ll-conflict-actions">
            <button className="ll-button-secondary" disabled={pending} onClick={() => void choose("keep-local")}>Keep my version</button>
            <button className="ll-button" disabled={pending} onClick={() => void choose("use-incoming")}>{pending ? "Saving…" : "Accept incoming source"}</button>
          </div>
        </>
      )}
      <InlineError>{error}</InlineError>
    </article>
  );
}

export function ConflictsPage() {
  const [conflicts, setConflicts] = useState<readonly ImportConflict[]>();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setConflicts(await window.leaflogue.imports.listConflicts());
    } catch {
      setConflicts((current) => current ?? []);
      setError("Leaflogue could not load import conflicts.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLibraryRefresh(load);
  return (
    <>
      <PageHeader
        title="Review import changes"
        subtitle="Edited here and changed in the source. Both versions are kept until you choose."
        actions={<ImportTrigger className="ll-button-secondary">Open imports</ImportTrigger>}
      />
      <InlineError>{error}</InlineError>
      {conflicts === undefined ? (
        <Loading>Loading changes…</Loading>
      ) : conflicts.length === 0 && !error ? (
        <Empty title="No import conflicts need review." />
      ) : (
        <div className="ll-conflicts">
          {conflicts.map((conflict) => <Review key={conflict.id} conflict={conflict} onResolved={load} />)}
        </div>
      )}
    </>
  );
}
