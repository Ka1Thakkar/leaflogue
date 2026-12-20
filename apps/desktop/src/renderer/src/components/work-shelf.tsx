import { useLibraryRefresh } from "../library-changes";
import { announceAnnotationsChanged } from "./annotations-changed";
import { useCallback, useEffect, useState, type RefObject } from "react";
import type { BookOrganization, Collection, CollectionId, Tag, TagId, WorkId, WorkMedium } from "@leaflogue/contracts";
import { Menu, MenuItem } from "@leaflogue/ui";
import { href, navigate } from "../router";
import { useConfirm } from "./Confirm";
import { useContextActions } from "./ContextPanel";
import { Archive, ArchiveRestore, MoreHorizontal, Trash2 } from "./icons";
import { SearchableMultiSelect } from "./shared";
import { offerUndo } from "./undo";
import styles from "./knowledge.module.css";

/** What the shelf actions need to know about a work. */
export interface ShelvedWork {
  readonly id: WorkId;
  readonly title: string;
  readonly medium: WorkMedium;
  readonly archived: boolean;
  readonly revision: number;
}

/**
 * Archive, restore and permanent delete for any work, in its medium's words.
 * Archiving or deleting leaves for the library; restoring calls `onRestored`.
 * Render `confirmDialog` once; the palette and `ShelfMenu` share the actions.
 */
