---
title: The Assistant
description: Turn on the optional Assistant, choose who answers, and ask it about passages and your library.
---

The Assistant explains passages and answers questions about your reading. It
is off until you turn it on, and nothing is sent anywhere until you ask it
something.

## Set it up

1. Open **Settings → Optional AI** and turn on **Enable AI features**.
2. Choose **Add connection**, pick a provider, enter its key, and **Save
   connection**. **Check connection** confirms it works.

You can keep several connections, even two for the same provider. Leaflogue
works with Anthropic, OpenAI, Gemini and OpenAI-compatible providers,
including ones running on your own computer. For Gemini, create a key in
[Google AI Studio](https://aistudio.google.com/apikey); its free tier may use
what you send to improve Google's products.

**Use your Claude or ChatGPT plan.** If you use Claude Code or Codex on this
computer, choose **Claude subscription** or **Codex subscription** instead of
a key. Leaflogue runs your own copy and never sees your sign-in. It can only
use the Leaflogue lookups you allow; it can't touch your files or run
commands. If you're signed out, run `claude` (or `codex`) in a terminal and
sign in. The models you can choose are the ones your plan offers. If a new one
is missing, update Claude Code or Codex, then choose the refresh button in the
model list.

## Explain a passage

Point at a passage and choose **Explain this passage**, or **Explain** on a
highlight in the reader. The Assistant opens in the side panel.

The first time you use a connection, Leaflogue shows exactly what will be
sent: the passage, its title and authors, and any series, publisher and
description. Your reflections aren't sent. Choose **Send to** to go ahead;
you won't be asked again for that connection.

Ask follow-up questions in the box below. Choose **Save as reflection** under
an answer to keep it beside the passage, labelled as written by AI. AI answers
can be wrong, and may reveal more of a story than you wanted.

## Ask about your library

In the desktop app, ask things like "which of my quotes mention the sea?" or
"put these in a thread about grief". Under **Settings → Optional AI → What
the Assistant may do**, choose what it may do:

- **Look things up in your library.** Only what it looks up for a question is
  sent.
- **Know what you're looking at**: the page, work and quote you have open.
- **Suggest changes**, such as tagging a quote or setting a status. Each
  suggestion is a card; nothing changes until you choose **Confirm**.

With everything off, it answers general questions without reading your
library.

## Chat

Open the **Assistant** tab to start a conversation. The button below the
message box names the model that answers; choose it to switch model or
account, or press <kbd>⌘</kbd> <kbd>1</kbd>–<kbd>9</kbd>. Models that can
think harder offer **Effort**. While it works you can see what it looks up;
afterwards that folds into one line above the answer.

Answers show what they find in your library as cards: works, threads and your
statistics, and each quote with its source underneath. Choose a card to open
it. When an answer quotes a book you've linked, choose the quote to open it in
the reader.

**New chat** clears the conversation. Conversations aren't kept after you
close the app.

## In the web app

Whoever runs the [web app](/web/overview/) sets the provider keys where it's
hosted; your browser never sees them. Choose from the models they offer in
Settings.

## Turn it off

Turn off **Enable AI features**. Leaflogue then makes no AI requests.
Reflections you saved from it stay until you delete them.
