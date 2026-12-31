# Releasing Leaflogue

How releases are made, what they promise, and how each platform is validated.
This page replaces the separate release process, release policy, support policy
and validation checklists.

- [Release process](#release-process)
- [Release policy](#release-policy)
- [Support policy](#support-policy)
- [Cross-platform beta validation](#cross-platform-beta-validation)
- [Clean Linux release validation](#clean-linux-release-validation)

## Release process

Leaflogue has two channels, read from the version string: `1.2.3` is stable
and `1.2.3-beta.4` is beta. Readers choose a channel in Settings; a
[managed policy](../apps/docs/src/content/docs/help/managed-updates.md) can
pin it. Every release is built by one reusable workflow,
`.github/workflows/release-build.yml`, which builds one exact commit at one
version on every platform, attests the packages, and signs the update feeds.
The version is stamped into the desktop package at build time, so the
checked-in version only sets which release the betas lead to.

### Scheduled betas

`.github/workflows/beta-scheduled.yml` runs daily (and on dispatch):

1. It does nothing when the repository variable `PAUSE_BETA` is `true`, or
   when `main` is still at the commit of the latest published beta (dispatch
   with **force** to rebuild anyway).
2. It numbers the beta with `scripts/release-plan.mjs next-beta`: the desktop
   version's `X.Y.Z`, or the patch after the latest stable once that has
   shipped, and the next free `-beta.N`, counting drafts left by failed runs.
3. It runs the full check and production audit, builds Linux x64/ARM64, Mac
   ARM64/Intel and Windows x64 on native runners, signs the beta feeds, and
   publishes a prerelease that is never marked latest.
4. It turns older stable and beta releases back into drafts, keeping the two
   latest of each: the current one, and the one before it to go back to.
   Versions before 1.0.1-beta.6 can't find a beta once GitHub's list of
   releases passes 1 MB. The files and tags stay. To bring a release back until
   the next beta, run `gh release edit <tag> --draft=false --latest=false`;
   without `--latest=false`, GitHub may offer an old stable as the latest.

Runs never overlap, and share the `leaflogue-release` queue with stable
promotion. A failed run leaves its draft; delete it before retrying that
number, or let the next run take the following number.

Betas use ad-hoc Mac signing without notarization and unsigned Windows
packages, and their notes say so.

### Stable releases

`.github/workflows/release-stable.yml` (dispatch only) promotes the latest
published beta, or a named one that isn't hidden. It rebuilds that beta's
exact commit at the version the beta led to (`1.0.0-beta.3` becomes `1.0.0`),
so stable never ships code beta users haven't run. It signs both stable and
beta feeds, so beta installs move up to it too, and leaves the release as a
**draft**. A maintainer records the gates below, replaces the notes with the
release notes, and publishes it as the latest release.

### Repository settings the workflows need

- Environment `beta-release`: holds `LEAFLOGUE_BETA_UPDATE_SIGNING_KEY` and
  allows the `main` branch (scheduled betas run there).
- Environment `release`: holds `LEAFLOGUE_UPDATE_SIGNING_KEY`, allows `main`,
  and should require a maintainer's approval, so every stable signing is a
  deliberate act.
- Variable `PAUSE_BETA`: set to `true` to pause scheduled betas.

Stable Linux update manifests use the separately protected release environment
and Ed25519 key described in [ADR 0007](decisions/0007-signed-updates-and-flathub.md).
Verify environment protection, the offline key backup and final signing evidence
before enabling that path. Never put signing credentials in source or release
assets. Store source provenance and third-party notices with each release.

A stable release needs every gate below for its exact tagged source. The betas
were published with the human checks deferred; that exception never applies to
a stable release. CI never ticks a human check.

- [ ] Pass full CI and native packaging/MCP checks for the exact public source.
- [ ] Retain every target's checksums, SBOM, audit and build-input records.
- [ ] Rescan the final public source and extracted release artifacts for secrets.
- [x] Record clean-machine install, import, backup/restore, restart, update and
      uninstall acceptance on Linux x64/ARM64 and Mac ARM64/Intel
      (procedures: [beta validation](#cross-platform-beta-validation),
      [clean Linux validation](#clean-linux-release-validation)): confirmed by
      the maintainer for 1.0.0, 20 December 2026.
- [x] Record keyboard-only and actual Orca acceptance: confirmed by the
      maintainer for 1.0.0, 20 December 2026.
- [x] VoiceOver acceptance: confirmed by the maintainer, 6 December 2026.
- [x] Record the Gatekeeper prompts users will see: confirmed by the
      maintainer for 1.0.0, 20 December 2026.

**Windows is shipped untested by hand.** The maintainer has no Windows
machine, so Windows x64 releases rely on native CI (packaging, launch and MCP
checks on Windows runners). Install, SmartScreen, update, uninstall and
Narrator checks are not performed, and the release notes and install guide say
so. Record them here if a tester reports them; until then this is a known gap,
not a gate.
- [ ] Review the built-in subscription models against the current CLIs
  ([Model names in chat](configuration.md#model-names-in-chat)).
- [ ] Review final tagged CI, release notes and checksums, then publish.

### Update feeds

`scripts/sign-release-feeds.sh` signs five manifests per channel (Linux
x64/ARM64, Mac ARM64/Intel, Windows x64) from the exact files uploaded to the
draft. Betas carry beta feeds; stable releases carry both. Each key lives in
its own environment and is never included in source, logs, or release files.
Keep offline backups; the public keys are compiled into
`apps/desktop/src/main/update-keys.ts`. Rotate with an overlap release so
installed copies continue to trust updates.

Moving between channels never weakens these checks. A channel switch may
offer an older release (beta back to stable) only on the check that follows
the reader's choice, and the app asks first. Routine checks still refuse a
feed that goes backwards on the build's own channel.

Before publishing, verify each manifest/signature pair with the compiled public
key and verify its exact filename, platform, architecture, size, version, and
SHA-512 against the uploaded artifact. Keep beta and stable channels separate.
The existing stable Linux signing key does not authorize beta manifests.

The native smoke tests upgrade isolated fixture installations using the real
Mac ZIP/Windows installer and preserve a separate profile sentinel. They do not
replace human clean-desktop or screen-reader acceptance.

## Release policy

Leaflogue's Linux downloads are community builds without an operating-system
code-signing certificate. AppImage updates use Leaflogue's Ed25519 signature,
not an Electron or OS certificate. [ADR 0007](decisions/0007-signed-updates-and-flathub.md)
supersedes the earlier manual-download-only policy.

### What a candidate contains

For each architecture being offered, provide an AppImage and tarball, a
SHA-256 manifest, a CycloneDX SBOM, a production dependency-audit report,
build-input metadata, third-party notices, and the matching Convex backend
bundle. Check the files themselves before distributing them; a successful
source build alone is not artifact verification.

The production dependency audit must contain no high or critical findings.
Also review the Electron runtime's advisories: its package is a development
dependency, but its binary is shipped to readers.

### Updates require a reader's choice

The optional daily setting checks for metadata only. Downloading and installing
an update requires **Install and restart**. The AppImage verifies the signed
manifest against a public key compiled into the app, then checks the payload's
size, SHA-512, version, architecture, and channel before replacing itself.
Tarball installations report that an update exists but do not replace themselves.

The signing key belongs in the protected GitHub `release` environment. It must
not appear in source, logs, screenshots, or release assets. Final releases
include the stable update manifests and their signatures. A validation draft
without them is not an update feed and must say so.

`npm run verify:release-policy --workspace @leaflogue/desktop` rejects the
`electron-updater` dependency, Electron Builder publishing, external Builder
configuration, and Electron `autoUpdater` calls. It permits Leaflogue's own
reviewed updater; it does not permit installation without a reader's choice.

### Before the first public release

Run the source quality gate and production audit, validate both artifact sets,
scan the final source and extracted assets, and record the results. Complete
the clean Linux desktop and screen-reader checks in
[clean-linux-validation.md](#clean-linux-release-validation). Do not mark a check as
passed from unit tests or container coverage when it requires a human desktop.

A draft candidate may hold artifacts for these checks. Keep it a draft and do
not create the final `v0.1.0` tag until the remaining release gates are met.
Flathub submission follows a validated candidate; until there is a listing,
the install guide leads with direct downloads.

## Support policy

Status: experimental beta. The targets below have automated checks; they are
not a claim of completed clean-machine or screen-reader acceptance.

### Desktop beta targets

| Platform | Architecture | Downloads | Update path |
| --- | --- | --- | --- |
| Linux | x64, ARM64 | AppImage, tarball | In-app signed updates for AppImage; tarballs are manual |
| macOS 13+ | Apple Silicon, Intel | DMG, ZIP | In-app signed updates for an app moved to Applications |
| Windows | x64 | Per-user NSIS installer, portable ZIP | In-app signed updates for installer builds; portable ZIPs are manual |

Linux CI uses Ubuntu 24.04; native container checks additionally exercise
Linux ARM64. No blanket acceptance claim is made for other distributions,
desktop sessions, or all supported OS versions. Actual clean-desktop and
Orca/VoiceOver/Narrator records remain pending in
the [release process](#stable-releases).

Mac packages are ad-hoc signed without Apple notarization; Windows packages are
unsigned. The maintainer approved experimental distribution with those limits.
An Ed25519-signed update manifest authenticates the update bytes; it does not
establish Apple/Windows publisher trust. There are no published package-manager
or app-store distributions.

### Databases for sync and self-hosting

- **PostgreSQL:** major versions 16 and newer that the PostgreSQL project still
  supports. Connections to non-loopback servers must use TLS.
- **Convex:** the cloud service or a self-hosted backend running a Leaflogue
  function bundle matching the desktop's current protocol: schema 20 and
  mutation contract 27. Update the desktop and deploy its matching backend
  bundle before syncing. Other contracts are rejected before exchanging data.

Sync and the self-hosted web client are implemented and optional. They require
the configuration described in the guides; release validation records must
state which provider and runtime checks were actually run.

### Upgrades

- Local SQLite libraries upgrade forward automatically when a newer release
  opens them. Each migration runs in one transaction, and a failed migration
  leaves the library at its previous schema.
- Before migrating, Leaflogue saves the library as the previous release left it,
  beside the library as `library.before-upgrade.schema-<N>.sqlite`, keeping the
  two most recent. It is an ordinary backup that the previous release can
  restore; if it cannot be written, the library stays closed and unmigrated.
  A copy left unfinished by a crash or a power cut is removed the next time the
  library opens, once it is an hour old.
- A pre-upgrade copy is compressed to `library.before-upgrade.schema-<N>.sqlite.gz`
  once it is a week old. Until then it stays as written, because undoing a Mac
  update puts it back in the previous release, which may not read a compressed
  one. Restore accepts both; a release before 1.0.1 needs it unpacked first
  (`gunzip`).
- The first beta has no long-term compatibility guarantee. Consult the exact
  release notes before opening an older development library. JSON exports can
  be imported into another library; they merge data rather than restoring a
  previous database file.
- Older builds refuse to open a newer library, configuration, or remote schema
  rather than guessing. Keep a backup before downgrading.

### Security fixes

- Before `v1.0.0`, only the latest release receives fixes.
- From `v1.0.0`, the latest minor release receives all fixes, and the previous
  minor release receives security fixes for three months after its successor
  ships.
- Vulnerabilities are reported and disclosed as described in
  [`SECURITY.md`](../SECURITY.md).

## Cross-platform beta validation

The first beta targets Linux x64/ARM64, Mac Apple Silicon/Intel (macOS 13+),
and Windows x64. Windows human acceptance initially targets Windows 11.
A passing build is not a completed support claim.

### Artifacts and native checks

| Target | Build command (desktop workspace) | Downloads | Native CI runner |
| --- | --- | --- | --- |
| Linux x64 | `package:linux:x64` | AppImage, tar.gz | Ubuntu 24.04 |
| Linux ARM64 | `package:linux:arm64` | AppImage, tar.gz | Ubuntu artifact checks; clean ARM64 desktop acceptance required |
| Mac Apple Silicon | `package:mac:arm64` | DMG, ZIP | macos-15 (ARM64) |
| Mac Intel | `package:mac:x64` | DMG, ZIP | macos-15-intel |
| Windows x64 | `package:windows:x64` | Per-user NSIS installer, ZIP | windows-2025 |

Native packaging scripts reject the wrong host OS. They verify Mach-O/PE
architecture, the hardened app bundle and bundled dictionary, generate
checksums, production dependency audit, CycloneDX SBOM and source-input hashes.
Native CI also drives the desktop workflow, dictionary and packaged security
boundary against temporary profiles. No real personal library is used.

The Quality workflow runs these native builds, and the Linux ARM64 release
packages, for pull requests into `main`, version tags and manual runs. Feature
pull requests into other branches skip them and test the Linux app from an
unpacked build instead of the AppImage, so they finish in about ten minutes.
Every release build still runs all of it before anything is published.

### Candidate workflow

`release-build.yml` runs the quality gate and production audit, creates one
draft release, and builds/validates each platform on its native runner.
Linux packages and the Convex bundle use the existing validators. Assets go
directly into the draft GitHub Release; no Actions artifact storage is used.

The draft is explicitly incomplete until every build, test and signing job
passes; a failed run's draft must not be published. Ordinary Quality CI also
runs the three native Mac/Windows matrix jobs. Every asset in a release comes
from that one run on that one commit; never add files from an earlier run or
a local build.

### Beta signing decision — 10 November 2026

- Mac beta packaging currently uses an **ad-hoc signature**, without Apple
  notarization. The native build verifies bundle integrity, not Developer ID
  trust or Gatekeeper acceptance of a quarantined internet download.
- Windows candidate packages are **unsigned**. Artifact hashes and security
  fuses do not establish a verified publisher or SmartScreen reputation.
- The maintainer approved ad-hoc Mac and unsigned Windows builds for the
  public beta on 10 November 2026. Record the observed OS prompts during
  clean-machine acceptance; verified publisher signing is not a beta gate.
  Apple/Windows signing credentials are not embedded in the repository or
  collected by this workflow.
- Linux stable-update Ed25519 signing remains a separate protected gate.
  Mac, Windows and beta archives use explicit manual replacement, not silent
  installation or a stable update feed.

### Human acceptance per native target

Download the candidate from the release, rather than copying the unpacked CI
folder. Record source SHA, artifact hash, OS version, architecture and actual
signature/notarization status. On a clean non-development account/machine:

1. Install the DMG, installer or AppImage normally. Exercise ZIP/tar.gz as an
   alternative distribution. Record Gatekeeper/SmartScreen prompts as observed.
2. Complete local setup, import a real supported reader fixture, add/edit a
   book, passage and note, and exercise collections, tags, threads and search.
3. Select a word, define it offline, reopen the dictionary through the command
   palette, and confirm no provider or network configuration is needed.
4. Export, back up, change the library, restore the backup, restart, and verify
   the restored data. Check file dialogs and paths containing spaces/non-ASCII.
5. Update manually to a second candidate, verifying library/settings are retained.
6. Uninstall the application; confirm personal data is preserved unless the
   tester explicitly removes it. Reinstall and verify the retained library.
7. Test keyboard-only and screen-reader use: Orca on Linux, VoiceOver on Mac,
   Narrator on Windows. Include dialogs, sidebar, dictionary, import preview,
   errors, focus return and both colour modes.

Linux-specific details remain in [clean-linux-validation.md](#clean-linux-release-validation).
Container/Xvfb automation and a Windows Server CI desktop do not replace these
human checks on the advertised desktop systems.

### Evidence recorded locally

The 10 November ARM64 Mac candidate produced DMG and ZIP packages, passed
architecture, bundle-signature and archive-integrity checks, and retained
audit/SBOM/checksums. The hardened unpacked app passed the isolated packaged
test, including local library creation, offline dictionary and security fuses.
Repeat that test after each source change. Intel Mac
and Windows jobs have been configured but have not yet run for this source.
No public beta, signing/notarization, or native Windows acceptance is claimed.

On 6 December the maintainer removed a local 1.0.0 ARM64 Mac build installed
in `~/Applications` (emptying the Trash) and reinstalled it. The library,
settings and AI connections in `~/Library/Application Support/@leaflogue`
were kept, and the app opened without first-run setup. This was a daily-use
Mac, not a clean machine, and not a published candidate, so the stable
uninstall gate stays open.

## Clean Linux release validation

Use this procedure before calling a Leaflogue Linux artifact supported. Run it
on a newly installed, non-development machine for each architecture; do not
reuse a build directory, application profile, or local library.

### Arm64 runtime gate

The CI workflow validates artifact structure for both `x64` and `arm64`, and
launches the x64 payload. A maintainer must perform the following procedure on
a clean `aarch64`/`arm64` Linux installation before the arm64 runtime gate can
be checked.

1. Record the distribution release, kernel, desktop session, and output of
   `uname -m`. It must report `aarch64` or `arm64`.
2. Download the arm64 AppImage, tarball, and `SHA256SUMS-arm64.txt` from one
   release candidate. Keep the files in an otherwise empty directory.
3. Verify the exact downloaded files before running either artifact:

   ```sh
   sha256sum --check SHA256SUMS-arm64.txt
   ```

4. Make the AppImage executable and launch it with a fresh XDG profile:

   ```sh
   chmod +x Leaflogue-*-arm64.AppImage
   mkdir -p validation-home/config validation-home/data
   HOME="$PWD/validation-home" \
   XDG_CONFIG_HOME="$PWD/validation-home/config" \
   XDG_DATA_HOME="$PWD/validation-home/data" \
   ./Leaflogue-*-arm64.AppImage
   ```

   If the system needs a FUSE compatibility package for AppImage mounting,
   install the distribution-provided package and record that dependency. Do not
   bypass checksum verification or use `--no-sandbox` for a normal-user test.

5. Confirm that the app opens with no account or network configuration. Create
   a library, import only synthetic fixtures, add and edit one highlight and
   one note, create a backup, then restore that backup. Close the app and
   relaunch it using the same isolated profile to confirm the library survives.
6. Extract and launch the tarball with a second isolated profile. Confirm the
   same basic offline workflow, then remove that profile and extracted folder.

   ```sh
   mkdir tar-validation
   tar -xzf Leaflogue-*-arm64.tar.gz --directory tar-validation
   find tar-validation -type f -name leaflogue -perm /111 -print
   ```

7. Record the artifact filenames and SHA-256 values, OS details, pass/fail
   result for both formats, any required host packages, and failures without
   including a personal library, credentials, screenshots of reading data, or
   configuration contents. Attach the record to the release candidate.

### x64 desktop gate

Repeat the procedure above on a clean x64 Linux desktop, using the x86_64
AppImage and x64 tarball and checksum manifest. Record the actual session and
artifact results. CI launches an extracted x64 payload with `--no-sandbox` in
an isolated runner; that is automation evidence, not normal-user desktop
acceptance. Previous workflow runs do not validate the current candidate.

### Orca and keyboard gate

Use the candidate on a full Linux desktop with Orca enabled. A freshly
installed desktop VM is useful for a manual pass; record that it is a VM and
the guest architecture. A container/Xvfb run is not this pass. Record the Orca
version, desktop/session, architecture, artifact checksum, tester, and date.

#### Start Orca (Ubuntu / GNOME)

1. In the Linux guest, enable **Settings → Accessibility → Screen Reader**, or
   press **Super + Alt + S**. On an Apple keyboard, Super is normally Command;
   the VM may need its keyboard-capture option to send the shortcut to Linux.
2. If Orca is not installed on Ubuntu, run `sudo apt install orca`. Start its
   preferences with `orca --setup` and choose the laptop keyboard layout when
   there is no numeric keypad. In that layout, Caps Lock is the Orca modifier;
   **Caps Lock + Space** opens preferences and **Caps Lock + H** starts help.
3. Verify that speech works in a built-in application before opening Leaflogue.
   Launch the candidate normally, as a regular user, without `--no-sandbox`.
4. Put the mouse aside. Use Tab/Shift+Tab to move focus, arrows in lists,
   Enter/Space to activate, and Escape to close dialogs. Listen for the
   control's name, role, state, and any errors. An unlabeled button, silent
   result, or trapped focus is a finding, even if it looks correct on screen.

Official instructions: [GNOME Orca](https://gnome.pages.gitlab.gnome.org/orca/help/introduction.html)
and [Ubuntu's walkthrough](https://ubuntu.com/desktop/docs/en/latest/tutorial/get-started-with-the-screen-reader/).

#### Walk through Leaflogue

1. Navigate the sidebar, library, book details, and settings with the keyboard.
   Confirm visible focus and that Orca announces each control's name, role,
   and current state. Check headings and reading order.
2. Import a synthetic library, open a book, add and edit a passage and note,
   and navigate search results. Confirm labels and validation errors are
   announced and dialogs return focus to the control that opened them.
3. Open the AI explanation panel without sending a request. Check its title,
   disclosure, provider controls, close button, and keyboard focus behavior.
4. Create and restore a backup. Check file chooser access, confirmation
   announcements, cancellation, and focus after completion.
5. Repeat key navigation with the compact layout and light/dark themes.
   Record inaccessible controls, focus traps, missing announcements, or
   clipped focus indicators with reproduction steps. Leave the gate open
   until release-blocking problems have been fixed and rechecked.

Attach the completed record to the candidate. An automated accessibility
scan or an Xvfb launch cannot substitute for this screen-reader pass.