export function useShelfActions(work: ShelvedWork | undefined, { noun, onRestored, onError }: {
  /** "book", "film", "anime"… */
  readonly noun: string;
  readonly onRestored: () => Promise<void> | void;
  readonly onError: (message: string) => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const [pending, setPending] = useState(false);
  const contextWorkspace = useContextActions();
  const run = async (action: () => Promise<void>, failure: string) => {
    setPending(true);
    onError("");
    try { await action(); } catch { onError(failure); } finally { setPending(false); }
  };
  // A show's episodes live only on its page, so they go with it.
  const extra = work?.medium === "show" ? ", its episodes," : "";
  const files = work?.medium === "book" ? " Original book files are not deleted." : "";

  // Archiving hides, never removes, so it asks nothing first and offers Undo after.
  async function setShelf(archived: boolean) {
    if (!work) return;
    await run(async () => {
      const change = await window.leaflogue.library.setBookArchived({ id: work.id, archived, expectedRevision: work.revision });
      if (!archived) { await onRestored(); return; }
      navigate(href.library());
      offerUndo({
        message: `Archived “${work.title}”`,
        undo: async () => {
          await window.leaflogue.library.setBookArchived({ id: work.id, archived: false, expectedRevision: change.revision });
          announceAnnotationsChanged();
        },
        failed: `“${work.title}” couldn't be restored. Find it under Archived in your library.`,
      });
    }, `This ${noun} changed before it could be moved. Reload it and try again.`);
  }

  async function deleteArchived() {
    if (!work?.archived || !await confirm({
      title: "Delete from your library?",
      message: `“${work.title}”${extra} and its quotes and reflections will be removed from your library. This cannot be undone in Leaflogue.${files}`,
      confirmLabel: "Delete permanently",
      destructive: true,
    })) return;
    await run(async () => {
      await window.leaflogue.library.deleteBook({ id: work.id, expectedRevision: work.revision });
      contextWorkspace?.close();
      navigate(href.library());
    }, "This item changed before it could be deleted. Reload it and try again.");
  }

  return { setShelf, deleteArchived, pending, confirmDialog, noun };
}

export type ShelfActions = ReturnType<typeof useShelfActions>;

/** The "More … actions" menu: archive, or restore and delete once archived. */
export function ShelfMenu({ archived, actions }: { readonly archived: boolean; readonly actions: ShelfActions }) {
  const { setShelf, deleteArchived, pending, noun } = actions;
  const label = `More ${noun} actions`;
  return (
    // Boxed, like the header's other buttons beside it.
    <Menu trigger={<button type="button" className="ll-button-secondary ll-button-square" aria-label={label} title={label}><MoreHorizontal size={17} aria-hidden="true" /></button>}>
      {archived ? <>
        <MenuItem asChild disabled={pending} onSelect={() => void setShelf(false)}><button type="button" disabled={pending}>
          <ArchiveRestore size={16} aria-hidden="true" />Restore to library
        </button></MenuItem>
        <MenuItem asChild disabled={pending} onSelect={() => void deleteArchived()}><button type="button" className={styles.danger} disabled={pending}>
          <Trash2 size={16} aria-hidden="true" />Delete permanently
        </button></MenuItem>
      </> : (
        <MenuItem asChild disabled={pending} onSelect={() => void setShelf(true)}><button type="button" className={styles.danger} disabled={pending}>
          <Archive size={16} aria-hidden="true" />Archive {noun}
        </button></MenuItem>
      )}
    </Menu>
  );
}

/** Add or remove a work from each collection or tag whose membership differs, then return where it ends up. */
export async function changeMembership(workId: WorkId, kind: "collection" | "tag", current: BookOrganization | undefined,
  options: readonly { readonly id: string }[], next: readonly string[]): Promise<BookOrganization | undefined> {
  const before = new Set<string>(kind === "collection" ? current?.collectionIds ?? [] : current?.tagIds ?? []);
  const wanted = new Set(next);
  let organization = current;
  for (const option of options) {
    if (before.has(option.id) === wanted.has(option.id)) continue;
    organization = kind === "collection"
      ? await window.leaflogue.organization.setBookCollection({ bookId: workId, collectionId: option.id as CollectionId, included: wanted.has(option.id) })
      : await window.leaflogue.organization.setBookTag({ bookId: workId, tagId: option.id as TagId, included: wanted.has(option.id) });
  }
  return organization;
}

/** " · Quiet wonders": which of these the work is already in, visible while collapsed. */
function memberNames(options: readonly { readonly id: string; readonly name: string }[], ids: readonly string[] = []) {
  const names = options.filter((option) => ids.includes(option.id)).map((option) => option.name);
  return names.length > 0 ? <span className="ll-muted"> · {names.join(", ")}</span> : null;
}

/** The collection and tag pickers a work's details show; each only when there is something to pick. */
export function OrganizationPickers({ collections, tags, organization, disabled, onChange, collectionsRef, tagsRef, className }: {
  readonly collections: readonly Collection[];
  readonly tags: readonly Tag[];
  readonly organization: BookOrganization | undefined;
  readonly disabled: boolean;
  readonly onChange: (kind: "collection" | "tag", ids: readonly string[]) => Promise<unknown>;
  readonly collectionsRef?: RefObject<HTMLDetailsElement | null>;
  readonly tagsRef?: RefObject<HTMLDetailsElement | null>;
  readonly className?: string | undefined;
}) {
  return <>
    {collections.length > 0 && (
      <details ref={collectionsRef} className={`ll-disclosure ${className ?? ""}`}>
        <summary>Collections{memberNames(collections, organization?.collectionIds)}</summary>
        <SearchableMultiSelect inline label="Collections" disabled={disabled}
          options={collections.map((item) => ({ id: item.id, label: item.name }))}
          selected={organization?.collectionIds ?? []} onChange={(ids) => onChange("collection", ids)} />
      </details>
    )}
    {tags.length > 0 && (
      <details ref={tagsRef} className={`ll-disclosure ${className ?? ""}`}>
        <summary>Tags{memberNames(tags, organization?.tagIds)}</summary>
        <SearchableMultiSelect inline label="Tags" disabled={disabled}
          options={tags.map((item) => ({ id: item.id, label: item.name }))}
          selected={organization?.tagIds ?? []} onChange={(ids) => onChange("tag", ids)} />
      </details>
    )}
  </>;
}

/** A work's collections and tags, read together; `failed` when any part couldn't be read. */
export function useWorkOrganization(workId: WorkId) {
  const [state, setState] = useState<{ organization?: BookOrganization; collections: readonly Collection[]; tags: readonly Tag[]; failed: boolean }>({ collections: [], tags: [], failed: false });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void Promise.all([
      window.leaflogue.organization.getBook(workId),
      window.leaflogue.organization.listCollections(),
      window.leaflogue.organization.listTags(),
    ]).then(([organization, collections, tags]) => {
      if (active) setState({ ...(organization ? { organization } : {}), collections, tags, failed: false });
    }, () => { if (active) setState((current) => ({ ...current, failed: true })); });
    return () => { active = false; };
  }, [workId, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  useLibraryRefresh(reload);
  const setOrganization = useCallback((organization: BookOrganization | undefined) => setState((current) => ({ ...current, ...(organization ? { organization } : {}) })), []);
  return { ...state, reload, setOrganization };
}
