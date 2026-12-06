# Claude Process Tracker

A small mod for the [Claude Code](https://claude.com/claude-code) CLI. It adds a side pane that shows, live:

- **Usage**: the context window, and your plan's 5-hour and weekly usage in percent, each with a bar and when it resets
- **Agents**: the main conversation (busy or idle, model, tool calls) and every subagent with its status, model, tokens and cost, plus the tools each one called (most used, and the call running now)
- **Skills**: skills running now (whether Claude called one or you typed it, like `/device-test`), and the last ones that finished, with how long they took
- **Hooks**: the hooks configured in your Claude Code settings
- **Tokens per session**: context tokens, subagent tokens and cost for this session and your last few

Plugin name: `process-tracker`. You switch it on and off from inside Claude Code with `/ptrack`.

> Mods run on Claude Code's **mods API**, which is early access (Claude Code 2.1.328 or newer) and may change between releases.

## Install

Inside Claude Code:

```text
/plugin install process-tracker --marketplace MGabor11/claude-process-tracker
```

From a terminal:

```bash
claude plugin install process-tracker --marketplace MGabor11/claude-process-tracker
```

## Develop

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

Everything is set in `/config` (search for "process-tracker"):

| Option | Default | What it does |
|---|---|---|
| Display | `pane` | `pane`: a side pane. `line`: one compact line above the prompt. `both`: both |
| Show: usage / agents / skills / hooks / tokens per session | all on | switch each section on or off |
| Warn from (%) | 75 | context and plan usage turn yellow; the context warning fires here |
| Alert from (%) | 90 | they turn red; a second warning suggests `/compact` |
| Context warning toast | on | the toast when the context passes those levels (once per crossing) |
| Start enabled | on | whether a fresh install starts on |
| Pane width | 48 | columns the pane asks for |
| Sessions shown | 5 | how many sessions the token list shows |

The line above the prompt looks like `ctx 42% · 5h 12% · wk 41% · ● main + 2 agents · $1.50`, and turns yellow or red with the warning levels.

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
- `prompt.submit`: a typed slash command that isn't built in (a skill or custom command) shows as a running skill
- `tool.call`: counts tool calls per agent, remembers the last one, and follows `Skill` calls
- `turn.complete`: a skill ends with the turn of the agent that started it
- `session.measure`: context tokens, cost, and the plan's usage windows (the context warning is checked here)
- `ui.render` for `Pane` and `AbovePrompt`: draws the side pane and the line above the prompt
- `$.agent.list()` once a second: the subagents

### Known limits

- Claude Code doesn't tell mods when a hook *runs*, so the Hooks section lists the hooks that are **configured** (from your settings' `hooks` block), not the ones running at that moment.
- Token history is only recorded while the tracker is on.
- The 5-hour and weekly usage arrive with Claude's responses. Before the first response of a session, the tracker shows the last values it saw, dimmed.

## License

Apache-2.0
