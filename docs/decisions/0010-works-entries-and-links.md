# ADR 0010: works, entries and links for multimedia

Status: accepted by the maintainer on 29 November 2026. Applies to
`feat/multimedia-library`. SQLite migrations 22–23, book-only read scoping, the Work
contracts, typed medium adapter registry and local work persistence are implemented.
The coordinated sync upgrade and multimedia UI remain later steps.

## Context

Leaflogue's identity root is the `books` row. Every dependant references it:
highlights, notes, import provenance (`source_books`, `source_annotations`,
`import_conflicts`), collections, tags, reading-status history, reader sidecars,
sync tombstones and sync conflicts, in SQLite, PostgreSQL and Convex alike.
Multimedia adds films, shows and episodes, albums and recordings, and games, all
of which need the same quotes, reflections, organisation, status, import, sync
and export behaviour. Owner decisions on 29 November: no ratings or likes; daily
highlight drawn from a chosen set of media (default all); simple per-medium
counts in statistics, with book statistics unchanged.

## Decision

### 1. The existing root becomes the Work root

Add `medium`, `release_year` and `details_json` to the root table instead of
introducing a parallel `works` table. Existing rows become `medium = 'book'`.
Every ID and foreign key stays as it is, in all three backends.

- `medium` is one of `book`, `film`, `show`, `episode`, `album`, `recording`,
  `game`. Articles stay `book`, as captured by ADR 0008, until the article
  stage decides otherwise.
- Book-only columns (ISBN, publisher, series) are rejected on other media by
  a database trigger as well as the domain layer, so a film is never a fake book.
  Book-only behaviour (reader, Calibre, ISBN matching, reading statistics) is
  selected by medium through the WorkAdapter registry, not by ad hoc checks.
- Artwork works the same for every medium: the existing `cover_url` and cover
  cache hold a user-linked or catalogue image. The shared Cover component draws it
  inside a medium frame (book with its page block at the fore-edge, film
  perforations, album sleeve with disc, game case),
  and falls back to the typographic placeholder when there is no artwork.
- A work's medium can change at any time (maintainer decision). The change is
  one reviewed operation: after a confirmation that lists what will go, it clears
  fields the new medium cannot hold (for example ISBN when a book becomes a
  film) and tombstones links that no longer fit (for example episodes under a
  work that is no longer a show). Quotes, reflections, status history,
  organisation and IDs stay with the work. Book-only state that lives outside
  the database (reader sidecars, Calibre links) is detached, not deleted.
- Contracts gain `Work` with `medium`; `Book` remains `Work & { medium: "book" }`
  so current book code keeps its type.
- During the staged build, `Book` remains the existing book read/transport
  projection. The new discriminated `Work` contract shares its identity and
  metadata fields, and excludes book-only fields on other media. Narrowing the
  existing Book transport to include `medium` must ship with the coordinated
  sync contract 25 change (step 5), rather than changing one side of the protocol
  in this contracts-only step. There is no runtime fallback or conversion layer.
- Physical names (`books`, `book_id`) stay. Renaming them touches every query in
  three backends for no user benefit. The contracts and UI say Work.

Rejected: a new `works` table with `books` as a one-to-one extension. It
rewrites nine foreign-key tables per backend, multiplies migration and rollback
risk, and gives the same end state.

### 2. Entries: quotes and reflections reuse what exists

A quote is a highlight. A reflection is a standalone note: `notes.highlight_id`
is already nullable. Reflections join threads and tags through `thread_notes`
and `note_tags`, mirroring the highlight tables. Membership syncs on the note
upsert (`threadIds`, `tagIds`), as it already does on highlights, so no new
entity type is needed. Search gains typed results (quote or reflection) in
stage 1.

### 3. One typed link table

