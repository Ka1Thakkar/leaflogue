---
title: How sync works
description: Share one library between computers using a database you set up yourself.
---

Sync is optional. With it, your computers share one library through a
database **you** set up. There's no Leaflogue server or account.

## Choose a database

| | [Convex](/sync/convex/) | [PostgreSQL](/sync/postgresql/) |
| --- | --- | --- |
| What it is | A hosted database service | A database server you run or rent |
| You need | A Convex account and a few commands | PostgreSQL 16 or newer, reachable over TLS |
| Good for | Most people | People who already run PostgreSQL |

For a small library you can also try [Google Sheets](/sync/google-sheets/),
which syncs only when you choose **Sync now**.

## What happens when you sync

- **Each computer keeps the whole library**, and works offline. Changes wait
  until the next sync.
- **Leaflogue syncs when it opens**, and whenever you choose sync at the top
  of the window or **Sync now** in Settings.
- **The top of the window shows where sync stands.** Hover for details, or
  select it to open sync settings. **Settings → Sync** shows progress while
  it runs. A large sync keeps going until it's done.
- **Everything syncs**: every work and its history, passages, reflections,
  tags, collections, threads and the daily quote. Book files, reading
  positions and lyrics [stay on each computer](/library/backups/#what-stays-on-this-computer).

Anyone with your database address or sync key can read and change your
library, so keep them like a password.

## Review synced changes

When two computers change the same passage or reflection before syncing,
Leaflogue keeps both:

- One version wins on every computer, so they all show the same library.
- The other is kept on the computer where it was written, for you to review.
- If one computer deleted something the other edited, the deletion wins and
  the edit is kept for review.

Waiting reviews appear under the bell. Open **Review synced changes** to see
both versions side by side, then **Restore this version** or **Discard this
version**. Reviews wait until you decide, and never stop syncing.
