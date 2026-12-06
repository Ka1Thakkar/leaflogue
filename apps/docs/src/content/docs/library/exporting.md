---
title: Export your library
description: Take your books, films, shows, music and games, with your quotes and reflections, as Markdown or JSON.
---

Choose **Export your library**, on the library page or in **Settings → Your
data**, then pick a format and choose **Export**. Leaflogue never uploads an
export.

## Markdown, for notes apps and AI tools

Pick **Markdown**, decide whether to include archived items, and choose a
folder. Leaflogue creates a new folder inside it, such as
`Leaflogue Markdown 2026-10-05`, containing:

- **one file per book** in a `books` folder, with each passage as a quote,
  your reflections underneath, and its tags, threads, and date;
- **one file per film, show, album, song or game**, in folders named `films`,
  `shows`, `albums`, `songs` and `games`. Each quote says where it comes from,
  such as the moment and who says it;
- **`library.md`**, everything in one file.

The files open nicely in apps like Obsidian or Logseq. `library.md`
is handy for reading your whole library at once, or for pasting into an AI
tool such as NotebookLM.

Exporting again on the same day makes a second folder rather than changing the
first, so nothing you've edited is overwritten.

## JSON, to move your library

Pick **JSON** and choose where to save the file. You get readable JSON of
everything: books, films, shows, music and games, your quotes and reflections,
how works connect (such as a show's episodes), organisation (tags, collections,
and threads), and reading history. To bring it into another Leaflogue library, choose
**Import** there and pick the JSON file. It adds to that library rather than
replacing it, and importing the same file again adds nothing. See
[Another Leaflogue library](/library/importing/#another-leaflogue-library).

## Exports are not backups

Neither export includes your settings, saved keys, or sync setup. To restore a
library exactly as it was, use a [backup](/library/backups/).
