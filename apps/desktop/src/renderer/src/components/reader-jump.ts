import { createContext, useContext } from "react";
import type { BookId, HighlightId } from "@leaflogue/contracts";

/** Opens a book in the side reader at one of its highlights. Kept apart from the panel so
 * text that links into the reader doesn't load the whole panel with it. */
export type ShowReaderAt = (id: BookId, title: string, highlightId: HighlightId) => void;
export const ReaderJump = createContext<ShowReaderAt | undefined>(undefined);
export function useReaderJump() { return useContext(ReaderJump); }
