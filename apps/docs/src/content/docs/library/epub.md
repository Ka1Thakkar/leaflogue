---
title: Read an EPUB
description: Link a local EPUB, turn pages, and keep highlights and reflections beside your book.
---

Read your own EPUB and Kobo books inside the desktop app, and keep what you
highlight beside the book in your library.

## Link your book file

In the desktop app, open a book and choose **Read**. In the right-hand
**Reader** tab, choose **Attach book file** and select a DRM-free, reflowable EPUB or Kobo KEPUB file (`.epub`, `.kepub`, or
`.kepub.epub`).
Leaflogue links the original file; it does not make another copy. Keep that
file available where you attached it. If Calibre manages your books, use
[Link from Calibre](/library/calibre/) so Leaflogue can follow catalogue renames.

### If the book file moves or changes

If Leaflogue can't open the linked file, the Reader tab explains what happened:
the file was moved or deleted, it has changed (perhaps to a different edition),
or it can't be read. Choose **Locate file…** and pick the file in its new place.

- If it is the same edition, Leaflogue links it again and keeps your reading
  position, bookmarks and highlight locations.
- If it is a different edition, Leaflogue asks first, because your place and
  highlight locations may shift. Bookmarks that still exist in the new file are
  kept.

Books linked from Calibre show **Reconnect from Calibre** instead. You can also
choose **Unlink book file** and link the book again from scratch.

The Reader shares the side panel with the Assistant and Dictionary. Drag its
left edge to resize it, or choose **Expand context panel** for more reading
space. **Restore split view** brings the book page back beside it. The
header's rightmost button opens or closes the panel. Closing it keeps your
place. Only books get a Reader tab; films, shows, music and games get a tab for
their own source instead.

The panel's top takes a soft wash of the book's cover, as strong as your
**Artwork** setting, and the reading progress bar picks up the cover's
colour. The pages themselves keep your reader colours. When the panel is
expanded, its header shows the book's cover and title.

## Turn pages and change the display

The reader uses pages. Use the arrow keys, **Space** or **Page Down** to move
forward; **Shift+Space** or **Page Up** goes back. Mouse-wheel movement and
clicking near the left or right page edge also turn pages. Keyboard page turns
work while the Reader tab is visible, unless you are typing or using another
control, menu, list or dialog. Those keep their own keys, including
**Shift+F10**. Reading position saves automatically.

Right-click the page, or press **Shift+F10**, to open reader options over the
book. The **Book** tab starts with where you are: the chapter, page and how far
through you are. Below that, **Go to** lists the book's chapters and **Find in
this book** searches it. **Bookmarks** and **Highlights in this book** show how
many you have, and **This edition** gathers the actions for the linked file.
The **Text**, **Layout**, **Appearance** and **Presets** tabs control reading
preferences. Press **Escape** or click outside to return to the page.

The chapter list is the book's own table of contents: the EPUB's navigation,
or the PDF's outline. When a book has none, Leaflogue lists the headings it
finds in the text instead.

- **Dark mode** starts with black paper and white text. Turn it off for white
  paper and dark text.
- **Use theme colours** maps the book's colours to your app theme, adjusting
  text contrast. This is separate from the app's light/dark setting. Images
  keep their colours.

Display choices are remembered on this device. Changing text size or panel
width reflows the pages, so the page count can change while your place stays
anchored to the text. In a long book the total page count starts as an
estimate and may shift by a few pages as you read; your current page always
moves forward one page at a time. Each new chapter starts on a fresh page.

## Reading preferences

**Text** adjusts text size, weight, alignment, line and paragraph spacing,
indentation, letter and word spacing, and hyphenation. Font-family selection is
not included. Publisher settings remain available; headings and centered
dedications keep their alignment and emphasis.

Use **Layout** for side/top/bottom margins, reading width and automatic, one- or
two-column spreads. Narrow readers stay single-column. Enable **Reading progress**,
**Chapter information** or **Clock** to show them below the page while options are
closed. These indicators are off by default.

**Appearance** adds sepia and a page/app surround choice alongside dark mode and
theme colours. Theme colours take precedence over sepia. **Presets** saves named
combinations, restores publisher typography, resets preferences and optionally
keeps different preferences for this book. Turning **Use separate preferences
for this book** off keeps that book's settings, so turning it back on restores
them; choose **Forget this book's settings** to remove them. Preferences are local to this device;
they are not library data or synchronized annotations.

