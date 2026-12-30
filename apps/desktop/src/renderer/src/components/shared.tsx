import { useWorkspaceArtwork } from "./ArtworkWorkspace";
import { Icon, KeyHint, MultiSelect, type Crumb, type IconName, type MultiSelectProps } from "@leaflogue/ui";
import { Component, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, SlidersHorizontal, StickyNote, X, type AppIcon as LucideIcon } from "../components/icons";
import type { Book, ReadingStatus, ResolvedCoverImage, WorkId, WorkMedium } from "@leaflogue/contracts";
import { INHERITS_COVER, parentCover } from "./parent-covers";
import { MarkdownText, PlainText } from "./MarkdownText";
import { useModalDialog } from "./dismiss";
import styles from "./knowledge.module.css";
import stageSheet from "./art-stage.module.css";

/** Each medium's icon, for tabs, chips and cards. */
export const MEDIUM_ICON: Readonly<Record<WorkMedium, IconName>> = { book: "book", film: "film", show: "show", episode: "show", album: "music", recording: "music", game: "game" };
/** A status at a glance; not started yet needs no mark. */
export const STATUS_ICON: Readonly<Record<ReadingStatus, IconName | undefined>> = { unread: undefined, reading: "status-started", paused: "status-paused", finished: "status-done" };

export const authorsLabel =(authors: readonly string[]) => authors.join(", ") || "Author unknown";
/** Who made a work. A book without an author says so; a film or game with nobody named says nothing. */
export const creatorsLabel = (work: { readonly authors: readonly string[]; readonly medium?: WorkMedium }): string | undefined =>
  work.medium === undefined || work.medium === "book" ? authorsLabel(work.authors) : work.authors.join(", ") || undefined;

/** "1 book", "2 books": every noun here pluralises by adding an s. */
export const countOf = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

/** A failed action's message, announced at once; renders nothing when empty. */
export function InlineError({ children }: { readonly children?: ReactNode }) {
  return children ? <p role="alert" className="ll-inline-error">{children}</p> : null;
}

export function statusLabel(status: ReadingStatus): string {
  return status === "reading" ? "Reading" : status === "finished" ? "Finished" : status === "paused" ? "Paused" : "Unread";
}

/** Opens the shared import tool laid over whichever page is showing. */
const ImportDialogContext = createContext<(() => void) | null>(null);
export const ImportDialogProvider = ImportDialogContext.Provider;

export function useImportDialog(): () => void {
  const open = useContext(ImportDialogContext);
  if (!open) throw new Error("useImportDialog must be used inside the application shell");
  return open;
}

export function ImportTrigger({ children = "Import", className }: { readonly children?: ReactNode; readonly className?: string }) {
  const open = useImportDialog();
  return <button type="button" className={className} onClick={open}>{children}</button>;
}

/**
 * Lets a page name itself as the last steps of the header's breadcrumb, such
 * as a book's title, or a song's album and then the song.
 */
const CrumbContext = createContext<((crumbs: readonly Crumb[] | undefined) => void) | null>(null);
export const CrumbProvider = CrumbContext.Provider;

export function useCrumb(label: string | undefined, parent?: { readonly label: string; readonly href: string }): void {
  const set = useContext(CrumbContext);
  const parentLabel = parent?.label;
  const parentHref = parent?.href;
  useEffect(() => {
    if (!set) return;
    set(label === undefined ? undefined : [...(parentLabel && parentHref ? [{ label: parentLabel, href: parentHref }] : []), { label }]);
    return () => set(undefined);
  }, [set, label, parentLabel, parentHref]);
}

/** The one loading line: announced politely, muted, always an ellipsis. */
export function Loading({ children }: { readonly children: ReactNode }) {
  return <p role="status" className="ll-muted">{children}</p>;
}

/** An empty or missing state: a heading, an optional line, and any actions. */
export function Empty({ title, children, level: Heading = "h2" }: { readonly title: string; readonly children?: ReactNode; readonly level?: "h2" | "h3" }) {
  return <div className="ll-empty"><Heading>{title}</Heading>{children}</div>;
}

