---
title: The optional reading companion
description: Choose a provider, review what is sent, and keep an explanation as a reflection.
---

The Assistant explains passages you choose and answers questions about your
reading. It is off by default. Turning it on does not send your library to a
provider.

## Set up a connection

A connection is one way to reach a model: a provider plus your sign-in or key
for it. You can keep several, even for the same provider, such as a personal
and a work Claude account.

1. Open **Settings → Optional AI** and turn on **Enable AI features**.
2. Choose **Add connection**, pick a provider and fill in its key or folder,
   then choose **Save connection**. **Check connection** confirms it works.
   To change one later, choose **Edit** next to it. Saved keys stay in your
   [protected settings file](/start/files-and-settings/) and are never shown
   again.
3. Choose the model that answers from the Assistant tab in the side panel.
   That choice applies everywhere until you change it.

For Gemini, create a key in [Google AI Studio](https://aistudio.google.com/apikey).
You can instead set `GEMINI_API_KEY` before launching Leaflogue and leave the
saved-key field empty. Model availability, prices, and quotas depend on the
provider and your account; check the provider's current terms and usage limits.

### Use your Claude plan

If you use Claude Code on this computer, the desktop app can answer with your
Claude plan instead of an API key. Choose **Claude subscription**. Leaflogue
runs your own Claude Code and never sees your sign-in. If you keep more than one
Claude account (Claude Code's `CLAUDE_CONFIG_DIR`), add a connection for each and
give it the matching **Claude folder**. Settings shows whether each one is signed
in; if it isn't, run `claude` in a terminal and sign in there.

When Leaflogue asks Claude, Claude can't touch your files, run commands or
browse the web. The only tools it gets are the Leaflogue lookups you allow
under **What the Assistant may do**. Anthropic meters this use separately from
chatting with Claude, with a monthly allowance that depends on your plan.
To answer with a ChatGPT plan instead, choose **Codex subscription**:
Leaflogue runs your own Codex on this computer in a read-only sandbox.

### Switch models while you read

The button below the Assistant's message box shows the model that will answer.
Click it to pick another model or account, search across them, or press
<kbd>⌘1</kbd>–<kbd>⌘9</kbd> for one of the first nine. Models that can think
harder also offer **Effort**: Auto, Low, Medium or High. The first time you use
a connection, the Assistant asks before sending anything to it. See
[Choose who answers](/library/epub/#choose-who-answers) for the details.

Gemini's free-tier consent notice explains that what you send may be used to
improve Google's products. Read it before agreeing. A paid key or another
provider may have different terms.

## Explain a passage

Point at a passage, or focus its controls with <kbd>Tab</kbd>, then choose
**Explain this passage**. It opens in the side panel's **Assistant** tab, and
after any required consent the explanation starts. In the reader, choose
**Explain** in a highlight's actions, or **Save & explain** on a new selection.

The first time you use a connection, the companion shows exactly what would be sent
before anything leaves your computer. Review it and choose **Send to** the
named connection. You won't be asked again for that connection.

The request includes the passage, title and authors, and any available book
series, publisher, and description. Your reflections aren't sent. The prompt asks the
provider to avoid later-book spoilers, but an AI answer can still be wrong or
reveal more than you wanted.

## Ask follow-ups or save an answer

Answers scroll inside the companion. Type a question in the box at the bottom
to keep talking about the same passage. Questions that aren't about the
passage get a short refusal instead of an answer.

Choose **Save as reflection** under any answer to keep it beside the passage. The
reflection is labelled as AI-generated and becomes part of your library. Nothing
else from the conversation is saved. Switching tabs or closing the side panel
keeps the conversation; it doesn't survive closing the app.

## Ask about your library

In the desktop app, the **Assistant** tab in the side panel can look things up
in your library and help you organise it. Ask "which of my quotes mention the
sea?", "what have I kept from this film?" or "put these in a thread about
grief".

You decide what it may do, under **Settings → Optional AI → What the Assistant
may do**. Each switch starts on, and each is yours to turn off:

- **Look things up in your library.** It reads your works, quotes, reflections
  and threads when a question needs them, and only the parts it looks up are
  sent to your AI provider.
- **Know what you're looking at.** It's told the page you're on, the work open
  there and the quote in hand, so "this" means what you see. Only names are
  sent this way, never your quotes.
- **Suggest changes.** It can suggest keeping a quote, adding one to a thread,
  tagging it, setting a status or opening a page. Each suggestion appears as a
  card under its answer; nothing changes until you choose **Confirm**, and
  **Dismiss** leaves everything as it was.

While it works, you can watch what it's doing: each thing it looks up, and,
when your model shares them, short notes on what it's thinking. Once it
answers, these fold into one line above the reply, such as "Thought for 12s ·
3 lookups". Click it to read them again.

With every switch off, the Assistant answers general questions about books,
films, music and games without reading your library. This works the same with an
API key or your Claude or Codex subscription. A custom agent you set up yourself
never gets your library; it's only told what you're looking at, if you allow
that.

## Other providers and local servers

Leaflogue supports Anthropic, OpenAI, Gemini, and OpenAI-compatible providers.
The provider catalogue in the settings file supplies the visible models and
endpoints. See [`config.ai.example.json`](https://github.com/Ka1Thakkar/leaflogue/blob/main/config.ai.example.json)
for configuration examples, including compatible remote or local providers.
Do not paste your private key into a provider URL or a model name.

## In a self-hosted browser app

The person running the app supplies provider keys on the server or Convex
deployment. Readers choose from the available providers in Settings; browser
code does not receive those keys. See the [web hosting guides](/web/overview/).
The open-source web client uses the same explanation workflow.

## Turn it off

Disable **AI features** in Settings and save. Passage AI actions disappear,
and Leaflogue makes no AI requests while disabled. Reflections you previously kept
remain in the library until you delete them.