`work_links(id, kind, from_work_id, to_work_id, season, number, disc, position,
deleted_at, revision, …)` carries both containment (show to episode, album to
recording) and related-work links (`adaptation`, `same-story`, `sequel`,
`series`). Each link has its own identity and syncs as one new entity,
`work-link`. Concurrent additions on two devices therefore both survive. Edits
to one link use last writer wins, and unlinking leaves a tombstone. Symmetric
kinds are stored with `from < to`. A live link is unique per
`(kind, from, to)`. Containment is limited to show to episode and album to
recording; a recording may appear on many albums, while an episode has one
show (enforced by the domain layer). Linking never moves or merges writing.
Deleting a work tombstones its links.

### 4. Typed quote locations

`highlights.location_json` holds a versioned, discriminated location:
`{kind: "time", version: 1, at, speaker}`, `{kind: "scene", chapter,
character, scene}`, `{kind: "page", …}`. Legacy `source_location` book anchors
are unchanged. A refreshed source creates a new version; rematching is never
silent.

Dialogue and lyric lines reach a quote by three routes: typed or pasted, read
from the user's own subtitle or lyrics files (including lyrics embedded in music
files), or fetched from an opted-in provider (OpenSubtitles with the user's key,
a lyrics provider such as LRCLIB). Every route saves the same quote: its own
text plus a location. The saved quote never depends on the source staying
available. Opened files are read in place and never copied into the library.

### 5. Status, ratings, daily highlight, statistics

- One status machine, one `reading_status_events` table. Each medium offers a
  subset of the four states under its own labels (film: want to watch,
  watched; show: want to watch, watching, on hold, watched; and so on).
  Children (episodes, songs on an album) have no status. Event sources add
  `goodreads` and `letterboxd`.
- No ratings or likes. Imports drop them and say so in the preview.
- Daily highlight candidates are quotes whose work medium is in the chosen set.
  The set is a synced library setting (maintainer decision): daily picks
  already sync, and a device-only filter would let another device's pick
  override it. Library settings do not sync today, so this adds one small
  synced entity for library-scoped settings, with last writer wins. The config
  file stays the place to edit it, like every other setting: the app mirrors the
  synced value into `config.json`, and a hand edit there becomes the new synced
  value.
- Every other new setting (lookup switches, provider keys, cache limits) lives
  only in `config.json` on that device, as settings do today, and stays
  editable by hand.
- Statistics: book metrics and saved widgets are unchanged. Add "finished this
  year" per medium from status events, plus quote and reflection counts by
  medium. No streaks, watch time or play time.

### 6. Migration, recovery and mixed versions

- SQLite migration 22 is one transaction. It adds columns, a medium index,
  `work_links`, `thread_notes`, `note_tags` and `location_json`. It rebuilds
  `reading_status_events`, then the outbox, incoming-writer and tombstone tables
  with the new entity type, following migration 17's pattern. The existing
  pre-upgrade backup and older-build refusal apply.
- SQLite migration 23 adds retired import profiles. Converting a book to another
  medium freezes only that work's source-book, annotation and conflict provenance
  under a retired copy of each active profile. Provider record IDs and writing
  identities remain unchanged. The active profile can later import a fresh book
  through the ordinary reconciliation pipeline, while the converted work's
  writing and source history remain intact. Retired profiles are excluded from
  source selection and cannot receive another import. Migration 22 is unchanged.
- PostgreSQL gets migration 15 and Convex gets schema 18 with mutation contract
  25. Both gates are exact (ADR 0009): an older desktop stops before any
  exchange, keeps its queued changes and is told to update. Hosted web deploys
  with Convex. Upgrade the backend and desktops together. Queued work is kept in
  either order.
- The portable export format gains works, links and note memberships; older
  exports still import, and a newer export fails cleanly in an older app.
- Fetched subtitle and lyric bodies never enter this database (stage 4 keeps
  them in a separate per-device cache store).

### 7. Host capabilities