Changes preview immediately and repaginate around the current text location.
Your alignment, line spacing, paragraph spacing and indentation take priority
over the book's own paragraph styles, while titles, captions and verse keep
their layout.
PDFs keep their fixed layout and use zoom rather than these typography controls.
Automatic hyphenation depends on the language information and available browser
dictionaries; some embedded fonts offer only limited weight variation.

## Save highlights and reflections

Select text, then choose a colour to highlight it in that colour. One click
saves it. Selecting alone never saves a highlight, and the next selection
starts in the colour you chose last. Choose **Add reflection**, write your
thoughts, then choose **Save highlight and reflection** to keep both. A
single-word selection also offers **Define** using the
[offline dictionary](/library/dictionary/). Deselecting or turning a page
clears the selection controls.

Your first highlight in a book you haven't started marks it as **Reading**. A
message says so, with **Undo** if you'd rather keep its old status.

Saved highlights appear in your library and use the same optional library
sync as other passages. Imported highlights show in the EPUB when their text
matches one location in this edition. The reader options report how many
could not be matched. A different edition, altered quotation, or repeated
phrase may prevent a match; Leaflogue does not guess.

Point at a saved highlight, click it or right-click it to see its actions. The
menu is the same each way and laid out like a selection's: its colours, then
**Add reflection**, **Explain**, **Open in book** to find it on the book page,
and **Remove highlight**. Highlights with reflections have a margin icon;
click it to read them. Removing a highlight takes it away at once, with its
reflections, and shows **Undo** for a few seconds.

To use the keyboard instead, open reader options and expand **Highlights in
this book**. Choose a highlight to go to its page and open the same actions,
including its colour, **Add reflection** and **Remove highlight**. Press **Escape**
or choose **Cancel** to return to the page.

Click a quote to open it in a linked book file. Selecting text still lets you copy it.
You can also point at a library passage, or move to it with the keyboard, and choose
**Read in context** (the open-book icon) among its actions to open its
matching EPUB page. If you have not linked a file, link it when prompted.
Missing or ambiguous matches produce a message instead of a guessed jump.

When something goes wrong in the reader, such as a highlight that couldn't be
saved, a short message appears at the bottom of the window. Choose
**Dismiss** to close it.

## Files, backups, and limits

