---
title: Host the web app with Convex
description: Put Leaflogue's web app on any static web host, signing in through your Convex deployment.
---

With Convex, the web app is a folder of static files you can put on any web
host, and your Convex deployment does the rest. Set up
[Sync with Convex](/sync/convex/) first; the steps below run in the same
`leaflogue-convex-VERSION` folder.

## 1. Create a Google sign-in client

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials),
   create an **OAuth client ID** of type **Web application**.
2. Add `https://YOUR-DEPLOYMENT.convex.site/api/auth/callback/google` as an
   **authorized redirect URI**. It is your deployment URL with `.convex.site`
   instead of `.convex.cloud`.

## 2. Turn on sign-in on your deployment

```sh
cd leaflogue-convex-VERSION
node sign-in-keys.mjs
npx convex env set AUTH_GOOGLE_ID "your client ID"
npx convex env set AUTH_GOOGLE_SECRET "your client secret"
npx convex env set AUTH_ALLOWED_EMAILS "you@example.com"
npx convex env set SITE_URL "https://reading.example.com"
```

The first command creates the keys your deployment signs readers in with and
stores them there; it never shows them. (Running it again replaces them and
signs everyone out.) For a production deployment, add `--prod` to every
command here.
`AUTH_ALLOWED_EMAILS` lists who may sign in, separated by commas; with it
unset, nobody can. `SITE_URL` is the address you will open the web app at.
To offer the AI, also set a provider key such as `GEMINI_API_KEY` (see
[Explain a passage with AI](/ai/gemini/)).

## 3. Build the web app

You need [Node.js](https://nodejs.org/) 22.22.2 or later.

```sh
git clone https://github.com/Ka1Thakkar/leaflogue.git
cd leaflogue
npm ci --ignore-scripts
npm run build --workspace @leaflogue/web
```

## 4. Put it online

Upload the `apps/web/dist` folder to any static host, such as Netlify,
Cloudflare Pages, or Vercel, at the address you set as `SITE_URL`. If your host
lets you set security headers, this policy fits the web app:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://*.convex.cloud wss://*.convex.cloud; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'
```

Open the address. The first time, it asks for your deployment's address
(the one your computers sync with, such as
`https://quiet-otter-123.convex.cloud`) and remembers it in that browser. Then
sign in with an allowed Google account. To switch to another deployment later,
use **Use a different deployment** in Settings.

The files themselves name no deployment, so one copy can serve anyone who
points it at their own; each deployment's `SITE_URL` must be this address.

### A copy for just your deployment

If the copy is only for you, you can build your deployment into it, so it
opens straight to sign-in. You can also serve it from a folder of your site,
such as `/app/`, beside your own pages:

```sh
VITE_LEAFLOGUE_CONVEX_URL=https://quiet-otter-123.convex.cloud \
LEAFLOGUE_WEB_BASE=/app/ \
npm run build --workspace @leaflogue/web
```

Upload `apps/web/dist` to that folder. After signing in with Google, you come
back to `/app/`.

If your site is a project on your computer, one command builds the copy and
puts it in the site's `public/app/` folder:

```sh
node scripts/export-web-host.mjs ../my-site --convex https://quiet-otter-123.convex.cloud
```

Running it again replaces only the folder it made.

### Sharing passages publicly

If your site also shows shared passages at `/p/…` and `/embed/…`, add its
address to the build:

```sh
VITE_LEAFLOGUE_PUBLIC_LINKS=https://reading.example.com
```

Each passage then gets a **Publish passage** button. It publishes a snapshot
of the passage, plus any reflections you choose, at a link you can withdraw at
any time. The rest of your library stays private. Without this setting the
button doesn't appear.

Once a passage is published, the same window gives you its link and the code
to embed it on another website. Pick the colours, background and text size
there and a preview shows the passage as visitors will see it. The frame
grows or shrinks to fit the passage.

### Embed options

The embed is an `iframe`, and the options sit in its address, so you can also
change them by hand to match your site:

| Option | Values | Default |
| --- | --- | --- |
| `theme` | `light`, `dark` | follows each visitor's light or dark setting; with `card` or `text` set, whichever suits those colours |
| `background` | `transparent` hides the card, so the passage sits on your page | the card is shown |
| `size` | `small`, `large` | regular |
| `notes` | `1` shows the reflections you published with the passage | hidden |
| `card`, `text`, `accent` | a six-digit colour without the `#`, such as `1a1714` | the theme's colours |

For example, a dark card in your site's colours with large text:

```html
<iframe src="https://reading.example.com/embed/…?size=large&card=1a1714&text=f3e9d2&accent=cfae3f" …></iframe>
```

Anything the embed doesn't recognise is ignored and the default is used.

**Leaflogue**, at the foot of the card, opens the passage's own page in a new
tab, in the same theme and colours. That page takes `theme`, `card`,
`text` and `accent` too, so you can also link to it directly:
`https://reading.example.com/p/…?theme=dark&card=1a1714`.

To give that page a different look from the embed, add `pageTheme`,
`pageCard`, `pageText` or `pageAccent` to the embed's address. The embed
ignores them; each one left out uses the embed's own value. For example,
dark text on your page, opening a dark page:
`?background=transparent&text=160f02&pageTheme=dark&pageCard=160f02&pageText=f2e8cb`.

The embed code also includes a short script that sets the frame's height to
fit the passage. If your site removes scripts, set the frame's height yourself.
If your site already listens for messages, the embed sends
`{ type: "embed-height", height }` whenever its height changes.