| Capability | Desktop (SQLite) | PostgreSQL sync | Convex and hosted web |
| --- | --- | --- | --- |
| Works, links, statuses, quotes, reflections | Stage 1 | Stage 1 | Stage 1 |
| Letterboxd import | Stage 1 (file) | via desktop | Stage 1 (file, like Goodreads) |
| Catalogue lookup (TMDB, IGDB, MusicBrainz) | Stage 3, device keys | n/a | Not planned |
| Dialogue search | Stage 4, local cache | n/a | Not planned |
| Reader, Calibre | Books only | n/a | As today |

## Validation (stage zero)

A local spike script, not in this repository, bundles the current storage package
and a copy with the candidate migration appended. It runs only on disposable
copies of an isolated library snapshot; the snapshot itself is opened read-only.
Results from 29 November, all 22 checks passing:

- A real library copy (schema 20 → 21 → 22):
  every existing read is identical, all 24 pre-existing tables keep their rows
  and values, every ID is unchanged, `integrity_check` and `foreign_key_check`
  are clean, and an older build refuses the upgraded file.
- New rows behave as designed: book-only fields are rejected on a film,
  containment and duplicate links are rejected, untyped locations are rejected,
  and the outbox records `work-link`, note and quote changes.
- Synthetic library (5,000 works, 45,000 passages, 5,000 reflections, sync
  enabled, 5,100 pending changes): migrates in about 80 ms. Pending changes and
  the outbox sequence survive the rebuild. Interleaved `listBooks` p50 went from
  11.2 to 12.1 ms (p95 13.4 to 13.6 ms); `getBookContents` stayed at 0.08 ms.
  This is within the proposed p50 ≤ 100 ms and p95 ≤ 200 ms local budget.

The spike found two problems:

1. **Book queries are not scoped by medium.** Unchanged `listBooks` returns a
   film. Before any non-book row can exist, stage 1 must scope every book path
   by medium: shelf, matching, statistics, daily highlight, MCP, exports and AI
   context.
2. **A `CHECK` on `json_type(...) = 'text'` passes when the key is missing**,
   because NULL counts as success. Use `IS 'text'`. The candidate is fixed.

## Still required during stage 1

PostgreSQL and Convex migrations with their tests, exercised against a separate
Convex test deployment the maintainer provides (never production), and a
two-replica test of an old client against a new backend. The synced settings
entity also needs its outbox entity type, which migration 22 should add alongside
`work-link`, so the outbox is rebuilt only once.


## Local persistence implementation — 29 November 2026

The public LocalLibrary work operations compose focused persistence modules on
one connection. Metadata and status edits reuse the book writers; quotes and
reflections reuse existing annotation mutation and reading pipelines. Work and
link lists are paged; both types of writing share the thread's 500-entry budget.
Reflection organization is carried by note revisions, and deletion cleans up
memberships and link tombstones in the same transaction.

Typed locations have a version and strict per-medium validation. Omitted location
on a quote edit retains it; null explicitly clears it. Existing book anchors are
preserved. Manual location edits detach import ownership like manual anchor edits.

A medium change has a preview and a confirmation fingerprint over the work
revision and removal set, including active import-profile bindings. Commit
recomputes it under the write lock. Changed links or writing require a fresh
review. Compatible details and relationships are retained; incompatible details,
locations and containment links are cleared/tombstoned, and writing IDs and
status history survive. Parent status initialization is recorded after returning
from a child medium.

The storage receipt reports when reader/Calibre bindings need detaching. It does
not touch files. The desktop integration must perform that detachment before
exposing the operation in the UI; original files remain on disk.

Until step 5 upgrades all sync payloads, sync rejects multimedia state rather
than dropping fields into the old protocol. Pending changes remain queued. This
intermediate guard is removed with the coordinated contract upgrade; it is not a
fallback protocol. No new work operations are exposed through the bridge yet.

Tests use public repository operations and deterministic location cases. No new
testing dependency was added, per owner direction. Migration and actual-library
checks run only on fresh copies of the isolated baseline; the installed library
and Convex are untouched.