EPUB files, local links, and reading positions do not travel with library
sync, SQLite backups, or JSON/Markdown exports. Link the file separately on
each computer and keep your original EPUBs backed up. See
[Back up and restore](/library/backups/#epub-files-and-reading-positions).

**Unlink book file** in reader options removes the local link after
confirmation, along with your reading position, bookmarks and reviewed
highlight locations for that file, and its Calibre link if it has one. It keeps
the original file, library book, highlights, and reflections. Unlink before attaching another edition. Existing
edition-specific highlight anchors may not match a replacement file.

The reader preserves supported publisher formatting, images, and fonts while
blocking scripts and external resources. IDPF and Adobe font obfuscation is
restored locally when the book identifier permits it; otherwise the reader
uses fallback fonts. Adobe page templates are ignored. DRM, fixed-layout
fidelity, audio/video, and book-file sync are not supported
in this version. For PDFs, use the [PDF reader](/library/pdf/). EPUBs must be no larger than 50 MB; malformed or oversized
resources may also be rejected.

## Search and bookmarks

Open reader options with right-click or **Shift+F10**.
Type a word or phrase in **Find in this book**, then choose a result to open
its location. Search ignores case and shows up to 100 matches; narrow the
query to find more. Results do not create saved highlights.

Expand **Bookmarks**, then choose **Bookmark this page**. Choose a saved
entry to return or **Remove** to delete it. Bookmarks belong to the exact
linked edition, stay on this device, and are removed when the file is
unlinked. They are not included in library sync, SQLite backups, or exports.

## Explain a passage

With optional AI enabled and a provider configured in Settings, open a saved
highlight's actions and choose **Explain**. For a new selection, choose
**Save & explain**: this saves a normal library highlight, then opens the
Assistant tab. The first time, Leaflogue asks you to confirm; after that it
just does it on this computer. Cancel keeps the selection without saving it.

The Assistant uses the existing provider disclosure and first-use consent.
Selecting text alone does not save or send it. Previously accepted providers
can answer immediately after you explicitly choose Explain. Saved highlights
and reflections use normal library sync; the book file stays local.

## Review highlight locations

Reader options includes **Review highlight locations**. Choose a saved passage
to see exact-text candidates, allowing whitespace and quotation-mark differences.
Use **Preview location** to read its context, then reopen options and choose
**Use this location** to confirm it. Repeated quotations are never chosen
automatically. If no text matches, the passage remains in your library.

Reviews are local and bound to the exact EPUB edition. They do not change the
imported passage, original source location, reflections, or library revision, and do
not sync or appear in SQLite backups/exports. **Reset reviewed location** removes
the local choice. Unlinking the file removes its local reviews. A replacement
edition needs a new review.

Use Tab and Shift+Tab within reader options; Escape closes options and returns
focus to the reader.

## Highlight colours

Each highlight has one of five colours: yellow, green, blue, pink or purple.
Choose a swatch when you highlight, or in a saved highlight's actions on the
book page or in the reader; one click changes it. The date, hover bar and
reader marking all use that colour.

Every theme draws the five colours in its own shades, so a highlight keeps its
colour name when you change themes. In the Leaflogue theme they share their
hues with its accents: a deep tone marks the quote and a pale tone sits behind
the text.

Colours are saved with each highlight and sync with the rest of your library.
They are included in backups and JSON exports, and survive unlinking the file
or changing formats.

## Web articles

On desktop, choose **Add to library → Web article** and paste a public HTTPS URL.
Choose **Preview article**, review the title, source and text, then **Save article**.
The captured text opens in the same reader, with the same highlighting, reflections,
bookmarks and display settings. Only your explicit preview action retrieves a page.

Captures are text-only: scripts, remote images and login sessions are not loaded.
Pages that need JavaScript or sign-in may not be readable this way. Capturing the
same final URL again opens its original saved version, preserving your annotations.
It does not refresh an article underneath existing highlights.

The source URL and your selected quotations and reflections use ordinary library storage.
Full article text stays on the capturing computer and is excluded from ordinary
sync and database backups. Keep the `.articles` directory beside your library,
along with reader state, if you make a separate file-level recovery copy.
The web app can show synced writing but cannot capture or open full local
articles.

## Chat in the Assistant

Open the Assistant tab to start a conversation, even before selecting a quote.
The message composer stays visible while the conversation scrolls. If you scroll
up to read an earlier answer, use **Jump to latest** to return to the bottom.

### Choose who answers

The button below the message box names the model that will answer, such as
**Opus 5.5**. Click it to choose another:

- When you have more than one account, they sit on a rail down the left. Two
  accounts for the same provider are told apart by their initials.
- Type to search models across all your accounts. A tick marks the current
  one, and <kbd>⌘1</kbd>–<kbd>⌘9</kbd> (<kbd>Ctrl</kbd> on Windows and Linux)
  picks one of the first nine.
- Models that can think harder show **Effort**: **Auto**, **Low**, **Medium**
  or **High**. Auto leaves it to the model. The button shows your choice next
  to the model's name.

Your choice applies from your next message and stays for future chats; the
current conversation carries on. Settings is where you add accounts, keys and
folders. The first time you use an account, the Assistant asks before sending
anything to it.

### Read the conversation

Your messages appear as bubbles and replies as plain text. Point at a message
to copy it and see which model answered, when, and how long it took. While a
reply is on its way you can watch each lookup and, when the model shares them,
its thoughts. Afterwards they fold into one line above the reply; click it to
read them again. When a reply quotes a book whose file you've linked, the
quote's author and title become a link: choose it to open the book in the
reader at that passage.

A new chat sends only your messages and earlier replies. **Explain** starts a
conversation with the chosen quote and its details instead; the quote appears
as a two-line preview above the conversation, and you can expand it to read it
all. **New chat**, at the top of the panel, clears the conversation.
Conversations aren't kept after you close the app.

If an account's sign-in expires, the chat explains how to sign in again; the
raw details stay under **Technical details**. Choosing another model doesn't
renew an expired sign-in. See [the reading companion](/ai/gemini/) for what
the Assistant can look up and suggest.
