# claude-process-tracker

A Claude Code mod (plugin on the early-access mods API). See README.md for what it does.

- Keep logic pure in `hooks/model.ts` and `hooks/view.ts`, with tests in `tests/`. `hooks/tracker.tsx` only wires events to those functions.
- Every hook must pass its event on unchanged (`next(e)`) and end with `.catch(($, e, next) => next(e))`, so a bug never breaks Claude Code.
- While the tracker is off, hooks return `next(e)` at once and nothing polls.
- Bump `STATE_SHAPE` in `tracker.tsx` when `TrackerState` changes shape.
- Check with `claude plugin validate .` and `claude plugin test .`; try it with `claude --plugin-dir .`.
- This is an original project: do not copy code from other mods.
