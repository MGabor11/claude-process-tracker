// Claude Process Tracker: the wiring between Claude Code and the tracker.
//
// How it works, in short:
// - Claude Code calls `register(on, options)` once when the plugin loads.
// - `on(event, handler)` hooks an event. Every handler gets `$` (the engine
//   API), the event `e` and `next`. Calling `next(e)` lets Claude Code carry on
//   as normal. This mod only *watches*: it always passes the event on unchanged.
// - `.catch(...)` on each hook means a bug in the mod never breaks Claude Code:
//   the event is passed on as if the mod were not there.
// - The state lives in memory (`state`) and is copied to `$.state` (an atom)
//   so the pane redraws when it changes.
// - `/ptrack` switches the whole thing on and off. Off means: pane closed, no
//   polling, every hook returns `next(e)` straight away. The choice is saved
//   with `$.store`, so it survives a restart.

import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register, Timer } from 'claude-code'

import type { AgentRow, SessionTokens, TrackerState } from './model'
import {
  contextWarning,
  describeCall,
  emptyState,
  isoOf,
  hooksFromSettings,
  mainBusy,
  mainModel,
  measured,
  rememberedLimits,
  sessionStarted,
  skillEnded,
  skillStarted,
  skillsEndedWithTurn,
  slashCommandOf,
  toolCalled,
  withAgents,
} from './model'
import { compactLine, lines } from './view'
import type { Sections, ViewOptions } from './view'

const PANE = 'process-tracker'
const TITLE = 'Process Tracker'
const POLL_MS = 1000
const STATE_SHAPE = 'tracker-3'

type Options = {
  display?: unknown
  startEnabled?: unknown
  columns?: unknown
  sessionsShown?: unknown
  showUsage?: unknown
  showAgents?: unknown
  showSkills?: unknown
  showHooks?: unknown
  showSessions?: unknown
  warnAt?: unknown
  alertAt?: unknown
  contextToast?: unknown
}

type Display = 'pane' | 'line' | 'both'

// The reference must be written with string literals: Claude Code reads it without running the code.
const stateAtom = atom({ plugin: 'process-tracker', key: 'tracker' }, emptyState(), { shape: STATE_SHAPE })

let state: TrackerState = emptyState()
let enabled = false
let interactive = false
let ticker: Timer | undefined
let commandName: string | undefined
let options: Options = {}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback
}

function displayOf(): Display {
  return options.display === 'line' || options.display === 'both' ? options.display : 'pane'
}
const wantsPane = () => displayOf() !== 'line'
const wantsLine = () => displayOf() !== 'pane'

function sectionsOf(): Sections {
  return {
    usage: options.showUsage !== false,
    agents: options.showAgents !== false,
    skills: options.showSkills !== false,
    hooks: options.showHooks !== false,
    sessions: options.showSessions !== false,
  }
}

function viewOptions(cols: number, now: number): ViewOptions {
  return {
    cols,
    now,
    sessionsShown: num(options.sessionsShown, 5, 1, 20),
    sections: sectionsOf(),
    warnAt: num(options.warnAt, 75, 0, 100),
    alertAt: num(options.alertAt, 90, 0, 100),
  }
}

/** Change the in-memory state and push it to the pane. */
async function change($: EngineInterface, fn: (s: TrackerState) => TrackerState): Promise<void> {
  const next = fn(state)
  if (next === state) return
  state = next
  await update($, stateAtom, () => state).catch(() => undefined)
}

function rowOf(a: AgentInfo): AgentRow {
  return {
    id: a.id,
    parentId: a.parentId,
    type: a.type ?? 'agent',
    description: a.description ?? '',
    status: String(a.status ?? 'running'),
    model: a.lastRequest?.model ?? a.model,
    tokens: a.tokenCount,
    costUsd: a.cost?.usd,
  }
}

async function poll($: EngineInterface): Promise<void> {
  const list = await $.agent.list().catch(() => undefined)
  if (!list) return
  const before = JSON.stringify(state.agents)
  const rows = list.map(rowOf)
  if (JSON.stringify(rows) !== before) await change($, s => withAgents(s, rows))
  // A running skill's timer moves: draw again once a second while one runs.
  if (state.skills.some(k => k.endedAt === undefined)) $.ui.invalidate('ui.render')
}

async function saveSessions($: EngineInterface): Promise<void> {
  await $.store.set('sessions', state.sessions).catch(() => undefined)
  if (state.limits.length > 0 && !state.limitsFromBefore) await $.store.set('limits', state.limits).catch(() => undefined)
}

