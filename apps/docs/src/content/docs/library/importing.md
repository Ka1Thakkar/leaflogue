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
| Kobo | `.kobo/KoboReader.sqlite` on the reader. The folder is hidden; show hidden files (usually <kbd>Ctrl</kbd>+<kbd>H</kbd>). In the web app, if `KoboReader.sqlite-wal` is beside it, choose both: your newest highlights may be in it. |
| Kindle | `documents/My Clippings.txt` on the reader. |
| KOReader | **Choose folder** and pick the reader's drive, or your books folder. |
| PocketBook or Vivlio | `system/config/books.db` (on some readers, `system/profiles/default/config/books.db`). If new highlights are missing, eject the reader properly once and try again. |
| Tolino | `notes.txt` at the top of the reader. |
| Boox | In NeoReader, export a book's notes as text. They're saved in the `note` folder: choose one `.txt`, or **Choose folder** for all of them. On a Mac or Windows PC, copy them to your computer first, or [watch a folder](#boox-exports) they sync to. |

Leaflogue notices a reader that shows up as a drive: under `/Volumes` on a
Mac, as a drive letter such as `E:` on Windows, or wherever Linux mounts it. On
Linux, it also notices a Boox and the newest Kindles, which connect like a
phone. Unlock the reader if it asks, and open its storage once in your file
manager. On a Mac or Windows PC, those readers aren't noticed: choose their
file, or [watch a folder](#boox-exports) of Boox exports.

### On Linux without a desktop environment

GNOME, KDE, Cinnamon, Xfce and most other desktops mount a reader as soon as
you plug it in and tap **Connect**. A window manager on its own, such as
Hyprland, Sway or i3, usually doesn't: the reader shows up in `lsblk` with no
mount point, and Leaflogue can't see it.

To mount it once, find it with `lsblk` and run `udisksctl mount -b /dev/sdX`
(with the device `lsblk` shows). Unmount it with `udisksctl unmount -b
/dev/sdX` before you unplug it. For automatic import, run an automounter such
as `udiskie`, which mounts readers when they're plugged in. Start it with your
session, for example with `exec-once = udiskie` in Hyprland or `exec udiskie`
in Sway and i3.

:::caution[Install it from your distribution]
Leaflogue doesn't need an automounter or any other extra software, and doesn't
install one. If you add one, install it from your distribution's official
repositories: on Arch, `sudo pacman -S udiskie` (it's in the `extra`
repository). A package from the AUR or another third-party source is a script
written by someone else that runs on your computer, often with root access, so
read it before you install it. Leaflogue can't vouch for software it doesn't
ship.
:::

Kobo passages keep their chapter and how far through the book they are, such
as "Part 2 · 41%". Kindle and Tolino files in other languages work too.

In the [web app](/web/overview/), choose the file itself, or, in Chrome or
Edge, [connect your reader's drive](#in-the-web-app). For KOReader, choose all
the `metadata.*.lua` files from your books' `.sdr` folders at once; for Boox,
choose all the exported `.txt` files, or connect the folder they're in.

## Import automatically

Once you've imported from a reader, Leaflogue can do it for you each time you
plug it in.

1. Import from your reader as above.
2. On the receipt, choose **Import from KOBOeReader automatically** (with your
   reader's name).
3. From then on, plug the reader in while Leaflogue is open. After a few
   seconds, its new highlights are imported into the same source, and the bell
   shows what was added. **Import history** marks the import **Imported
   automatically**.

If nothing changed on the reader, nothing is imported. Leaflogue never decides
anything for you: if a book might match more than one in your library, the
source was removed, or the reader now holds a different kind of file, nothing
is saved. The bell shows **Review import** instead, and Import history says
**Needs a choice**. Choose **Review import** to finish it yourself.

To stop, open **Settings → Automatic import** and
choose **Stop** beside the reader. Its highlights stay in your library.

Leaflogue recognises the reader itself, not the computer port or drive letter
it uses. Two readers of the same kind are kept apart.

### Boox exports

A Boox connects like a phone rather than a drive. Leaflogue can notice a
plugged-in Boox only on Linux. On a Mac or Windows PC, let the exports come to
your computer instead and have Leaflogue watch the folder they arrive in:

1. Get NeoReader's exports into a folder on your computer. If your Boox can
   export to cloud storage that syncs to your computer, such as Dropbox, use
   the folder it syncs into. Otherwise copy the `.txt` files over now and then.
2. On the Import page, choose **Watch a Boox folder** and pick that folder. Its
   import opens straight away.
3. After importing, choose **Import from … automatically** on the receipt.

From then on, a new or updated export is imported a few seconds after it
appears, while Leaflogue is open (or [running in the
background](#with-leaflogue-closed)). Other text files in the folder, and its
subfolders, are left alone. **Settings → Automatic import** lists the watched
folders; **Forget** one to stop.

### With Leaflogue closed

Readers import only while Leaflogue is running. In **Settings → Automatic
import**, two switches keep it running when you're not using it:

- **Keep running in the menu bar** (the tray on Windows and Linux): closing
  Leaflogue's windows leaves it there, still importing. A notification says
  what came in, and the bell lists it when you open Leaflogue again. Choose
  **Quit Leaflogue** from the icon to stop it.
- **Open in the background when you log in**: Leaflogue starts in the menu bar
  or tray without a window. This isn't offered in the Flatpak, which can't
  add itself to your desktop's startup list.

### In the web app

In Chrome or Edge, a browser tab can remember your reader's drive:

1. On the Import page, choose **Connect a reader's drive**, and pick the drive
   itself, such as KOBOeReader or Kindle. Its import opens straight away.
2. After importing, choose **Import from … automatically** on the receipt.
3. Plug the reader in while Leaflogue is open in a tab you can see, and its new
   highlights are imported as on the desktop.

Sometimes the browser wants your permission again after the reader is
unplugged. The Import page then says **Your browser needs your OK to read
Kindle again**, and for a reader that imports automatically, so does the bell.
Choose **Allow reading Kindle** in either place, and the import runs.

The web app connects Kobo, Kindle, PocketBook and Tolino drives, and KOReader
on any of them, which shows as a reader of its own. To stop, open **Settings → Automatic import**. It also lists the
drives this browser remembers; **Forget** one you no longer use.
Firefox and Safari can't connect a drive; choose the file there instead.

To watch a folder of [Boox exports](#boox-exports) in the browser, choose
**Connect a reader's drive** and pick the folder. Once you've approved it, a new
or updated export is imported while Leaflogue is open in a tab you can see.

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
