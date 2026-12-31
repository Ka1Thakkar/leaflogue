---
title: Release notes
description: What's new in Leaflogue 1.0.1 and 1.0.0, their known limits, and where to get them.
---

Downloads are on the
[Releases page](https://github.com/Ka1Thakkar/leaflogue/releases). Back up
your library before trying a beta.

## 1.0.1 (in beta)

**Leaflogue 1.0.1** is in beta as `1.0.1-beta.N`. Choose **Beta** under
**Settings → Backups and your data → Updates** to get it in the app.

- **One card for every quote.** Writing, work pages, Threads and today's
  quote show the words, then a strip with where they come from, the place and
  the tags. Open, Explain and add to thread are in the strip; the rest is
  under ⋯.
- **Places you can read.** When a book has its EPUB or PDF linked, its quotes
  show the chapter and how far through, or the PDF page, instead of the
  reader's internal location.
- **The Assistant shows its work.** Works, threads, your statistics and the
  quotes it finds show as cards from your own library. It can count what
  you've read this year, suggest what to pick up next from your shelf, and
  show suggested changes as cards you confirm or undo. See
  [The Assistant](/ai/assistant/).
- **The models your plan offers.** With a Claude or Codex subscription, the
  model list comes from your own plan, so new models appear without a
  Leaflogue update.
- **Statistics for everything you keep.** Eight more widgets: time watched,
  where things stand, works by decade, characters you quote, cast, crew,
  anime and game platforms. Panels follow the tab you're on. See
  [Statistics](/library/statistics/).
- **Steadier controls.** Pickers and tabs hold still when you choose, and long
  titles no longer push things out of place.
- **Statistics charts** show the months as columns or an area, with their
  average.
- **Medium colours** stay distinct for red- and green-blind readers.
- **Lighter to run.** The app takes about a third less space on disk, covers
  and old upgrade copies take less space, a library you don't sync grows more
  slowly, long lists of quotes use less than
  half the memory, and your statistics keep up as your library grows. Connected
  AI agents use less memory, Windows has less to do in the background, and a
  web app you host yourself loads faster over a slow connection.
- **No more freezing on big files.** Leaflogue keeps responding while it
  imports thousands of highlights or opens a long PDF.
- **A quicker first sync.** A large library, or a large import, is sent in
  groups instead of one item at a time. With Convex,
  [upgrade your deployment](/sync/convex/#upgrading-an-existing-deployment) to
  get it.
- **Web edits that stick.** With PostgreSQL, a change you make in the web app is
  no longer ignored when the same book or quote had been edited several times
  on your computer before it first synced. If you host the web app, update it
  too.
- **Beta updates work again.** Betas before 1.0.1-beta.6 stopped finding newer
  ones on 22 December. If yours can't check for updates,
  [install the newest one by hand](/start/install/) once.
- **Fixed on a Mac:** Leaflogue opens from the Dock or Finder while an AI
  agent is connected to it. Reconnect your agents after updating.
- **Safer restores and setup.** A power cut or a full disk while a library is
  being set up or upgraded no longer leaves it unable to open, and a restore
  that fails or is cut short brings back your library as it was.
- **Two copies at once.** If two copies of Leaflogue open the same new or older
  library together, the second waits a few seconds for the first to set it up
  or upgrade it. An AI agent also waits if Leaflogue has the library locked.

If you sync with Convex, update every computer to 1.0.1, then
[upgrade your deployment](/sync/convex/#upgrading-an-existing-deployment).
Until then Leaflogue says which one needs updating and keeps your edits on
this computer.

## 1.0.0

**Leaflogue 1.0.0** keeps the quotes and reflections from everything you
read, watch, play and listen to.

- **Films, shows, music and games** share your shelves, with their own pages,
  credits, episodes and tracks, lyrics and transcripts, and Letterboxd import.
  See [Films, shows, music and games](/library/films-shows-music-games/).
- **Writing** replaces Highlights: every quote and reflection, from every
  medium, as cards you can search and filter.
- **Reflections on a whole work**, not only on a passage.
- **Capture** (⇧⌘N) saves a quote or reflection from anywhere.
- **Statistics** count every medium, with a tab for each.
- **The Assistant** looks things up in your library and suggests changes for
  you to confirm, with an API key or your Claude or Codex plan. See
  [The Assistant](/ai/assistant/).
- **A new Leaflogue theme**, an Artwork setting, frosted bars, gentle motion,
  and keyboard shortcuts you can change.
- **Multiple windows**, and the reader in a window of its own.
- **Automatic import** from your e-reader: approve it once, and its new
  highlights come in whenever you plug it in. In the web app, Chrome and Edge
  can connect a reader's drive too. See
  [Import automatically](/library/importing/#import-automatically).
- **Google Sheets sync** (experimental).
- **Stable and beta update channels**, which organisations can
  [manage](/help/managed-updates/).

## Before you update

An older Leaflogue can't open a library a newer one has upgraded, so keep a
backup. If you sync with Convex, update every computer, then
[upgrade your deployment](/sync/convex/#upgrading-an-existing-deployment).

## Known limits

- The Mac app isn't notarized and the Windows app isn't signed, so your system
  may warn you before installing.
- Nobody has tested the Windows build by hand yet.
  [Tell us how it goes](https://github.com/Ka1Thakkar/leaflogue/issues/new/choose).
- Book files, reading positions and Calibre links
  [stay on each computer](/library/backups/#what-stays-on-this-computer).

Earlier releases are in the
[changelog](https://github.com/Ka1Thakkar/leaflogue/blob/main/CHANGELOG.md).