class PageBoundary extends Component<{ readonly children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (this.state.failed) {
      return (
        <div className="ll-empty" role="alert">
          <h2>Unable to open your library</h2>
          <p className="ll-muted">Leaflogue could not read this page. Your saved reading is unchanged.</p>
          <button className="ll-button-secondary" onClick={() => this.setState({ failed: false })}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** The button that reveals a page's secondary filters, with how many are active. */
export function FilterToggle({ open, count, controls, onToggle, iconOnly = false }: {
  readonly open: boolean;
  readonly count: number;
  readonly controls: string;
  readonly onToggle: () => void;
  /** A square icon button, for a toolbar that keeps its words to the search field. */
  readonly iconOnly?: boolean;
}) {
  return (
    <button type="button" className={`ll-button-secondary ll-filter-toggle${iconOnly ? " ll-button-square" : ""}`} aria-expanded={open} aria-controls={controls} onClick={onToggle}
      {...(iconOnly ? { "aria-label": count > 0 ? `Filters, ${count} active` : "Filters", title: "Filters" } : {})}>
      <SlidersHorizontal size={16} aria-hidden="true" />{!iconOnly && "Filters"}
      {count > 0 && <span className="ll-filter-count" aria-label={`${count} active`}>{count}</span>}
    </button>
  );
}

/**
 * The top of every page: one title size and position, one way back, one place
 * for the page's actions, so moving between pages never shifts the layout.
 */
export function PageHeader({ title, subtitle, back, actions }: {
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly back?: { readonly href: string; readonly label: string };
  readonly actions?: ReactNode;
}) {
  return (
    <header className="ll-page-header">
      <div className="ll-page-heading">
        {back && (
          <a href={back.href} className="ll-icon-button" aria-label={back.label} title={back.label}>
            <ArrowLeft size={20} aria-hidden="true" />
          </a>
        )}
        <div>
          <h1 className="ll-title">{title}</h1>
          {subtitle && <div className="ll-page-subtitle">{subtitle}</div>}
        </div>
      </div>
      {actions && <div className="ll-page-actions">{actions}</div>}
    </header>
  );
}

export function Page({ children }: { readonly children: ReactNode }) {
  return <main className="ll-page"><PageBoundary>{children}</PageBoundary></main>;
}

export function Dialog({
  label,
  title,
  children,
  secondary = false,
  icon: Icon,
  iconOnly = false,
  disabled = false,
  triggerClassName,
  presentation = "modal",
  pinned = false,
  triggerRef,
  tooltip,
  shortcut,
  returnFocusTo,
}: {
  readonly label: string;
  readonly title: string;
  readonly children: (close: () => void) => ReactNode;
  readonly secondary?: boolean;
  readonly icon?: LucideIcon;
  readonly iconOnly?: boolean;
  readonly disabled?: boolean;
  /** Replaces the trigger button's look, e.g. to sit in a menu as a labelled row. */
  readonly triggerClassName?: string;
  /** A reading companion occupies the page edge; forms keep the compact modal. */
  readonly presentation?: "modal" | "sidebar";
  /** Holds the top edge still, for contents that change height while open. */
  readonly pinned?: boolean;
  /** Lets a palette command open this dialog as if its button were pressed. */
  readonly triggerRef?: RefObject<HTMLButtonElement | null>;
  /** The trigger's tooltip, when it should say more than its label. */
  readonly tooltip?: string;
  /** The keys that open it, shown on the trigger while the modifier is held. */
  readonly shortcut?: string;
  /** Where focus goes on close, for a dialog opened from a menu row rather than its own button. */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const ownTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? ownTrigger;
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const modal = useModalDialog(open, close);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { ref: dialog } = modal;
  useLayoutEffect(() => {
    // It opened empty, so focus is on the dialog itself unless a field inside has just taken it.
    if (open && !dialog.current?.querySelector(":focus")) closeButton.current?.focus();
  }, [open, dialog]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={triggerClassName ?? (iconOnly ? "ll-icon-button" : secondary ? "ll-button-secondary" : "ll-button")}
        aria-label={label}
        title={tooltip ?? label}
        disabled={disabled}
        onClick={() => {
          // Open before the contents mount: a browser refuses focus inside a
          // closed dialog, so a form's autoFocus field would otherwise be
          // skipped in favour of the close button.
          if (modal.ref.current && !modal.ref.current.open) modal.ref.current.showModal();
          setOpen(true);
        }}
      >
        {Icon && <Icon size={iconOnly ? 17 : 18} aria-hidden="true" />}
        {!iconOnly && label}
        <KeyHint keys={shortcut} />
      </button>
      <dialog
        {...modal}
        className={presentation === "sidebar" ? "ui-companion" : `ll-dialog ${styles.dialog}`}
        data-pinned={pinned ? "" : undefined}
        aria-labelledby={open ? id : undefined}
        onClose={(event) => {
          // A close event is delivered as its own task: on a slow machine the
          // dialog may already be open again by then, and must stay open.
          if (event.currentTarget.open) return;
          setOpen(false);
          (returnFocusTo ?? trigger).current?.focus();
        }}
      >
        {/* Nothing inside until it opens: a quote card has several of these, and a page has many cards. */}
        {open && <>
          <div className={presentation === "sidebar" ? "ui-companion-heading" : styles.dialogHeading}>
            <h2 id={id}>{title}</h2>
            <button ref={closeButton} type="button" className="ll-icon-button" onClick={close} aria-label="Close dialog" title="Close dialog">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          {presentation === "sidebar"
            ? <div className="ui-companion-body">{children(close)}</div>
            : children(close)}
        </>}
      </dialog>
    </>
  );
}

/**
 * The same modal as `Dialog`, for one opened from somewhere other than its
 * own button, such as a keyboard shortcut: the caller owns `open`.
 */
export function SheetDialog({ open, title, onClose, className, children }: {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  const modal = useModalDialog(open, onClose);
  return (
    <dialog {...modal} className={`ll-dialog ${styles.dialog}${className ? ` ${className}` : ""}`} aria-labelledby={id} onClose={(event) => { if (!event.currentTarget.open) onClose(); }}>
      <div className={styles.dialogHeading}>
        <h2 id={id}>{title}</h2>
        <button type="button" className="ll-icon-button" onClick={onClose} aria-label="Close dialog" title="Close dialog">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {open && children}
    </dialog>
  );
}

/** A cover's art and accent as the custom properties the art-led styles read (`--art`, `--tint`). */
export function artStyle(art: ResolvedCoverImage | undefined): CSSProperties | undefined {
  if (!art) return undefined;
  return { "--art": `url(${JSON.stringify(art.url)})`, ...(art.accent ? { "--tint": art.accent } : {}) } as CSSProperties;
}

type ArtWashProps = { readonly style?: CSSProperties; readonly "data-art"?: "" };

/** The `ll-art-wash` props for these covers: one fills the band; several share it in equal slices, in order. */
function artWashProps(arts: readonly ResolvedCoverImage[]): ArtWashProps {
  if (arts.length === 0) return {};
  if (arts.length === 1) return { style: artStyle(arts[0]), "data-art": "" };
  const style = {
    "--art": arts.map((art) => `url(${JSON.stringify(art.url)})`).join(", "),
    "--art-size": `${100 / arts.length}% 100%`,
    "--art-position": arts.map((_, index) => `${(index / (arts.length - 1)) * 100}% 0`).join(", "),
  } as CSSProperties;
  return { style, "data-art": "" };
}

/**
 * A card's cover art for the `ll-art-wash` style: spread `props` on the card
 * and pass `onArt` to its Cover. A stable callback, as Cover asks.
 */
export function useArtWash(): { readonly props: ArtWashProps; readonly onArt: (art: ResolvedCoverImage | undefined) => void } {
  const [art, setArt] = useState<ResolvedCoverImage>();
  const onArt = useCallback((next: ResolvedCoverImage | undefined) => setArt(next), []);
  return { props: artWashProps(art ? [art] : []), onArt };
}

/**
 * The same for a card listing several works: the covers of the first `limit`
 * blended across the top. `onArtFor(id)` is each work's stable Cover callback;
 * works with no cover leave their slice to the rest.
 */
export function useArtBlend(ids: readonly string[], limit = 4): { readonly props: ArtWashProps; readonly onArtFor: (id: string) => ((art: ResolvedCoverImage | undefined) => void) | undefined } {
  const key = ids.slice(0, limit).join(" ");
  const [arts, setArts] = useState<Readonly<Record<string, ResolvedCoverImage | undefined>>>({});
  const callbacks = useMemo(() => new Map(key.split(" ").filter(Boolean).map((id) => [id, (art: ResolvedCoverImage | undefined) => setArts((current) => current[id] === art ? current : { ...current, [id]: art })] as const)), [key]);
  const shown = [...callbacks.keys()].map((id) => arts[id]).filter((art): art is ResolvedCoverImage => art !== undefined);
  return { props: artWashProps(shown), onArtFor: (id) => callbacks.get(id) };
}

/** The cover's art blurred behind the top of a page that carries artStyle and is relative and isolated. */
export function ArtStage({ art }: { readonly art?: ResolvedCoverImage }) {
  const shared = useWorkspaceArtwork(art);
  if (shared) return null;
  return <div className={stageSheet.stage} data-art-stage aria-hidden="true" />;
}

/** A work's cover, framed by its medium: a print for films, a sleeve and record for albums, a case for games. */
export function Cover({ book, onArt }: {
  /** With its id, an episode or song without art of its own wears its show's or album's. */
  readonly book: Pick<Book, "title" | "authors" | "coverUrl"> & { readonly medium?: WorkMedium; readonly id?: WorkId };
  /** The resolved art and its accent, for a page to tint itself with; undefined while there is none. Pass a stable callback. */
  readonly onArt?: (art: ResolvedCoverImage | undefined) => void;
}) {
  const [resolved, setResolved] = useState<ResolvedCoverImage>();
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  const coverElement = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = coverElement.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "240px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const borrows = !book.coverUrl && book.id !== undefined && book.medium !== undefined && INHERITS_COVER.has(book.medium);
  const [borrowed, setBorrowed] = useState<{ readonly id: string; readonly url?: string }>();
  useEffect(() => {
    if (!borrows || !visible) return;
    let active = true;
    const id = book.id as WorkId;
    void parentCover(id).then((url) => { if (active) setBorrowed({ id, ...(url ? { url } : {}) }); });
    return () => { active = false; };
  }, [borrows, visible, book.id]);
  const coverUrl = book.coverUrl ?? (borrows && borrowed?.id === book.id ? borrowed.url : undefined);
  useEffect(() => {
    let active = true;
    let pending = false;
    setResolved(undefined);
    onArt?.(undefined);
    if (!coverUrl || !visible) return () => { active = false; };
    const requestId = crypto.randomUUID();
    pending = true;
    void window.leaflogue.covers.resolve(coverUrl, requestId).then((cover) => {
      pending = false;
      if (!active || !cover) return;
      setResolved(cover);
      onArt?.(cover);
    }, () => { pending = false; });
    return () => {
      active = false;
      if (pending) void window.leaflogue.covers.cancel(requestId).catch(() => undefined);
    };
  }, [coverUrl, onArt, visible]);
  return (
    <div ref={coverElement} className={`ll-book-cover ${styles.cover}`} data-medium={book.medium ?? "book"} data-accent={resolved?.accent ? "" : undefined} style={resolved?.accent ? { "--cover-accent": resolved.accent } as CSSProperties : undefined}>
      <div className={styles.coverFace}>
        {resolved ? (
          <img src={resolved.url} alt={`Cover of ${book.title}`} onError={() => {
            setResolved(undefined);
            onArt?.(undefined);
          }} />
        ) : (
          <div className={`ll-book-placeholder ${styles.cloth}`}>
            <span className="font-reader">{book.title}</span>
            {creatorsLabel(book) && <small>{creatorsLabel(book)}</small>}
          </div>
        )}
      </div>
    </div>
  );
}

export function PassageText({
  text,
  note = false,
  generated = false,
}: {
  readonly text: string;
  readonly note?: boolean;
  readonly generated?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  // A note is the reader's Markdown; a passage is the book's own words.
  const Text = note ? MarkdownText : PlainText;
  useEffect(() => {
    const element = ref.current;
    if (!element || expanded || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setOverflows(element.scrollHeight > element.clientHeight + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);
  return (
    <div className={note ? styles.note : styles.quoteBody}>
      {/* A reflection is marked by its icon alone; the words are for screen readers. */}
      {note && (
        <span className={styles.noteLabel} title={generated ? "AI reflection" : "Reflection"}>
          {generated ? <Icon name="ask" size={14} /> : <StickyNote size={14} aria-hidden="true" />}
          <span className="sr-only">{generated ? "AI reflection" : "Reflection"}</span>
        </span>
      )}
      <Text
        ref={ref}
        id={id}
        className={`${note ? `${styles.noteText} ${generated ? styles.generatedNoteText : ""}` : `font-reader ${styles.quote}`} ${!expanded ? styles.clamped : ""}`}
        text={text}
      />
      {(overflows || expanded) && (
        <button
          type="button"
          className={styles.expand}
          aria-label={`Show ${expanded ? "less" : "more"} of this ${note ? "reflection" : "passage"}`}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show more"}
          {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}

export function SearchableMultiSelect<T extends string>(props: Omit<MultiSelectProps<T>, "formatError">) {
  return <MultiSelect {...props} />;
}
