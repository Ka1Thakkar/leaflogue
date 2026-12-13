---
title: Where files are kept
description: Where Leaflogue keeps your library, settings and logs on Linux, Mac and Windows.
---

**Settings → Backups and your data → Storage locations** always shows the folders in use on your
computer.

| System | Library and settings | Logs |
| --- | --- | --- |
| Linux | Library: `~/.local/share/leaflogue/`. Settings: `~/.config/leaflogue/` | `~/.local/state/leaflogue/logs/` |
| Mac | `~/Library/Application Support/Leaflogue/` | `State/logs/` in the same folder |
| Windows | `%APPDATA%\Leaflogue\` | `State\logs\` in the same folder |

- `library.sqlite` holds your books, passages and reflections. Files beside it
  with the same name hold [what stays on this computer](/library/backups/#what-stays-on-this-computer),
  such as reading positions.
- `config.json` holds your settings, including saved keys.
- On Linux, `~/.cache/leaflogue/` holds data that's safe to delete. Linux
  also follows the `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME` and
  `XDG_STATE_HOME` variables.

## Your settings file is private

Saved database addresses, sync keys and AI keys are kept in the settings
file, which only your user account can read. Leaflogue refuses a settings
file that other users could read, and never shows a saved key again.

To keep the settings file somewhere else, start Leaflogue with
`LEAFLOGUE_CONFIG_FILE=/path/to/config.json`.

Your settings file also holds your keyboard shortcuts, the layouts of your
library and Statistics pages, your [custom widgets](/customise/widgets/),
and your own themes (in a `themes` folder beside it).
