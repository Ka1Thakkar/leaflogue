import type { UpdateBookMetadata } from "@leaflogue/contracts";

export function normalizeIsbn13(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const digits = value.replace(/[^0-9]/g, "");
  if (digits.length !== 13) return undefined;

  const sum = [...digits].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  );
  return sum % 10 === 0 ? digits : undefined;
}

export const BOOK_METADATA_LIMITS = Object.freeze({
  title: 1_000,
  author: 500,
  authors: 50,
  description: 20_000,
  publisher: 500,
  series: 500,
  seriesNumber: 40,
  language: 35,
  coverUrl: 2_048,
});

export interface NormalizedBookMetadata {
  readonly title: string;
  readonly authors: readonly string[];
  readonly description?: string;
  readonly publisher?: string;
  readonly series?: string;
  readonly seriesNumber?: string;
  readonly language?: string;
  readonly isbn13?: string;
  readonly coverUrl?: string;
}

/** Keep what the reader wrote, only trimming and collapsing whitespace. */
function displayText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

/** One normalization for every provider, so an edit means the same everywhere. */
export function normalizeLibraryMetadata(input: Omit<UpdateBookMetadata, "id" | "expectedRevision">, entityLabel: "Book" | "Work"): NormalizedBookMetadata {
  const title = displayText(input.title);
  if (!title) throw new Error(`${entityLabel} title is required`);
  if (title.length > BOOK_METADATA_LIMITS.title) throw new Error(`${entityLabel} title is too long`);
  if (!Array.isArray(input.authors) || input.authors.length > BOOK_METADATA_LIMITS.authors) throw new Error(`${entityLabel} authors are invalid`);
  const authors = [...new Set(input.authors.map((author) => {
    if (typeof author !== "string") throw new Error(`${entityLabel} authors are invalid`);
    const name = displayText(author);
    if (name.length > BOOK_METADATA_LIMITS.author) throw new Error(`${entityLabel} author is too long`);
    return name;
  }).filter(Boolean))];
  const optional = (value: string | undefined, label: string, maximum: number, collapse = true) => {
    if (value === undefined) return undefined;
    if (typeof value !== "string") throw new Error(`${entityLabel} ${label} is invalid`);
    const text = collapse ? displayText(value) : value.normalize("NFC").trim();
    if (text.length > maximum) throw new Error(`${entityLabel} ${label} is too long`);
    return text || undefined;
  };
  const description = optional(input.description, "description", BOOK_METADATA_LIMITS.description, false);
  const publisher = optional(input.publisher, "publisher", BOOK_METADATA_LIMITS.publisher);
  const series = optional(input.series, "series", BOOK_METADATA_LIMITS.series);
  const seriesNumber = optional(input.seriesNumber, "series number", BOOK_METADATA_LIMITS.seriesNumber);
  const language = optional(input.language, "language", BOOK_METADATA_LIMITS.language);
  let isbn13: string | undefined;
  if (input.isbn13 !== undefined && input.isbn13.trim()) {
    isbn13 = normalizeIsbn13(input.isbn13);
    if (!isbn13) throw new Error("ISBN-13 is invalid");
  }
  let coverUrl: string | undefined;
  if (input.coverUrl !== undefined && input.coverUrl.trim()) {
    const candidate = optional(input.coverUrl, "cover URL", BOOK_METADATA_LIMITS.coverUrl, false);
    try {
      if (!candidate) throw new Error();
      const parsed = new URL(candidate);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error();
      coverUrl = parsed.toString();
    } catch {
      throw new Error(`${entityLabel} cover URL must be an HTTPS URL without embedded credentials`);
    }
  }
  return {
    title,
    authors,
    ...(description ? { description } : {}),
    ...(publisher ? { publisher } : {}),
    ...(series ? { series } : {}),
    ...(seriesNumber ? { seriesNumber } : {}),
    ...(language ? { language } : {}),
    ...(isbn13 ? { isbn13 } : {}),
    ...(coverUrl ? { coverUrl } : {}),
  };
}

/** Existing book callers keep the same metadata rules and error vocabulary. */
export function normalizeBookMetadata(input: Omit<UpdateBookMetadata, "id" | "expectedRevision">): NormalizedBookMetadata {
  return normalizeLibraryMetadata(input, "Book");
}
