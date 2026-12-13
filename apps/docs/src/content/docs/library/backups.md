---
title: Back up and restore
description: Save your whole library to one file and restore it later.
---

A backup is one file holding your library. Make one before big changes, and
keep copies somewhere other than this computer.

## Make a backup

Open **Settings → Backups and your data → Create backup** and choose where to
save it. The file is named like `Leaflogue-backup-2026-10-01.sqlite`, and
only your user account can read it.

## Restore a backup

Open **Settings → Backups and your data → Restore backup** and choose the
file.

:::caution
Restoring **replaces** your current library with the backup. It doesn't merge
them.
:::

Leaflogue checks the whole backup first. If it's damaged or isn't a Leaflogue
backup, nothing changes. If you use sync, the next sync after a restore
compares the restored library with your database from the start.

## What a backup holds

A backup holds every work with its details and credits, your quotes and
reflections, tags, collections and threads, and statuses with their history.
It doesn't hold your settings or saved keys.

## What stays on this computer

These stay on each computer: they don't sync, and they aren't in backups or
exports.

- Your book files, and the links to them and to Calibre.
- Reading positions, bookmarks and reader settings.
- The full text of saved web articles.
- Lyrics and transcripts.

Keep your own copies of your books or your Calibre library. To keep links,
positions, bookmarks and article text too, copy these from beside
`library.sqlite` in your [data folder](/help/files/) while Leaflogue is
closed: `library.sqlite.epubs/`, `library.sqlite.calibre.json` and
`library.sqlite.articles/`.

## Backups and exports

| | Backup | [Export](/library/exporting/) |
| --- | --- | --- |
| For | Restoring this library exactly | Reading or moving your data |
| Format | The library database (`.sqlite`) | Markdown or JSON |
| Bring it back with | **Restore backup** | JSON: **Import**. Markdown: your notes app |
