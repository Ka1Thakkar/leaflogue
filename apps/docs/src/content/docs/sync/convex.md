---
title: Sync with Convex
description: Set up your own Convex deployment for Leaflogue, step by step.
---

[Convex](https://www.convex.dev/) is a hosted database service. You put
Leaflogue's backend on your own Convex project, create a **sync key**, and
give Leaflogue the deployment's address and the key on each computer.

You'll copy two things:

- **The deployment URL**, such as `https://quiet-otter-123.convex.cloud`. It
  isn't secret.
- **The sync key**, a long random password that lets a computer read and
  change your library.

:::caution[Keep the sync key like a password]
Anyone with it can read and change your library. It can't deploy code or
change your Convex settings, and Leaflogue never asks for your Convex account.
:::

You need [Node.js](https://nodejs.org/) 22.22.2 or later, `openssl`, and a
Convex account.

## 1. Deploy the backend

Update Leaflogue first: only recent releases stay available to download.

From the [release](https://github.com/Ka1Thakkar/leaflogue/releases) that
**exactly matches** your Leaflogue, download these into an empty folder:

- `Leaflogue-Convex-VERSION.tar.gz`
- `Leaflogue-Convex-VERSION.manifest.json`
- `SHA256SUMS-convex.txt`

Then run, with `VERSION` replaced by the release number (without the `v`):

```sh
sha256sum --check SHA256SUMS-convex.txt   # on a Mac: shasum -a 256 --check
tar -xzf Leaflogue-Convex-VERSION.tar.gz
./leaflogue-convex-VERSION/deploy.sh
```

Each file should say `OK`. `deploy.sh` asks you to log in to Convex, lets you
create or choose a project, deploys, and prints your deployment URL. Keep the
extracted folder for the next step.

To use the project's production deployment, run `deploy.sh --production` and
add `--prod` to the `npx convex env` commands below.

## 2. Create the sync key

```sh
cd leaflogue-convex-VERSION
npx convex env set LEAFLOGUE_SYNC_KEY "$(openssl rand -base64 32)"
npx convex env get LEAFLOGUE_SYNC_KEY
```

The first command creates the key; the second shows it so you can copy it.

## 3. Connect Leaflogue

1. Open **Settings → Sync → Remote library** and choose **Convex**.
2. Paste the deployment URL and the sync key, then **Save connection**.
3. Choose **Check connection**, then **Sync now**. The first sync uploads this
   computer's library.

On each other computer, do the same with the same URL and key; **Sync now**
downloads the library.

## Change the key

To cut off a lost computer, replace the key. In the extracted folder, run the
two commands from step 2 again. The old key stops working at once. On each
computer you keep, open **Remote library**, paste the new key (leave the URL
empty), and **Save connection**. Their changes wait until then.

## Upgrading an existing deployment

When a new Leaflogue release changes the backend, update every computer
first, then the backend. Use your **existing** project: don't create a new
one or change the sync key.

1. Download the new release's three Convex files and check and extract them
   as in step 1.
2. Run `./leaflogue-convex-VERSION/deploy.sh` and choose your existing
   project. For production, run:

   ```sh
   CONVEX_DEPLOYMENT=prod:YOUR_DEPLOYMENT ./leaflogue-convex-VERSION/deploy.sh --production
   ```

   `YOUR_DEPLOYMENT` is the name in your deployment URL. If the command says
   you're signed out, run `npm ci --ignore-scripts` and then
   `npx --no-install convex login` inside the extracted folder first.
3. In Leaflogue, choose **Check connection**, then **Sync now**.

**Remote library** shows the backend's version and the one Leaflogue needs.
Until they match, a computer keeps its changes and sends them once the
backend is updated; nothing is lost. If someone else hosts your backend, ask
them to update it.

## Troubleshooting

| Message | What to do |
| --- | --- |
| "Leaflogue could not reach the Convex deployment" | Check the URL and your connection. |
| "…status function is unavailable" | The URL isn't a Leaflogue deployment, or step 1 didn't finish. Run `deploy.sh` again. |
| "No CONVEX_DEPLOYMENT set" | Run the command inside the extracted folder. If it still fails, run `npx convex dev --once` there and choose your project. |
| "This desktop supports Convex schema…" | Leaflogue and the backend are different versions. Update whichever is older. |
| "Configure a sync provider, and a sync key for Convex…" | The backend has no sync key (step 2), or this computer has none (step 3). |
| "The sync provider rejected the configured credentials" | This computer's key doesn't match. Paste the current one. |
| "Update the Convex deployment…" | This computer is newer than the backend. See [Upgrading](#upgrading-an-existing-deployment). |
