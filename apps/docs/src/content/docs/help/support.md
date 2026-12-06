---
title: Beta platforms and support
description: Where Leaflogue runs, how updates work, and how to report a security problem.
---

## Where Leaflogue runs

- **Linux** on regular PCs (x64) and Arm computers (arm64). Release notes and attached validation records say which systems were checked
  for that build. Ubuntu 24.04 is the Linux CI environment; a successful CI
  run does not establish support on every desktop distribution.
- **macOS beta target:** Apple Silicon and Intel, macOS 13 or newer, with DMG
  and ZIP packages. Both architectures require native acceptance records.
- **Windows beta target:** x64, with a per-user installer and ZIP package.
  Builds pass automated checks on Windows runners but are not tested by hand;
  reports from Windows users are welcome. Native Windows ARM64 is not yet included.

The experimental beta has automated source and native packaging checks.
Clean-desktop installation and actual screen-reader acceptance remain pending
on these targets. Mac downloads are ad-hoc signed without notarization; Windows
downloads are unsigned. No verified publisher trust is claimed. Consult the
[release notes](/start/release-notes/) before testing.

For sync, Leaflogue works with [Convex](/sync/convex/) and
[PostgreSQL](/sync/postgresql/) 16 or newer.

## Updates

Mac app bundles, Windows per-user installer builds and Linux AppImages install
signed updates in the app. Back up your library, then open
**Settings → Backups and your data → Updates** and choose **Install and
restart** when offered. If you're on 1.0.0-beta.1, install 1.0.0-beta.2 or
later by hand once; beta.1 can't find newer betas by itself.
Portable Windows ZIP/Linux tarball copies use manual downloads. See the
[update instructions](/start/install/#updates) and release compatibility notes.

## Security problems

Please report security problems privately, following the
[security policy](https://github.com/Ka1Thakkar/leaflogue/security/policy),
rather than in a public issue.

## Licence

Leaflogue is free, open-source software under the
[GNU Affero General Public License](https://github.com/Ka1Thakkar/leaflogue/blob/main/LICENSE).
