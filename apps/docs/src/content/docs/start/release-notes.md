---
title: 1.0.0 release notes
description: What Leaflogue 1.0.0 adds, its known limits, and where to get it.
---

**Leaflogue 1.0.0** keeps the quotes and reflections from everything you
read, watch, play and listen to. Books, films, shows, anime, albums, songs and
games share one library, one Writing page, one search and the same sync.

**Release status:** betas of this release are published as `1.0.0-beta.N` on
the [Releases page](https://github.com/Ka1Thakkar/leaflogue/releases). Stable
`1.0.0` follows once clean-machine installation, updates and Orca on Linux
are checked by hand. Windows builds pass automated checks but are not tested by
a person. Back up
your library before testing a beta.

## New

### Films, shows, music and games

- Add a film, show, anime, album, song or game. Lookup uses Wikidata, and
  shows and anime list their episodes from TVmaze.
- Every work has its own page, with its cover's colours, credits by role, a
  pinned quote and your writing.
- Mark where a quote comes from: a moment in a film, a scene or episode, or a
  track.
- Tick episodes as you watch them, or mark them all at once. An album
  holds its tracks in order. Episodes and songs take their show's or album's
  cover.
- Keep lyrics, subtitles or a transcript beside a work. You can find timed
  lyrics on LRCLIB and subtitles on OpenSubtitles.
- Import films and reviews from a Letterboxd export, reviewed before anything
  is saved.
- Change a work's medium after seeing what the change clears.

### Writing and the library

- **Writing** replaces Highlights. Quotes and reflections from every medium
  appear as cards, and search marks the words it matched.
- Reflections can be about a whole work, not only a passage.
- The library opens on counts, today's quote and a shelf grouped by series,
  show and album. Today's quote can come from any medium you choose.
- An **Archived** tab, archiving with Undo, and status changes for many works
  at once. Leaflogue can also suggest statuses from what you've written.
- **Capture** (⇧⌘N) saves a quote or reflection from anywhere in the app.
- Statistics count every medium, with a tab for each.
- Exports, backups and restores carry every medium.

### The Assistant

- Answers questions about your library using the tools you allow, on every API
  provider, or with your own Claude Code or Codex subscription.
- It shows its steps and thinking, links quotes to their place in the reader,
  and can suggest changes for you to approve.
- Outside agents connected through MCP can read every medium and, if you turn
  it on, suggest changes that wait for you under the bell.

### Look and feel

- A new paper-and-ink **Leaflogue** theme with five accents and a matching
  highlight family. The earlier look is kept as **Leaflogue Legacy**.
- An **Artwork** setting chooses how strongly a cover colours its page.
- Frosted header and sidebar, a floating tab bar at phone width, and Settings
  that open over the page you were on.
- Gentle motion for pages, dialogs and menus. It stops when your system asks
  for less motion, or when you turn on **Settings → Appearance → Reduce
  motion**.
- Keyboard shortcuts for everything, customisable in Settings. Hold ⌘ to see
  them.
- The reader lists a book's real chapters, from its PDF outline, EPUB
  navigation or detected headings.

### Multiple windows

- Open independent desktop windows with **File → New Window** or **⌘N**.
  Each window keeps its own navigation while sharing the same library and sync.
- Pop the reader out into its own window. Reopen a closed window from search
  and commands, or enable **Restore windows after restart** in Settings.
- Recover saved writing drafts and follow links back to a quote's source.

### Experimental Google Sheets sync

- Set up your own spreadsheet, Google Cloud OAuth client and private Apps
  Script deployment. The setup guide includes copyable script and manifest blocks.
- Sync manually from any desktop using the same account and deployment.
  Google quotas and execution limits can interrupt large syncs. Retry to resume.
- Full-library replay passed in local simulation. Live sign-in, migration and
  uploads were exercised, while full live round-trip verification is incomplete.

### Updates

- Choose the stable or beta channel in **Settings → Backups and your data →
  Updates**.
- If you installed 1.0.0-beta.1, install 1.0.0-beta.2 or later by hand once.
  beta.1 can't find newer betas by itself; later betas update in the app.
- Organisations can set the channel with a
  [managed policy file](/help/managed-updates/).

Read more in [Films, shows, music and games](/library/films-shows-music-games/),
[the reading companion](/ai/gemini/) and [agent access](/ai/mcp/).

## Downloads and compatibility

Linux builds target x64 and ARM64 as AppImage and tarball packages. Mac builds
target Apple Silicon and Intel as DMG and ZIP; Windows builds target x64 as a
per-user installer and ZIP. Each release carries the matching Convex backend
bundle, checksums, dependency audit, SBOM and build metadata. Mac app bundles,
Windows installer builds and Linux AppImages install signed updates from
**Settings → Backups and your data → Updates**; Windows ZIP and Linux tarball copies update manually.

This release uses local SQLite schema **26**, PostgreSQL schema **20**, and
Convex schema **19**, mutation contract **26**. The desktop requires the current
contract. Install the desktop and deploy its matching Convex bundle before
syncing; edits wait locally until the versions match. See the
[backend upgrade guide](/sync/convex/#upgrading-an-existing-deployment).

An older Leaflogue can't open a library this version has upgraded. Keep a
backup before changing versions.

The Convex web app supports every medium and editing quotes, reflections,
metadata and organization. Reader files must be available separately on that host.

## Known limits

- Mac packages are ad-hoc signed without Apple notarization; Windows packages
  are unsigned. OS trust prompts may block installation.
- **Windows is not tested by a person.** Windows builds pass automated
  checks on Windows runners, but nobody has yet installed, used, updated or
  uninstalled one by hand, or tried it with Narrator. Report what you find.
- VoiceOver on Mac has been checked by hand. Clean-machine installation and
  Orca on Linux are still to be recorded before stable publication.
- Book files, reading positions and Calibre links stay on each computer and are
  not in backups or exports.

## Data and updates

The desktop needs no account. Sync, AI, lookups, cover downloads and update
checks use the network only for their documented purpose. Read
[Privacy](/help/privacy/) before enabling optional services.

Earlier releases, back to the 0.1.1 reader betas, are in the
[changelog](https://github.com/Ka1Thakkar/leaflogue/blob/main/CHANGELOG.md).
