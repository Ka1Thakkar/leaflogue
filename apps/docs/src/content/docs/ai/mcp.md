---
title: Connect an agent
description: Let an AI agent you trust, such as Claude, read your Leaflogue library through MCP.
---

The desktop app can let an AI agent that supports MCP, such as Claude Desktop
or Claude Code, search your quotes and read your works, reflections and
threads, with what it needs to cite them. It reads your library on this
computer; there's no server or password involved.

## Turn it on

1. Install Leaflogue in its usual place (on a Mac, in **Applications**) and
   open it once.
2. Open **Settings → Agent access**, read the note, and turn on **Enable
   local MCP access**.
3. Copy **MCP client configuration** into your agent's MCP settings. If it
   already has other servers, add the `leaflogue` entry beside them.
4. Restart the agent, and ask it what it can find in your library.

Try: "Find my passages about attention, and cite the book and page", or
"What lines did I keep from films this year?"

## Let it suggest changes

Agents only read unless you turn on **Let agents suggest changes**. Then an
agent can suggest keeping a quote, adding it to a thread, tagging it or
setting a status. Each suggestion waits under the bell with **Confirm** and
**Dismiss**; nothing changes until you confirm. An agent can never edit,
delete, import or publish anything itself.

## Privacy

The connection is local, but the agent may not be. A cloud agent can send
what it reads to its provider, so only connect agents you trust, and check
their settings.

Turn off **Enable local MCP access** to stop all reading at once, even from a
connected agent. What it has already read can't be taken back.

## Troubleshooting

- **It doesn't connect, or stops after an update:** open Leaflogue, check
  agent access is on, and copy the configuration again. Copy it from the
  installed app, not from the disk image or a download folder.
- **The agent asks for a web address:** Leaflogue connects as a local
  (command) server, not over the web. Choose that option in your agent.
- **Something's missing:** it reads this computer's library. Changes on
  another computer appear after they sync.
