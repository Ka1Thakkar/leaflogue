---
title: Privacy
description: What Leaflogue keeps, where, and when it uses the network.
---

Leaflogue keeps your reading private by default. There's no account, no
analytics and no telemetry.

## What stays on your computer

Your library lives in one file in your [data folder](/help/files/), and your
saved keys in a settings file only your user account can read. Your book
files stay where they are, and Calibre is only ever read. Imports are read on
your computer; Leaflogue never uploads them or writes to your e-reader.
Exports and backups never include your settings or keys.

## When Leaflogue uses the network

Only for something you turned on or started, and only to the service named:

- **Sync**, to the database you set up, when Leaflogue opens and when you
  choose sync.
- **The Assistant**, to the provider you chose, when you ask it something. The
  first time, it shows you what it will send.
- **Covers**, downloaded from the address in a work's details. Addresses on
  private networks are refused.
- **Book lookup**: what you type goes to Google Books, with Open Library as a
  fallback.
- **Film, show, music and game lookup**: the title you type goes to Wikidata,
  and covers come from Wikimedia Commons.
- **Episodes from TVmaze**: the show's TVmaze number, or its title.
- **Songs from MusicBrainz**: the album's title and artist.
- **Lyrics from LRCLIB**: the song's title, artist and album.
- **Subtitles from OpenSubtitles**: the title, year or episode, and your
  language, with your own key.
- **Web articles**: only the page you preview, without scripts or images.
- **Updates**: version details from GitHub (or your organisation's
  [mirror](/help/managed-updates/)), and the update itself only when you
  install it.
- **Links** in reflections open in your browser after you confirm the
  address.

With sync and the Assistant off, Leaflogue makes no sync or AI requests at
all.
