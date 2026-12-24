import { useCallback, useEffect, useRef, useState } from "react";
import { useShortcut, useShortcutKeys } from "../shortcuts/ShortcutProvider";
import type { Work, WorkId } from "@leaflogue/contracts";
import { workLabel } from "@leaflogue/domain";
import { Select, SelectItem, SlideMarker } from "@leaflogue/ui";
import { canEditWork, useEditsEveryMedium } from "../host";
import { parseRoute, useHash } from "../router";
import { Feather } from "./icons";
import { HighlightForm, NoteForm } from "./PassageForms";
import { Dialog, InlineError, Loading } from "./shared";
import { listAllWorks } from "./works-list";
import styles from "./capture.module.css";

type Kind = "quote" | "reflection";

/** The work a page is about, if it is about one: the default place to save to. */
function useOpenWorkId(): WorkId | undefined {
  const route = parseRoute(useHash());
  return route.name === "book" ? route.bookId : route.name === "work" ? route.workId : undefined;
}

/**
 * Keep a quote or a reflection on any work, from anywhere: the header's
 * Capture button, or its shortcuts (⇧⌘N for a quote; ⌥⌘N for a reflection on
 * the work on screen). It saves to the work on screen unless told otherwise.
 */
export function CaptureButton() {
  const trigger = useRef<HTMLButtonElement>(null);
  const openId = useOpenWorkId();
  const [kind, setKind] = useState<Kind>("quote");
  const open = (next: Kind) => { setKind(next); trigger.current?.click(); };
  // However the dialog closes, the Capture button itself opens on a quote.
  const resetKind = useCallback(() => setKind("quote"), []);
  useShortcut("capture.quote", () => open("quote"));
  // A reflection needs a work to be about.
  useShortcut("capture.reflection", openId ? () => open("reflection") : undefined);
  const keys = useShortcutKeys("capture.quote");
  return (
    <Dialog label="Capture" title="Capture" icon={Feather} iconOnly pinned triggerRef={trigger} tooltip={keys ? `Capture a quote or reflection (${keys.label})` : "Capture a quote or reflection"} {...(keys ? { shortcut: keys.label } : {})}>
      {(close) => <CaptureForm initialKind={kind} onClose={close} onGone={resetKind} />}
    </Dialog>
  );
}

function CaptureForm({ initialKind, onClose, onGone }: { readonly initialKind: Kind; readonly onClose: () => void; readonly onGone: () => void }) {
  useEffect(() => onGone, [onGone]);
  const openId = useOpenWorkId();
  const [works, setWorks] = useState<readonly Work[]>();
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<WorkId>();
  const [kind, setKind] = useState<Kind>(initialKind);
  // Where other media only read (the web app, for now), capture saves to books.
  const everyMedium = useEditsEveryMedium();
  useEffect(() => {
    let active = true;
    listAllWorks().then(
      (all) => { if (active) setWorks(all.filter((work) => canEditWork(everyMedium, work)).sort((a, b) => b.updatedAt - a.updatedAt)); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [everyMedium]);
  if (failed) return <InlineError>Your library couldn't be read just now, so there is nowhere to save to. Close this and try again.</InlineError>;
  if (!works) return <Loading>Finding your works…</Loading>;
  if (works.length === 0) return <p className="ll-muted">Add a book, film or album to your library first, then capture what you want to keep from it.</p>;
  // The work on screen, else the one changed most recently.
  const work = works.find(({ id }) => id === (chosen ?? openId)) ?? works[0]!;
  return (
    <div className={styles.capture}>
      <div className={styles.kinds} role="group" aria-label="Kind">
        <SlideMarker />
        {(["quote", "reflection"] as const).map((option) => (
          <button key={option} type="button" aria-pressed={kind === option} onClick={() => setKind(option)}>
            {option === "quote" ? "Quote" : "Reflection"}
          </button>
        ))}
      </div>
      <label className="ll-label">
        Saving to
        <Select className="ll-field" aria-label="Saving to" value={work.id} onValueChange={(value) => setChosen(value as WorkId)}>
          {works.map((option) => <SelectItem key={option.id} value={option.id}>{option.title} · {workLabel(option)}</SelectItem>)}
        </Select>
      </label>
      {kind === "quote"
        ? <HighlightForm key={`quote-${work.id}`} bookId={work.id} medium={work.medium} onClose={onClose} onSaved={() => undefined} />
        : <NoteForm key={`reflection-${work.id}`} bookId={work.id} onClose={onClose} onSaved={() => undefined} />}
    </div>
  );
}
