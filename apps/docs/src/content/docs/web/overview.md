---
title: Use Leaflogue in a browser
description: Open your library from any browser, with the same works, passages and reflections as your computers.
---

The web app is Leaflogue in a browser. It shows the same library your
computers sync: read and edit passages and reflections, organise your
library, see Statistics, ask the Assistant, and import from your e-reader.
Changes reach your computers the next time they sync.

Like sync, it runs on something **you** host. There's no Leaflogue server or
account.

## Choose how to host it

| | [With Convex](/web/convex/) | [With PostgreSQL](/web/postgresql/) |
| --- | --- | --- |
| You run | Static files on any web host, plus your Convex deployment | One container beside your database |
| Good for | People who sync through Convex | People who sync through PostgreSQL |

Use the same database your computers sync with, so they share one library.
With Convex you can also [share passages](/web/sharing/) on your own website.

## What's the same

The web app uses the desktop app's own interface: the sidebar, your library,
work pages, Writing, Threads and Statistics, search (<kbd>⌘</kbd>
<kbd>K</kbd>), highlight colours, themes and page layouts.

With Convex, it has every kind of work: add and edit films, shows, music and
games, their episodes and songs, related works and pinned quotes. With
PostgreSQL, it shows your books.

## What's different

At the top right, **Saved online** replaces the sync status: every change is
saved as you make it. **Settings** has Appearance, Library, **Automatic
import**, **Account** (who you're signed in as, and **Sign out**) and
Optional AI.

A browser can't reach the files on your computer, so these stay in the
desktop app:

- Choosing a folder to import from. In the browser, choose the files
  themselves. In Chrome or Edge you can also
  [connect a Kobo, Kindle, PocketBook, Tolino or KOReader drive](/library/importing/#in-the-web-app),
  and it imports automatically when plugged in.
- The [EPUB and PDF reader](/reading/books/), [Calibre](/reading/calibre/),
  [web articles](/reading/web-articles/) and the
  [dictionary](/reading/dictionary/).
- Backups, exports and updates. Back up the database the web app uses
  instead.
- Your own themes, [custom widgets](/customise/widgets/), and the online
  lookups and lyrics for films, shows and music.
- Your own AI key: whoever hosts the web app sets it there.

## Who can sign in

Only the email addresses you allow. Everyone you allow can read and change
the whole library, so allow only yourself, or people you'd lend your books
to. Each person keeps their own page layouts.
