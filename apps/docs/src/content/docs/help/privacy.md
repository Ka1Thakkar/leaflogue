---
title: Privacy
description: What Leaflogue keeps, where, and when it uses the network.
---

Leaflogue is built to keep your reading private by default.

## What stays on your computer

Your books, passages, reflections, organisation, and reading history live in one
SQLite file in your [data folder](/start/files-and-settings/). Saved database
URLs, sync keys, and AI keys live in a settings file only your user account
can read. There is no account, no analytics, and no telemetry.

EPUB and PDF files stay in their original location.
Local file links, Calibre connections, and reading positions are stored beside
the library and are not uploaded by sync. Calibre's catalogue is read-only.
The EPUB reading surface blocks scripts and external network resources.

## When Leaflogue uses the network

Only in these cases, each of which you turn on or start:

- **Covers.** When a book's details include a cover address, Leaflogue
  downloads that image so it can show it. Addresses on private or local
  networks are refused.
- **Sync**, once you have set it up: when Leaflogue opens and whenever you
  choose sync, to the database you configured.
- **AI**, when you send the Assistant a message or ask it to explain a
  passage, to the provider you chose, after showing you what will be sent the
  first time. If you let it look things up in your library, only what it looks
  up for that question is sent.
- **Book lookup**, when you choose to find or fill in book details. Your search
  terms or book identifiers go to the configured catalogue providers. When
  adding a book, typing at least two characters and pausing starts a
  Google Books search automatically, with Open Library as a fallback. Your
  library and reflections are not sent with that search.
- **Film, show, music and game lookup**, when you type in **Search online**
  while adding one. The title you typed goes to Wikidata, and cover images
  come from Wikimedia Commons. Nothing else is sent.
- **Episode lists from TVmaze**, only when you add a show's episodes from
  TVmaze. Leaflogue sends the show's TVmaze number, or the show's title when
  it has to find the show first. Nothing else is sent.
- **Albums and songs from MusicBrainz**, only when you add an album's tracks
  from MusicBrainz. The album's title and artist are sent.
- **Lyrics from LRCLIB**, only when you choose **Find online** on a song. The
  song's title, artist and album are sent.
- **Subtitles from OpenSubtitles**, only when you choose **Find subtitles**,
  using the key you saved in Settings. The film or show's title, its year or
  episode, and your subtitle language are sent.
- **Web articles**, when you choose **Preview article** for an address you
  pasted. Only that page is fetched, without scripts or images.
- **Updates**, when you choose **Check for updates**, or if you enable the
  optional daily check. Leaflogue asks GitHub Releases for version metadata
  (or the mirror a [managed policy](/help/managed-updates/) names); it
  downloads an update only when you choose to install it.
- **Links** in reflections open in your web browser, after Leaflogue shows you the
  full address and you confirm.

With sync and AI turned off, Leaflogue makes no sync or AI requests at all,
and its automated tests check this.

## Imports

Your e-reader's highlights are read on your computer. Leaflogue never uploads
them and never writes to your e-reader.

## Exports and backups

Exports and backups never include your settings or saved keys.
