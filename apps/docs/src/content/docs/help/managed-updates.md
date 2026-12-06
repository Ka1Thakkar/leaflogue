---
title: Manage updates on a computer
description: Turn updates off, keep them manual or automatic, block beta, or use your own mirror, with one small policy file.
---

If you look after Leaflogue for other people, at work or as a packager, a
small policy file decides how updates behave on that computer. Most people
never need one: without it, each person chooses in **Settings**.

## Where the file goes

Put a file called `policy.json` in the folder for the system. Only an
administrator can write to these folders, so the person using Leaflogue can't
change it.

| System | Path |
| --- | --- |
| Linux | `/etc/leaflogue/policy.json` |
| Mac | `/Library/Application Support/Leaflogue/policy.json` |
| Windows | `C:\ProgramData\Leaflogue\policy.json` |

Leaflogue reads it when it starts, so restart Leaflogue after changing it.

## What it can say

```json
{
  "version": 1,
  "updates": {
    "mode": "manual",
    "blockBeta": true,
    "feedUrl": "https://mirror.example.org/leaflogue"
  }
}
```

Every setting under `updates` is optional:

- **`mode`**
  - `"off"`: Leaflogue never checks for or installs updates.
  - `"manual"`: it checks only when someone chooses **Check for updates**.
  - `"auto"`: the daily check stays on.

  Leave it out to let each person decide. Even with `"auto"`, nothing is
  installed until someone chooses **Install and restart**.
- **`blockBeta`**: `true` keeps Leaflogue on the stable channel and hides the
  channel choice.
- **`feedUrl`**: an HTTPS folder to get updates from instead of GitHub, such
  as an internal mirror. It needs to hold the same files a GitHub release
  does: the `leaflogue-update-*.json` files, their `.sig` signatures, and the
  installers they name.

A mirror can't be used to slip in a different app. Leaflogue checks every
update against the signing keys built into it, exactly as it does for GitHub,
and refuses anything they didn't sign.

When a policy applies, **Settings** says that updates on this computer are
managed, and locks the settings the policy decides.

## If the file has a mistake

If the file exists but can't be read, or holds anything Leaflogue doesn't
expect (a misspelt setting, a mode it doesn't know, or an address that isn't
HTTPS), Leaflogue turns updates off rather than guessing. **Settings** then
says the policy couldn't be read. Fix the file and restart Leaflogue.

Copies installed from Flathub are always updated by the software centre, so
the policy file doesn't apply to them.
