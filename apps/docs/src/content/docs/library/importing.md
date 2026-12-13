---
title: Import highlights
description: Bring highlights and reflections in from a Kobo, Kindle, KOReader, PocketBook, Tolino, or Boox reader, from Goodreads or Letterboxd, or from another Leaflogue library.
---

Leaflogue reads your reader's own highlights file. It never changes anything
on your reader, and nothing is uploaded.

## Import from your reader

1. Plug in your Kobo, Kindle, PocketBook or Tolino and open **Import**.
   Leaflogue notices the reader and offers **Import from Kobo** (or Kindle,
   and so on), and **Import from KOReader** if you use it. Otherwise choose
   the file yourself, from the table below.
2. Leaflogue shows how many books, passages and reflections it found. Nothing
   is saved yet.
3. Choose an **import source**: the device the file came from, such as "My
   Kobo Clara". Use the same one each time, so Leaflogue knows what it has
   already imported.
4. Choose **Import highlights and reflections**. If anything goes wrong,
   nothing is saved and your library is unchanged.

| Reader | Where the file is |
| --- | --- |
| Kobo | `.kobo/KoboReader.sqlite` on the reader. The folder is hidden; show hidden files (usually <kbd>Ctrl</kbd>+<kbd>H</kbd>). |
| Kindle | `documents/My Clippings.txt` on the reader. |
| KOReader | **Choose folder** and pick the reader's drive, or your books folder. |
| PocketBook or Vivlio | `system/config/books.db` (on some readers, `system/profiles/default/config/books.db`). If new highlights are missing, eject the reader properly once and try again. |
| Tolino | `notes.txt` at the top of the reader. |
| Boox | In NeoReader, export a book's notes as text. They're saved in the `note` folder: choose one `.txt`, or **Choose folder** for all of them. On a Mac, copy them to your computer first. |

On Linux, Leaflogue also notices a Boox and the newest Kindles, which connect
like a phone. Unlock the reader if it asks, and open its storage once in your
file manager.

Kobo passages keep their chapter and how far through the book they are, such
as "Part 2 · 41%". Kindle and Tolino files in other languages work too.

In the [web app](/web/overview/), choose the file itself: a browser can't
open a folder or see a plugged-in reader. For KOReader, choose all the
`metadata.*.lua` files from your books' `.sdr` folders at once; for Boox,
choose all the exported `.txt` files.

## Import again

Import the same reader whenever you have new highlights. Passages you already
have aren't duplicated. If a passage changed on the reader and you also
edited it in Leaflogue, you choose: **Keep my version** or **Accept incoming
source**. **Import history** lists past imports and anything waiting for you.

Before importing, Leaflogue shows which books are already in your library.
Under **Import into**, choose **Keep existing** to add to that book, or
**Create a separate book**. On a second synced computer, your books are
already there; importing there matches them the same way.

## Duplicates

If the same book arrives from two readers, the library page points it out.
Choose **Review** to merge the two copies. If a passage ended up in a book
twice, the book's page lists it so you can remove one. Leaflogue never merges
or deletes anything by itself.

## Goodreads

On Goodreads, open **My Books → Import and export → Export Library** and save
the CSV. In Leaflogue, choose **Import → Choose file** and pick it.

Each review becomes a reflection on its book. Your shelves **read**,
**currently-reading** and **to-read** become **Finished**, **Reading** and
**Unread**. Ratings, private notes, extra authors, custom shelves and dates
aren't imported; the preview says if your file has them. Importing a newer
export adds only what's new.

## Letterboxd

On letterboxd.com, open **Settings → Data → Export your data**. In Leaflogue,
choose **Import → Choose file** and pick the `.zip`, or one CSV inside it.

- Each review becomes a reflection on its film, with your rating as stars,
  such as ★★★★½.
- A rewatch adds another reflection to the same film. The last time you
  watched it becomes its **Watched** date.
- Your watchlist comes in as **Want to watch**.
- Films logged without a review are left out unless you tick **Also import …
  you logged or watched without a review**.

If a film with the same title is already in your library, you choose whether
to keep it or add another. Likes, tags, lists and comments aren't imported.

## Another Leaflogue library

Choose a JSON file from [Export your library](/library/exporting/).
Everything comes across: every kind of work, quotes, reflections, statuses,
collections, tags and threads. It adds to this library rather than replacing
it, so importing the same file twice adds nothing. To replace a library
exactly, restore a [backup](/library/backups/) instead.

## If a file won't import

Leaflogue turns down files that are unusually large (a text file over 16 MiB,
for example) or aren't what they claim to be. Bookmarks with no highlighted
text are skipped. If Leaflogue can't read a file, copy a fresh one from your
reader and try again.
