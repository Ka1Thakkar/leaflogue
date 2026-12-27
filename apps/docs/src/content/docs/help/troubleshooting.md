---
title: Troubleshooting
description: Common messages and what to do about them.
---

## Starting Leaflogue

**The AppImage doesn't open (Linux).** Make sure it can run as a program
(`chmod +x Leaflogue-*.AppImage`). Some distributions also need their FUSE 2
compatibility package to run AppImages. Or use the `.tar.gz` download
instead.

**"Configuration permissions must be 0600" (Linux and Mac).** Other users
could read your settings file, so Leaflogue won't use it. Fix it with
`chmod 600` on the file [Settings shows](/help/files/), for example
`chmod 600 ~/.config/leaflogue/config.json` on Linux.

**Your system blocks the app.** The Mac beta isn't notarized and the Windows
beta isn't signed. See [Install and update](/start/install/).

## Imports

| Message | What to do |
| --- | --- |
| "Leaflogue could not read that file…" | Check it's [the right file](/library/importing/#import-from-your-reader), then copy a fresh one from your reader. |
| "Leaflogue found no KOReader or Boox highlights in that folder…" | Choose the reader's drive, your books folder, or the folder with your Boox exports. |
| "Text file exceeds 16 MiB" | Split the file, or remove old clippings. |
| "The import was rolled back. Your library was not changed." | Nothing was saved. Try again, and report it if it keeps happening. |
| "Import needs attention" | Some passages changed in both places. Open **Import history** to review them. |

## Backups

| Message | What to do |
| --- | --- |
| "That backup could not be restored. Your current library was kept." | The file is damaged or isn't a Leaflogue backup. Try another. |
| "An agent or another app is still reading your library, so nothing was changed…" | Wait for your agent to finish its answer, or disconnect it, then restore again. |
| "Leaflogue could not create that backup." | Choose a folder you can write to, with free space. |

## Sync

For Convex messages, see [Sync with Convex](/sync/convex/#troubleshooting).

| Message | What to do |
| --- | --- |
| "Sync was cancelled. Unsent changes remain queued." | Nothing was lost. Choose **Sync now** again. |
| "Sync paused at its safety limit. Run it again to continue." | Choose sync again. If it keeps happening, [open an issue](https://github.com/Ka1Thakkar/leaflogue/issues). |
| **Sync failed** at the top of the window | Hover over it to see why, then select it to open sync settings. |
| "Sync stopped before data this version cannot apply…" | Another computer runs a newer Leaflogue. Update this one. |
| "Remote PostgreSQL URLs must require TLS…" | Add `?sslmode=require` to the URL. |

## Assistant

| Message | What to do |
| --- | --- |
| "The … model is busy right now…" | The provider is overloaded. Wait a minute, or choose another model. |
| "The … request hit a rate limit" | You've reached the provider's limit for now. Free tiers allow only a few requests a minute. Wait, or use a paid key. |

## Still stuck?

[Open an issue](https://github.com/Ka1Thakkar/leaflogue/issues) with what you
did and the exact message. Never include your library, keys or database
addresses.

Report security problems privately, following the
[security policy](https://github.com/Ka1Thakkar/leaflogue/security/policy).

Leaflogue is free, open-source software under the
[GNU Affero General Public License](https://github.com/Ka1Thakkar/leaflogue/blob/main/LICENSE).
