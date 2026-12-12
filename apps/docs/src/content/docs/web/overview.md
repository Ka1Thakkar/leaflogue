---
title: Use Leaflogue in a browser
description: Open your library from any browser, with the same books, passages, and reflections as your computers.
---

The web app is Leaflogue in a browser. It shows the same library your
computers sync: read and edit passages and reflections, organise books and
threads, see the day's highlight and your statistics, ask the AI about a
passage, and import from your e-reader. A change made in the browser reaches
your computers the next time they sync.

It is optional, and like sync it runs on something **you** host. There is no
Leaflogue server and no Leaflogue account.

## Choose how to host it

| | [With PostgreSQL](/web/postgresql/) | [With Convex](/web/convex/) |
| --- | --- | --- |
| You run | One container (or a small Node service) beside your database | Static files on any web host, plus your Convex deployment |
| Good for | People who sync through PostgreSQL | People who sync through Convex |

Use the same one your computers sync with, so all of them share one library.

## What looks the same

The web app is the desktop app's own interface, so everything you know from
your computer is where you expect it: the sidebar on the left (hide or show
it with <kbd>⌘</kbd> <kbd>B</kbd>, or <kbd>Ctrl</kbd> <kbd>B</kbd>), the
library overview, book pages, Writing, Threads, and
Statistics.

- **Films, shows, music and games.** With Convex, the library shows
  everything your computers sync, not just books. Open a film, show, album,
  song or game to read its quotes and reflections, its credits and pinned
  quote, a show's episodes, an album's tracks and related works. Find its
  quotes and reflections in Writing and search, and see one as today's quote,
  from the media you chose on your computer. Statistics counts them too. In
  the browser these pages are for reading: add, edit and link them on your
  computer. With PostgreSQL, the browser shows your books.

- **Search and commands.** Press <kbd>⌘</kbd> <kbd>K</kbd> (<kbd>Ctrl</kbd>
  <kbd>K</kbd>) or choose **Search** at the top to find works, passages,
  reflections, tags, threads, pages, and settings, and to run actions such as adding
  a book, importing a file, switching theme, or signing out. Only what works
  in a browser is offered. See [getting around](/start/navigation/).
- **Customise.** Arrange the library and Statistics pages, including
  On this day, Currently reading, Pick back up, Recently kept, and Time of
  day, and place widgets below your books. Your layout is kept with your
  account, so it is the same in every browser you sign in from. It is separate
  from the layout on your computers.
- **Highlight colours.** Choose yellow, green, blue, pink or purple in a
  passage's actions. Its date and hover bar use the choice, in the theme's
  own shades. Colours sync with the rest of your library.
- **Themes.** All the built-in themes, light and dark, with the same accent
  colours and frosted bars. The choice is kept in this browser.

## What is different

At the top right, instead of the sync status you see **Saved online**: every
change is saved to your library as you make it, so there is nothing to sync.
Point at it to see who you are signed in as. **Settings** has three sections:
Appearance, **Account** (signed-in email and **Sign out**; on Convex, also
which deployment holds your library and **Use a different deployment**), and
Optional AI.

A browser cannot reach files and devices on your computer, so these stay in
the desktop app:

| In the desktop app only | In the browser instead |
| --- | --- |
| Choosing a folder, or a plugged-in e-reader, to import from | Choose the file itself, such as `KoboReader.sqlite` or `My Clippings.txt`. For KOReader or Boox, choose all their files at once. |
| [Local EPUB reader](/library/epub/), [PDF reader](/library/pdf/), and [Calibre library links](/library/calibre/) | Read linked files in the desktop app; saved library highlights and reflections remain available in the browser. |
| Backups and restores | Your library lives on your server or deployment; back that up. |
| Exporting to Markdown or JSON | Export from the desktop app. |
| Checking for and installing updates | Whoever hosts it updates the web app. |
| The themes folder, and importing or exporting theme files | Choose any built-in theme. |
| [Custom widgets](/widgets/custom-widgets/) and [widget recipes](/widgets/plugins/) | Arrange Leaflogue's own widgets. |
| [Offline English dictionary](/library/dictionary/) | Use Leaflogue desktop for bundled word definitions and synonyms. |
| Your AI key in Settings | Whoever hosts it sets the key where the web app runs. |
| Searching online for films, shows, music and games, fetching a show's episodes or an album's songs, and keeping lyrics or transcripts beside them | With Convex, add and edit them, their episodes and songs, related works and pinned quotes by hand. |

## Who can sign in

Only the email addresses you allow. Everyone you allow can read and change
the whole library, so allow only yourself, or people you would hand your
books to. Each person's page layouts are their own.

## AI in the browser

The AI uses a provider key you set where the web app runs, never in a browser.
Without one, AI features are not offered. In **Settings**, choose which of the
available providers and models to use.

The [beta.6 release](https://github.com/Ka1Thakkar/leaflogue/releases/tag/v0.1.1-beta.6) includes `Leaflogue-0.1.1-beta.6-web.zip` and `SHA256SUMS-web.txt` for static Convex hosting. PostgreSQL deployments use the repository’s server container.
