---
title: The optional reading companion
description: Choose a provider, review what is sent, and keep an explanation as a reflection.
---

The desktop companion explains a passage you choose. It is off by default.
Turning it on does not send your library to a provider.

## Set up a connection

A connection is one way to reach a model: a provider plus your sign-in or key
for it. You can keep several, even for the same provider, such as a personal
and a work Claude account.

1. Open **Settings → Optional AI** and enable **AI features**.
2. Choose which connection and model answer by default, then choose
   **Save AI settings**.
3. To add a key or change a model, choose **Edit** next to a connection. To add
   another, choose **Add connection**. Saved keys stay in your
   [protected settings file](/start/files-and-settings/) and are never shown
   again.

For Gemini, create a key in [Google AI Studio](https://aistudio.google.com/apikey).
You can instead set `GEMINI_API_KEY` before launching Leaflogue and leave the
saved-key field empty. Model availability, prices, and quotas depend on the
provider and your account; check the provider's current terms and usage limits.

### Use your Claude plan

If you use Claude Code on this computer, the desktop app can answer with your
Claude plan instead of an API key. Choose **Claude on this computer**. Leaflogue
runs your own Claude Code and never sees your sign-in. If you keep more than one
Claude account (Claude Code's `CLAUDE_CONFIG_DIR`), add a connection for each and
give it the matching **Claude folder**. Settings shows whether each one is signed
in; if it isn't, run `claude` in a terminal and sign in there.

Claude gets no tools when Leaflogue asks it: it can only read the passage you
send and reply. Anthropic meters this use separately from chatting with Claude,
with a monthly allowance that depends on your plan.

### Switch models while you read

When you have more than one connection, the companion shows which connection
and model are answering. Change them for the conversation you are in; your
default stays as it is. The first time you use a connection, the companion asks
before sending anything to it.

Gemini's free-tier consent notice explains that what you send may be used to
improve Google's products. Read it before agreeing. A paid key or another
provider may have different terms.

## Explain a passage

Point at a passage, or focus its controls with <kbd>Tab</kbd>, then choose
**Explain this passage** to open the reading companion. In 0.1.1 it opens in the right context panel's **Assistant** tab; 0.1.0 uses a
side sheet. After any required consent, the explanation starts.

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
else from the conversation is saved. In 0.1.1, switching tabs or collapsing
the context panel preserves the session; conversations do not survive an app
restart. In 0.1.0, closing the side sheet stops a request still running.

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
