---
title: Install and update
description: Download Leaflogue for Linux, Mac or Windows, install it, and keep it up to date.
---

You don't need an account, a sync database or an AI key to use Leaflogue.
Downloads are on the
[Releases page](https://github.com/Ka1Thakkar/leaflogue/releases).

:::caution[Before you install]
Leaflogue 1.0.0 is the latest stable release, and 1.0.1 is in beta
(`1.0.1-beta.N`). Back up your library before you try a beta. The Mac app
isn't notarized by Apple and the Windows app isn't signed, so your system may
warn you before it opens. Nobody has tested the Windows
build by hand yet; if you try it, please
[say how it went](https://github.com/Ka1Thakkar/leaflogue/issues/new/choose).
:::

## Choose your download

| Your computer | Download |
| --- | --- |
| Linux PC (x64) | `x86_64.AppImage` or `x64.tar.gz` |
| Linux on Arm (arm64) | `arm64.AppImage` or `arm64.tar.gz` |
| Mac with Apple silicon (macOS 13+) | `mac-arm64` `.dmg` or `.zip` |
| Mac with Intel (macOS 13+) | `mac-x64` `.dmg` or `.zip` |
| Windows (x64) | `windows-x64` installer `.exe` or `.zip` |

Not sure which you have? On a Mac, open **About This Mac**. On Windows, open
**Settings → System → About**. On Linux, run `uname -m`.

## Install

**Mac.** Open the DMG and drag **Leaflogue** into **Applications**, then open
it from there.

**Windows.** Run the installer. Or extract the ZIP into a folder and run
`Leaflogue.exe`, keeping its files together.

**Linux.** Save the AppImage somewhere you'll keep it, such as
`~/Applications`. Allow it to run as a program in its properties (or run
`chmod +x Leaflogue-*.AppImage`), then open it. If it won't start, see
[Troubleshooting](/help/troubleshooting/#starting-leaflogue). You can use the
`.tar.gz` instead: extract it and run `leaflogue` inside.

The first time Leaflogue opens, choose **Local only** to start. Your library
lives in its own [folder](/help/files/), so replacing the app never touches
it.

## Updates

Open **Settings → Backups and your data → Updates** and choose **Check for
updates**, then **Install and restart**. Leaflogue checks every update's
signature before installing it, and a failed update leaves your current
version in place. You can also turn on a daily check; it only tells you, and
waits for you to install.

The Windows ZIP and Linux `.tar.gz` can't update themselves: download the new
version from the Releases page instead. Copies from Flathub are updated by
your software centre. On a work computer, updates may be
[managed for you](/help/managed-updates/).

If you're on a beta older than 1.0.1-beta.6 and it can't check for updates,
download the newest version from the Releases page and install it once by hand.
After that, betas update in the app again.

### Stable or beta

**Update channel** chooses **Stable**, for finished releases, or **Beta**,
for new features a few weeks early. Moving from beta to stable can offer an
older version. Leaflogue asks first, because an older version may not open a
library a newer one has upgraded. If that happens, restore the backup
Leaflogue made before the upgrade, or switch back to beta.

### If an update won't start

On a Mac, Leaflogue keeps the previous version until the new one has opened
your library. If the new one fails, it puts the old one back and tells you.
On Windows, install the previous release from the Releases page.

## Check your download (optional)

Each release lists SHA-256 checksums for its files, in the `SHA256SUMS-*.txt`
file for your system. To check a download, compare its checksum with that
list. On Linux, run `sha256sum --check --ignore-missing SHA256SUMS-x64.txt` in
the download folder. On a Mac, run `shasum -a 256 <file>`. On Windows, run
`Get-FileHash <file>` in PowerShell. Don't run a file whose checksum doesn't
match.

Next: [your first library](/start/first-library/).

## Also worth a look: BookOrbit

[BookOrbit](https://bookorbit.app) is a lovely piece of open-source work: a self-hosted home for your ebooks, PDFs, audiobooks and comics, with apps for reading and listening, and highlight sync with Kobo and KOReader. If you're looking for a place to keep and read your books across devices, do check it out.

Leaflogue has a different focus: the quotes and notes you keep, whether they came from a book, a film, a show, a song or a game. It's also meant for people who'd rather not tinker: you bring your highlights over from your e-reader as it is, and start reading through them. It's great to see people building good things for readers.
