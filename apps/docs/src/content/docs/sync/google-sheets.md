---
title: Google Sheets (experimental)
description: Sync a small personal library through a private Google spreadsheet and Apps Script.
---

Use **Sync now** on each desktop. All windows share one sync run. A second
computer can use the same spreadsheet with the same Google account. The
web app does not connect to Sheets. EPUBs and PDFs stay on each computer.

**Start with a disposable spreadsheet and a test library.** This experimental
provider still needs live Google verification. Keep a local backup. Changing
remotes can upload your entire local library to the new destination.

## Set up Google once

1. Create a blank, private spreadsheet with one empty tab. Copy the ID between
   `/d/` and `/edit` in its URL.
2. Create a standalone Apps Script project. In Project Settings, show the
   manifest and set a script property named `SPREADSHEET_ID` to that ID.
   Copy `deploy/google-sheets/Code.gs` and `deploy/google-sheets/appsscript.json`
   from the same Leaflogue source version into that project.
3. Link the script to a **standard Google Cloud project** using its project
   number. Enable the Apps Script API and Google Sheets API there. Configure
   Google Auth Platform for your own account, add yourself as a test user
   if needed, and create a **Desktop app** OAuth client in that same project.
   Download the client JSON. Keep it private.
4. In Apps Script choose **Deploy → New deployment → API executable**.
   Restrict access to yourself, authorize the script and copy the deployment ID.
   Use one script project for this spreadsheet. Upgrades should update the
   same deployment. See [Google's API executable guide](https://developers.google.com/apps-script/api/how-tos/execute).

## Connect each desktop

In **Settings → Sync → Remote library**, select **Google Sheets (experimental)**.
Replace the two IDs below and save the link. Leave out `/edit` and the tab number.

```text
https://docs.google.com/spreadsheets/d/SPREADSHEET_ID#DEPLOYMENT_ID
```

Choose **Connect Google**, select your desktop client JSON and sign in to
the deployment owner's account. Google grants spreadsheet access across that
account. Use only a script you control. Leaflogue sends sync requests to the
saved deployment, which checks the spreadsheet ID. Credentials are encrypted
using the computer's credential store.

Choose **Check connection**. On the first desktop only, choose **Initialize
schema** to replace the empty tab with Leaflogue's tabs. Choose **Sync now**
to send and receive changes. Sheets skips automatic sync at launch.

## What the spreadsheet contains

Books, Quotes, Reflections and Threads show previews of up to 500 characters.
You can sort them. The next write rebuilds them and replaces manual changes.
Never edit the hidden `_Leaflogue` tab. It stores the complete history,
including deleted passages, revisions, conflicting edits and receipts.
Anyone who can read the spreadsheet can read this history.

Version 1 rewrites the history on each batch and stops at 1,000,000 UTF-16
code units of serialized history, including metadata. Use Convex or PostgreSQL
for larger libraries. A full sheet leaves unsent changes on your computer.

## If sync stops

- **Busy or rate limited** — wait and use **Sync now** again. Retrying a
  committed batch uses the original operation IDs.
- **Access denied** — check the account and shared Cloud project, then
  reconnect. Google test credentials can expire.
- **History changed** — stop syncing and restore a known good version of
  the same spreadsheet. Do not recreate individual tabs.
- **Disconnect Google** removes this destination's saved credentials on
  this computer. It leaves the spreadsheet and local library in place.
  To revoke account access, remove the grant in your Google account.
