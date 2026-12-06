---
title: An example post
date: 2026-12-06
tags: [Leaflogue, Writing]
excerpt: A draft that shows what a post can do. It is never published.
draft: true
---

![Martini's engraving of the Salon of 1785](/salon/martini-1785-wall.webp)

This post is a draft, so it never appears on the site. Copy it to start a new post, then remove `draft: true` when it's ready.

Each post is one Markdown file in `src/content/blog`. Its file name becomes its address, so this one would be at `/blog/example-post/`.

## Writing

Use ordinary Markdown: **bold**, _italics_, [links](/start/install/), lists and quotes.

> I went to the woods because I wished to live deliberately.

Wrap words in double equals signs to ==highlight them==, and in double bars to hide a spoiler until the reader selects it: the butler ||did it||.

### Code

```ts
const greeting = "Hello from Leaflogue";
```

## Pictures

An image on the first line becomes the picture at the top of the post and the preview image when the post is shared.

Add options in curly brackets as the image's title to place it beside the paragraph before it. `side` is left or right, and `width` takes px, rem, % or vw.

![Hands of a reader, from a painting by Vivarini](/salon/vivarini-hands.jpg "{side=right, width=14rem}")

Or size an image on its own line with `aspect`, `width` and `height`, and fill its frame with `fit=cover`.

![The Salon wall](/salon/martini-wall.webp "{aspect=landscape, width=60%, fit=cover}")
