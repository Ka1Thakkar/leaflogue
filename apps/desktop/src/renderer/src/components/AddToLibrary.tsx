import { useState, type ReactNode } from "react";
import { getWorkAdapter } from "@leaflogue/domain";
import { Select, SelectItem } from "@leaflogue/ui";
import { href, navigate } from "../router";
import { useContextWorkspace } from "./ContextPanel";
import { BookForm } from "./BookForms";
import { ArticleForm } from "./ArticleForm";
import type { EditableMedium } from "./WorkForm";
import { AddWorkForm } from "./WorkLookup";
import styles from "./add-to-library.module.css";

/** What can be added on its own; episodes belong to a show. */
const ADDABLE_MEDIA: readonly EditableMedium[] = ["film", "show", "album", "recording", "game"];

interface FormProps {
  readonly onClose: () => void;
  readonly onBusyChange: (busy: boolean) => void;
}

/** One entry point; each source keeps its existing capture/import behavior. */
export function AddToLibrary({ onClose }: { readonly onClose: () => void }) {
  const context = useContextWorkspace();
  const [kind, setKind] = useState("book");
  const [visited, setVisited] = useState<readonly string[]>(["book"]);
  const [busy, setBusy] = useState(false);
  const formats: readonly { readonly id: string; readonly label: string; readonly form: (props: FormProps) => ReactNode }[] = [
    { id: "book", label: "Book", form: (props) => <BookForm {...props} onSaved={(book) => navigate(href.book(book.id))} /> },
    ...ADDABLE_MEDIA.map((medium) => ({
      id: medium,
      label: getWorkAdapter(medium).label,
      form: (props: FormProps) => <AddWorkForm {...props} medium={medium} onSaved={(work) => navigate(href.page(work))} />,
    })),
    ...(window.leaflogue.articles ? [{
      id: "article",
      label: "Web article",
      form: (props: FormProps) => <ArticleForm {...props} onSaved={(book) => { navigate(href.book(book.id)); context?.showReader(book.id, book.title); }} />,
    }] : []),
  ];
  return <div className={styles.capture}>
    <label className={`ll-label ${styles.typeField}`}>What are you adding?
      <Select aria-label="What are you adding?" value={kind} disabled={busy} onValueChange={(next) => {
        if (!formats.some(({ id }) => id === next)) return;
        setKind(next); setVisited((current) => current.includes(next) ? current : [...current, next]);
      }}>{formats.map(({ id, label }) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</Select>
    </label>
    {formats.filter(({ id }) => visited.includes(id)).map(({ id, label, form }) => <div className={styles.entry} key={id} hidden={kind !== id} role="region" aria-label={`Add ${label.toLowerCase()}`}>
      {form({ onClose, onBusyChange: setBusy })}
    </div>)}
  </div>;
}