/** After a measurement: warn once when the context passes the warn or alert percent. */
async function checkContext($: EngineInterface): Promise<void> {
  const { state: next, warn } = contextWarning(state, num(options.warnAt, 75, 0, 100), num(options.alertAt, 90, 0, 100))
  await change($, () => next)
  if (warn !== undefined && options.contextToast !== false) {
    const pct = Math.round(state.context.percent ?? 0)
    $.ui.toast(warn === 'alert' ? `Context window ${pct}% full: consider /compact now.` : `Context window ${pct}% full.`)
  }
}

async function readHooks($: EngineInterface): Promise<void> {
  const value = await $.settings.read({ key: 'hooks' }).catch(() => undefined)
  await change($, s => ({ ...s, hooks: hooksFromSettings(value) }))
}

async function openPane($: EngineInterface, focus: boolean): Promise<string> {
  const opened = await $.ui
    .open({ id: PANE, title: TITLE, columns: num(options.columns, 48, 24, 120), ...(focus ? { focus: true as const } : {}) })
    .catch((err: unknown) => ({ isPlaced: false as const, reason: String(err) }))
  return opened.isPlaced ? 'opened' : `waiting for room (${String((opened as { reason?: unknown }).reason ?? 'terminal too narrow')})`
}

function startPolling($: EngineInterface): void {
  ticker?.cancel()
  ticker = $.clock.every(POLL_MS, () => {
    void poll($).catch(() => undefined)
  })
}

function stopPolling(): void {
  ticker?.cancel()
  ticker = undefined
}

async function switchOn($: EngineInterface): Promise<string> {
  enabled = true
  await $.store.set('enabled', true).catch(() => undefined)
  await readHooks($)
  await change($, s => s)
  startPolling($)
  $.ui.invalidate('ui.render')
  const where = wantsPane() ? await openPane($, true) : 'showing above the prompt'
  return `Process tracker on: ${where}.`
}

async function switchOff($: EngineInterface): Promise<string> {
  enabled = false
  await $.store.set('enabled', false).catch(() => undefined)
  stopPolling()
  await $.ui.close({ id: PANE }).catch(() => undefined)
  $.ui.invalidate('ui.render')
  await saveSessions($)
  return 'Process tracker off. /ptrack on switches it back on.'
}

async function ptrack($: EngineInterface, args: string): Promise<{ text: string }> {
  const word = args.trim().toLowerCase()
  if (word === 'on') return { text: await switchOn($) }
  if (word === 'off') return { text: await switchOff($) }
  if (word === 'status') return { text: `Process tracker is ${enabled ? 'on' : 'off'}.` }
  if (word === '' || word === 'toggle') return { text: enabled ? await switchOff($) : await switchOn($) }
  return { text: 'Usage: /ptrack [on|off|status]' }
}

async function registerCommand($: EngineInterface): Promise<string | undefined> {
  const description = 'Process tracker: switch on/off (on, off, status)'
  for (const name of ['ptrack', 'process-tracker']) {
    const got = await $.command.register({ name, description, argumentHint: '[on|off|status]' }).then(
      r => r.command,
      () => undefined,
    )
    if (got) return got
  }
  $.ui.toast('Process tracker: could not register /ptrack')
  return undefined
}

async function boot($: EngineInterface, isInteractive: boolean): Promise<void> {
  interactive = isInteractive
  const now = await $.clock.now()
  const saved = await $.store.get('enabled').catch(() => undefined)
  enabled = typeof saved === 'boolean' ? saved : options.startEnabled !== false

  const history = await $.store.get('sessions').catch(() => undefined)
  const id = await $.session.id().catch(() => undefined)
  const cwd = await $.session.cwd().catch(() => undefined)
  state = emptyState()
  if (id) state = sessionStarted(state, id, cwd, now, Array.isArray(history) ? (history as SessionTokens[]) : [])
  state = mainModel(state, await $.session.model().catch(() => undefined))
  state = rememberedLimits(state, await $.store.get('limits').catch(() => undefined))
  await update($, stateAtom, () => state).catch(() => undefined)

  commandName = await registerCommand($)
  if (enabled) {
    await readHooks($)
    startPolling($)
    if (interactive && wantsPane()) await openPane($, false)
  }
}

