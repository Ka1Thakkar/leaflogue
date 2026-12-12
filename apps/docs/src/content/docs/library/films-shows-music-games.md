---
title: Films, shows, music and games
description: Keep lines from films, shows, albums, songs and games next to your books.
---

Your library isn't only for books. Films, shows, albums, songs and games sit
on the same shelves, each with its own page for the lines you want to keep.
You can add and change them in the desktop app, or in the
[web app](/web/overview/) when your library is on Convex. Searching online,
fetching episode and song lists, and lyrics or transcripts need the desktop app.

## Add one

In your library, choose **Add to library**, then pick what you're adding:
**Film**, **Show**, **Anime**, **Album**, **Song** or **Game**.

An anime works like any other show, with episodes and the same statuses, but
it's labelled **Anime**. To change a show you already added, edit its details
and set **Format** to **Anime**.

To save typing, start typing the title under **Search online** and matches
appear as you go. Pick the right one and Leaflogue fills in who made it, the
year, the running time, the cast and a cover. Check the details before you
save; you can change any of them. The lookup uses Wikidata and sends only
what you typed.

For a show, **Also add its episodes from TVmaze** is ticked for you, so its
episodes are added by season once the show is saved, each with the show's
cover. Only the show's TVmaze number is sent. Episodes that haven't aired yet
are left out; add them again later to pick them up.

For an album, **Also add its songs from MusicBrainz** is ticked too. Choose
the release you have, and its songs are added in order, with the album's
artist, cover and year. Only the album's title and artist are sent.

Only the title is required. You can also fill in:

- **Who made it.** The label changes with what you're adding: **Director**
  for a film, **Artist** for an album or song, **Studio** for a game. Put each
  name on its own line, or separate them with semicolons.
- **Release year**, and a **running time** for films and songs. Type minutes
  (`124`) or hours and minutes (`2:04`). For a song, type minutes and seconds
  (`3:45`).
- **Version**, such as a director's cut or a remaster, and **platforms** for
  a game.
- **Credits.** Choose **Add credit**, pick a role and type a name. Cast roles
  also ask who the person played.
- A **cover image URL**: a public `https://` link to a poster or sleeve.
  Leaflogue fetches it once and keeps a private copy on this computer.

Choose **Add film** (or **Add album**, and so on), and its page opens.

## Its page

The top of the page shows the cover, the status and who made it. With a cover
image, its colours wash the top of the page. **Settings → Appearance →
Artwork** sets how strongly.

- **Status** uses the words that fit: a film is **Want to watch** or
  **Watched**, an episode is **Not watched** or **Watched**, an album is
  **Listening** or **Listened**, and a game is **Playing** or **Finished**.
  Change it in the details panel. Each change is kept with its date, which is
  what Statistics counts.
- The top of the page names who made it: who directed and wrote a film and
  who stars in it, from the credits you added.
- Below, the lines you kept and your reflections sit together under **All**,
  or on their own under **Quotes** and **Reflections**, each tab with its count. Choose **Add quote** at the top to keep a new line, and
  mark where it comes from if you like. Every part is optional, so you can
  name who says it without a time or scene:
  - For a film or an episode, choose **Time** and enter the moment it's said,
    like `2:15` or `1:02:15`, and who says it. Or choose **Scene** and name the
    scene and the character.
  - For a song, enter the moment and who sings it.
  - For a show, enter the episode, like `S2E5` or its title. For an album,
    enter the track. For a game, enter the scene or level.
  - For a book, you can name who says it.

  The mark shows next to the quote. To change or remove it, edit the quote and
  change or empty the fields.
- **Pinned quote.** Choose the pin on any quote to keep it at the top of the
  page. Choose the pin again, or **Unpin**, to take it down. A long quote shows
  its first lines; scroll inside it to read the rest. Books can have a
  pinned quote too.
- **Write reflection** keeps your thoughts on the whole work.
- **Episodes**, on a show's page, lists its episodes by season, with how many
  you've watched. Tick an episode's box to mark it watched, or tick
  **All watched** to mark every episode at once. Choose
  **Add episode** to add the next one: it suggests the season and number. Or
  choose **Add from TVmaze**, check the show it finds is the right one, and
  choose **Add episodes**. Episodes you already have are kept as they are, so
  you can add from TVmaze again whenever new ones air. A long list gets a
  search box: type a title, or a number like `S2E5`. Each episode has its
  own page for its quotes, marked by time or scene, with the show's name and
  cover at the top. Episodes and songs live on their show's or album's page;
  to see them on your library shelf too, change **Settings → Library →
  Episodes and songs**.
- **A show keeps up with its episodes.** Watching an episode of a show you
  want to watch moves the show to **Watching**. Watching its last episode
  moves it to **Watched**, even from **On hold**. Marking the show itself
  **Watched** ticks off all its episodes. Leaflogue never moves a show
  back: unticking an episode leaves the show as it is, so change the show's
  status yourself if you're starting again.
