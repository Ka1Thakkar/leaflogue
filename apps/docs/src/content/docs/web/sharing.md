---
title: Share a passage
description: Publish a passage at a public link, embed it on your website, and match it to your site's colours.
---

With the [Convex web app](/web/convex/), you can publish a passage at a
public link and embed it on another website. Each one is a snapshot of the
passage, plus any reflections you choose, at a link you can withdraw at any
time. The rest of your library stays private.

## Turn it on

Shared passages appear at `/p/…` and `/embed/…` on your web app's address.
Add that address when you build the web app:

```sh
VITE_LEAFLOGUE_PUBLIC_LINKS=https://reading.example.com
```

Each passage then has **Publish passage** among its actions.

## Publish and embed

Choose **Publish passage**, pick the reflections to include, confirm you may
share it, and **Publish**. The same window then gives you the link and the
code to embed it. Choose its colours, background and text size, and the
preview shows it as visitors will see it. **Withdraw link** takes it down.

The embed code is an `iframe` plus a short script that sizes the frame to fit
the passage. If your site removes scripts, set the frame's height yourself. If
your site already listens for messages, the embed sends
`{ type: "embed-height", height }` whenever its height changes.

## Embed options

The options sit in the embed's address, so you can change them by hand to
match your site. Anything the embed doesn't recognise is ignored.

| Option | Values | Default |
| --- | --- | --- |
| `theme` | `light`, `dark` | the visitor's light or dark setting; with `card` or `text` set, whichever suits those colours |
| `background` | `transparent` hides the card, so the passage sits on your page | the card is shown |
| `size` | `small`, `large` | regular |
| `notes` | `1` shows the reflections you published | hidden |
| `card`, `text`, `accent` | a six-digit colour without the `#`, such as `1a1714` | the theme's colours |

For example, a dark card in your site's colours, with large text:

```html
<iframe src="https://reading.example.com/embed/…?size=large&card=1a1714&text=f3e9d2&accent=cfae3f" …></iframe>
```

## The passage's own page

**Leaflogue**, at the foot of the card, opens the passage's own page in a new
tab, in the same theme and colours. You can link to it directly with the same
options: `https://reading.example.com/p/…?theme=dark&card=1a1714`.

To give that page a different look from the embed, add `pageTheme`,
`pageCard`, `pageText` or `pageAccent` to the embed's address. The embed
ignores them, and any you leave out use the embed's own value. For example,
dark text on your page that opens a dark page:

```text
?background=transparent&text=160f02&pageTheme=dark&pageCard=160f02&pageText=f2e8cb
```