export const register: Register = (on, opts: Options) => {
  options = opts

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await boot($, e.isInteractive).catch(() => undefined)
    return result
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    if (enabled) await saveSessions($)
    stopPolling()
    return next(e)
  }).catch(($, e, next) => next(e))

  // Main turn starts and ends: the main row shows ● while Claude works.
  on('turn.start', ($, e, next) => {
    if (enabled && e.agentId === undefined) void change($, s => mainBusy(s, true))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', ($, e, next) => {
    if (enabled) {
      const agentId = e.agentId
      void $.clock.now().then(now => change($, s => skillsEndedWithTurn(s, agentId, now)))
    }
    if (enabled && e.agentId === undefined) {
      void change($, s => mainBusy(s, false)).then(() => saveSessions($))
      void $.session.model().then(m => change($, s => mainModel(s, m)), () => undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A typed prompt: `/device-test` (a skill or custom command, not a built-in) shows as a running skill
  // until the main turn it starts is over.
  on('prompt.submit', ($, e, next) => {
    if (enabled) {
      const ev = e as unknown as { command?: unknown; text?: unknown; origin?: { kind?: string } }
      const typed = ev.origin?.kind === undefined || ev.origin.kind === 'composer' || ev.origin.kind === 'bridge'
      const name = typed ? slashCommandOf(ev.command, ev.text) : undefined
      if (name !== undefined) {
        void $.clock.now().then(now =>
          change($, s => mainBusy(skillStarted(s, { id: `cmd-${now}`, name, via: 'command' }, now), true)),
        )
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Every tool call: counted per agent with what it did; a Skill call shows as running until its turn ends.
  on('tool.call', ($, e, next) => {
    const ran = next(e)
    if (!enabled) return ran
    const input = e as unknown as Readonly<Record<string, unknown>>
    const agentId = e.agentId
    const tool = String(e.tool)
    const detail = describeCall(tool, input)
    void $.clock.now().then(now => change($, s => toolCalled(s, agentId, tool, detail, now)))
    if (tool === 'Skill') {
      const id = typeof input.tool_use_id === 'string' && input.tool_use_id ? input.tool_use_id : `skill-${Date.now()}`
      const name = typeof input.skill === 'string' ? input.skill : typeof input.command === 'string' ? input.command : 'skill'
      void $.clock.now().then(now => change($, s => skillStarted(s, { id, name, agentId, via: 'tool' }, now)))
      // Ends with the agent's turn (turn.complete); only a failed call ends it here.
      void Promise.resolve(ran).then(
        r => ((r as { isError?: boolean }).isError === true ? $.clock.now().then(now => change($, s => skillEnded(s, id, true, now))) : undefined),
        () => $.clock.now().then(now => change($, s => skillEnded(s, id, true, now))),
      )
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Context size and cost of the session, as Claude Code measures it.
  on('session.measure', ($, e, next) => {
    if (enabled) {
      const m = {
        tokens: e.context.tokens,
        window: e.context.window,
        percent: e.context.percent,
        costUsd: e.cost?.usd,
        limits: (e.rateLimits ?? []).map(r => ({ kind: String(r.kind), percent: r.percentUsed, resetsAt: isoOf(r.resetsAt as unknown) })),
      }
      void $.clock
        .now()
        .then(now => change($, s => measured(s, m, now)))
        .then(() => checkContext($))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // The /ptrack command (or /process-tracker if another plugin took the name).
  for (const name of ['ptrack', 'process-tracker']) {
    on('command.run', { command: name }, async ($, e, next) => (commandName === name ? ptrack($, e.args) : next(e))).catch(
      ($, e, next) => (next.called ? next(e) : { text: 'Process tracker: the command failed.' }),
    )
  }

  // The line above the prompt, when Display is `line` or `both`. It steps aside for
  // a survey and while you look at a subagent's transcript.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!enabled || !wantsLine() || e.props.hasSurvey || e.props.view.agentId !== undefined) return next(e)
    const { Text } = $.ui.resolve(e)
    const s = await read($, stateAtom)
    const l = compactLine(s, viewOptions(e.props.bodyColumns, await $.clock.now()))
    if (l.text === '') return next(e)
    return (
      <Text wrap="truncate-end" color={l.color} dimColor={l.dim}>
        {l.text}
      </Text>
    )
  }).catch(($, e, next) => next(e))

  // Draw the pane: one Text per line from view.ts.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, stateAtom)
    const now = await $.clock.now()
    const rows = lines(s, viewOptions(e.props.bodyColumns, now))
    return (
      <Box flexDirection="column">
        {rows.map(l => (
          <Text wrap="truncate" color={l.color} bold={l.bold} dimColor={l.dim}>
            {l.text}
          </Text>
        ))}
      </Box>
    )
  }).catch(($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>Process tracker could not draw.</Text>
  })
}
