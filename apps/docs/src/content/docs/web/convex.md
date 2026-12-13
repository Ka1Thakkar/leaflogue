---
title: Host the web app with Convex
description: Put Leaflogue's web app on any static web host, signing in through your Convex deployment.
---

With Convex, the web app is a folder of files you can put on any web host;
your Convex deployment does the rest. Set up [Sync with Convex](/sync/convex/)
first. The commands below run in the same `leaflogue-convex-VERSION` folder.

## 1. Create a Google sign-in client

In the [Google Cloud console](https://console.cloud.google.com/apis/credentials),
create an **OAuth client ID** of type **Web application**. Add
`https://YOUR-DEPLOYMENT.convex.site/api/auth/callback/google` as an
**authorized redirect URI**: your deployment URL, with `.convex.site` instead
of `.convex.cloud`.

## 2. Turn on sign-in

```sh
cd leaflogue-convex-VERSION
node sign-in-keys.mjs
npx convex env set AUTH_GOOGLE_ID "your client ID"
npx convex env set AUTH_GOOGLE_SECRET "your client secret"
npx convex env set AUTH_ALLOWED_EMAILS "you@example.com"
npx convex env set SITE_URL "https://reading.example.com"
```

`sign-in-keys.mjs` creates the deployment's sign-in keys without showing them;
running it again signs everyone out. `AUTH_ALLOWED_EMAILS` lists who may sign
in, separated by commas. `SITE_URL` is the address you'll open the web app
at. For a production deployment, add `--prod` to each command. To offer the
[Assistant](/ai/assistant/), also set a provider key such as
`GEMINI_API_KEY`.

## 3. Build it

You need [Node.js](https://nodejs.org/) 22.22.2 or later.

```sh
git clone https://github.com/Ka1Thakkar/leaflogue.git
cd leaflogue
npm ci --ignore-scripts
npm run build --workspace @leaflogue/web
```

## 4. Put it online

Upload `apps/web/dist` to any static host, such as Netlify, Cloudflare Pages
or Vercel, at your `SITE_URL`. If your host lets you set security headers,
use:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://*.convex.cloud wss://*.convex.cloud; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'
```

Open the address, enter your deployment URL (it's remembered in that
browser), and sign in with an allowed Google account. **Settings → Account →
Use a different deployment** switches later.

### A copy for just your deployment

To skip the deployment step, build your URL in. You can also serve it from a
folder of your site, such as `/app/`:

```sh
VITE_LEAFLOGUE_CONVEX_URL=https://quiet-otter-123.convex.cloud \
LEAFLOGUE_WEB_BASE=/app/ \
npm run build --workspace @leaflogue/web
```

If your site is a project on your computer, this builds the copy into its
`public/app/` folder (running it again replaces only that folder):

```sh
node scripts/export-web-host.mjs ../my-site --convex https://quiet-otter-123.convex.cloud
```

To publish passages and embed them on your site, see
[Share a passage](/web/sharing/).
