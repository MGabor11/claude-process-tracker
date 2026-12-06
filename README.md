# Claude Process Tracker

A small mod for the [Claude Code](https://claude.com/claude-code) CLI. It adds a side pane that shows, live:

- **Agents**: the main conversation (busy or idle, model, tool calls) and every subagent with its status, model and tokens
- **Skills**: skills running now, and the last ones that finished, with how long they took
- **Hooks**: the hooks configured in your Claude Code settings
- **Tokens per session**: context tokens, subagent tokens and cost for this session and your last few

Plugin name: `process-tracker`. You switch it on and off from inside Claude Code with `/ptrack`.

> Mods run on Claude Code's **mods API**, which is early access (Claude Code 2.1.328 or newer) and may change between releases.

## Try it

```bash
git clone https://github.com/MGabor11/claude-process-tracker
cd claude-process-tracker
claude plugin validate .     # checks the manifest and the hooks module
claude plugin test .         # runs tests/*.test.ts
claude --plugin-dir .        # starts Claude Code with the mod loaded; saving a file reloads it
```

The pane docks beside the chat in fullscreen mode when the terminal is wide enough. Otherwise it waits for room; `/ptrack on` tells you which.

## Commands

| Command | What it does |
|---|---|
| `/ptrack` | toggles the tracker on or off |
| `/ptrack on` | switches it on and opens the pane |
| `/ptrack off` | closes the pane and stops all tracking |
| `/ptrack status` | says whether it is on |

If another plugin already uses `/ptrack`, the command is `/process-tracker`.

The on/off choice is saved, so it stays the same in your next session. While it is off the mod does nothing: every event passes straight through.

## Options

Set in `/config`:

- **Start enabled**: whether a fresh install starts on (default on)
- **Pane width**: columns the pane asks for (default 48)
- **Sessions shown**: how many sessions the token list shows (default 5)

## How it works

| File | Role |
|---|---|
| `.claude-plugin/plugin.json` | the plugin manifest and its options |
| `hooks/hooks.json` | tells Claude Code to load `tracker.tsx` |
| `hooks/tracker.tsx` | the wiring: which events it listens to, the `/ptrack` command, drawing the pane |
| `hooks/model.ts` | the state, as pure functions (no Claude Code calls) |
| `hooks/view.ts` | turns the state into lines of text |
| `types/index.d.ts` | the shared types and the shape of what the mod keeps in `$.state` (must have no imports) |
| `tests/` | tests for `model.ts` and `view.ts` |

Events it watches (always passed on unchanged):

- `session.start` / `session.end`: set up, register `/ptrack`, load and save the session history
- `turn.start` / `turn.complete`: whether the main conversation is busy
- `tool.call`: counts tool calls and follows `Skill` calls from start to end
- `session.measure`: context tokens and cost
- `$.agent.list()` once a second: the subagents

### Known limits

- Claude Code doesn't tell mods when a hook *runs*, so the Hooks section lists the hooks that are **configured** (from your settings' `hooks` block), not the ones running at that moment.
- Token history is only recorded while the tracker is on.

## License

Apache-2.0