- **Quotes and reflections from its episodes or songs** show on a show's or
  album's page too, each marked with where it's from, like **S1·E2** and the
  episode's title. Choose that mark to open the episode or song. They still
  belong to the episode or song, and are counted there.
- **Credits** lists everyone you added, grouped by role.
- **Edit details**, the pencil in the details panel, changes anything you
  entered when you added it.
- **Change medium**, at the foot of the details panel, fixes something added
  as the wrong kind of thing, such as a film entered as a book. It keeps the
  title, creators, quotes and reflections, and tells you first what the new
  medium can't keep (a running time, a quote's time mark, a book file's link).

## The side panel

Open the side panel (the rightmost button in the header) on any film, show,
album, song or game, and its first tab shows what goes with that work:

| Work | First tab | What it shows |
| --- | --- | --- |
| Song | **Lyrics** | The song's words |
| Album | **Tracks** | Its songs, by disc and track |
| Film or episode | **Transcript** | Subtitles or a transcript |
| Show | **Episodes** | Its episodes, by season |
| Game | **References** | Links you keep, like a wiki page or the script |

The **Assistant** and **Dictionary** tabs are there too. If you have a book
open in the Reader, its tab stays as well, so you can keep reading beside any
page.

### Lyrics and transcripts

Find them online, or bring your own:

- **Find online**, on a song, looks up timed lyrics on LRCLIB by the song's
  title and artist.
- **Find subtitles**, on a film or episode, searches OpenSubtitles in your
  language and lets you choose which ones to use. OpenSubtitles needs your own
  free API key from opensubtitles.com/consumers: paste it under **Settings →
  Library**, where you also choose the language. It's kept in your protected
  settings and only ever sent to OpenSubtitles.
- **Import file** takes lyrics as `.lrc` or `.txt`, and subtitles or a
  transcript as `.srt`, `.vtt` or `.txt`.
- **Paste lyrics** (or **Paste transcript**) takes text you copied. Timed
  lines, like `[01:02.50]` or `00:01:02,500 --> 00:01:04,000`, keep their times.

Timed lines show their time beside them. Once there's one, use **Replace from
file** or **Paste instead** to swap it, or the bin to remove it. Your quotes
stay either way. Lyrics and transcripts stay on this computer and are never
synced. If you'd rather not keep what's found online, turn off **Settings →
Library → Keep them on this computer**: lyrics are then fetched each time you
open them. Anything you import or paste is always kept.

**Keep a line as a quote.** Select words in the lyrics or transcript, then
choose **Keep as quote**. The quote form opens with the words and, for timed
lines, the moment they start.

**Find a quote's line.** On the work's page, choose **Show in lyrics** (or
**Show in transcript**) on a quote, or click the quote's text. The panel
scrolls to its line and lights it for a moment. A quote marked with a time
finds the line playing then; otherwise its words are matched. Opening a quote
from **Writing** does the same when its line is there.

### Tracks and episodes

These list the album's songs or the show's episodes; choose one to open its
page. A watched episode says so. Add them, and tick episodes off, on the
work's page.

### References

Choose **Add link**, paste an `https://` address and, if you like, a title.
Choosing a link asks before opening it in your browser.

## Archive or delete

The details panel shows the running time, version, platforms and description
you saved, and lets you add the work to your **Collections** and **Tags**, as
with books. To put a work away, open the **⋯** menu at the top of its page and
choose **Archive**. Archived works keep their quotes and reflections but can't
be changed until you **Restore to library**. An archived work can then be
deleted for good with **Delete permanently**. Deleting a show also deletes its
episodes; deleting an album keeps its songs, which have their own place in your
library.

## Related works

Link a book to its film, a film to its sequel, or two tellings of the same
story. On either page, choose **+** next to **Related works**, pick how they
relate, search for the other work, and choose **Link**. Each page reads the
link its own way: the film says **Adaptation of** the book, and the book says
**Adapted as** the film. Each keeps its own quotes; the link only points
across.

## Browse your shelves

Once your library has more than one kind of work, tabs along the top of the
library narrow it to **Books**, **Films** and so on. The status tabs then use
that kind's own words. **Covers** shows the shelf as a wall of covers; **Cards**
adds each work's details. Your choice is remembered.

The shelf starts in grouped order: a book series stays together in order, and
each album is followed by its songs by disc and track. Everything else sorts
by title. **Sort by** also offers recently updated, title, creator and most
quotes.

## Album tracks

Open an album and use **Tracks → Add from MusicBrainz** to add its whole
tracklist, or **Add song** for one at a time. Choose **New song**, or
**From library** to attach a song you already saved. Set its disc and track
number; the list sorts by those numbers. New songs inherit the album’s artist
and cover, which you can change on the song’s own page. A song's page names its
album at the top.

Use **Edit track** to change its disc or position. **Remove** takes it off the album but
keeps the song: it stays in your library with its quotes and reflections.
A song’s **Related works** section links back to its albums. The same
song can belong to more than one album.
