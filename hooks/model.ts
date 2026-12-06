// Pure state for the tracker. Nothing in this file talks to Claude Code: every
// function takes the current state and returns a new one, so it is easy to test
// (see tests/model.test.ts) and easy to reason about.

import type { AgentRow, ContextLevel, HookInfo, SessionTokens, SkillRun, TrackerState, UsageLimit } from '../types'

export type { AgentRow, ContextLevel, HookInfo, SessionTokens, SkillRun, TrackerState, UsageLimit }

/** Most sessions kept in history. */
export const SESSIONS_KEPT = 20
/** Most finished skill runs kept for the "recent" list. */
const SKILLS_KEPT = 10

export function emptyState(): TrackerState {
  return {
    main: { busy: false, toolCalls: 0 },
    agents: [],
    skills: [],
    hooks: [],
    sessions: [],
    context: { warned: 'ok' },
    limits: [],
  }
}

const ENDED = new Set(['completed', 'done', 'failed', 'killed', 'stopped', 'cancelled', 'error'])

/** Whether an agent status means it is still at work. */
export function isRunning(status: string): boolean {
  return !ENDED.has(status.toLowerCase())
}

/** Replace the agent list with a fresh reading from Claude Code. */
export function withAgents(s: TrackerState, agents: readonly AgentRow[]): TrackerState {
  const subagentTokens = agents.reduce((sum, a) => sum + (a.tokens ?? 0), 0)
  return { ...patchSession(s, x => ({ ...x, subagentTokens: Math.max(x.subagentTokens, subagentTokens) })), agents: [...agents] }
}

/** A Skill tool call started. */
export function skillStarted(s: TrackerState, run: { id: string; name: string; agentId?: string }, now: number): TrackerState {
  if (s.skills.some(x => x.id === run.id)) return s
  return { ...s, skills: [...s.skills, { ...run, startedAt: now }] }
}

/** A Skill tool call finished. Keeps the running ones and the most recent finished ones. */
export function skillEnded(s: TrackerState, id: string, failed: boolean, now: number): TrackerState {
  const skills = s.skills.map(x => (x.id === id && x.endedAt === undefined ? { ...x, endedAt: now, failed: failed || undefined } : x))
  const running = skills.filter(x => x.endedAt === undefined)
  const done = skills.filter(x => x.endedAt !== undefined).slice(-SKILLS_KEPT)
  return { ...s, skills: [...running, ...done].sort((a, b) => a.startedAt - b.startedAt) }
}

/** A tool call in the main conversation (subagents count in their own rows). */
export function toolCalled(s: TrackerState, agentId: string | undefined): TrackerState {
  return agentId === undefined ? { ...s, main: { ...s.main, toolCalls: s.main.toolCalls + 1 } } : s
}

export function mainBusy(s: TrackerState, busy: boolean): TrackerState {
  return s.main.busy === busy ? s : { ...s, main: { ...s.main, busy } }
}

export function mainModel(s: TrackerState, model: string | undefined): TrackerState {
  return model === undefined || s.main.model === model ? s : { ...s, main: { ...s.main, model } }
}

/** Start tracking a session: it goes to the top of the history (or is moved there). */
export function sessionStarted(
  s: TrackerState,
  id: string,
  cwd: string | undefined,
  now: number,
  history: readonly SessionTokens[] = s.sessions,
): TrackerState {
  const known = history.find(x => x.id === id)
  const current: SessionTokens = known ?? { id, cwd, startedAt: now, updatedAt: now, contextTokens: 0, subagentTokens: 0 }
  const rest = history.filter(x => x.id !== id)
  return { ...s, sessionId: id, sessions: [current, ...rest].slice(0, SESSIONS_KEPT) }
}

export type Measurement = {
  /** Undefined when Claude Code has no count yet: the last one is kept. */
  tokens?: number
  window?: number
  percent?: number
  costUsd?: number
  /** Present when the response reported subscription usage. */
  limits?: readonly UsageLimit[]
}

/** Claude Code measured the session's context, cost and (sometimes) subscription usage. */
export function measured(s: TrackerState, m: Measurement, now: number): TrackerState {
  const window = m.window ?? s.context.window
  const tokens = m.tokens ?? s.context.tokens
  const percent = m.percent ?? (window && tokens !== undefined ? (tokens / window) * 100 : s.context.percent)
  const next = patchSession(s, x => ({
    ...x,
    contextTokens: tokens ?? x.contextTokens,
    window: window ?? x.window,
    costUsd: m.costUsd ?? x.costUsd,
    updatedAt: now,
  }))
  const fresh = m.limits !== undefined && m.limits.length > 0
  return {
    ...next,
    context: { ...s.context, tokens, window, percent },
    limits: fresh ? [...m.limits!] : s.limits,
    limitsFromBefore: fresh ? undefined : s.limitsFromBefore,
  }
}

/** A reset time as ISO 8601, whether it came as text, epoch seconds or epoch milliseconds. */
export function isoOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return value
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return new Date(value < 1e12 ? value * 1000 : value).toISOString()
  return undefined
}

/** Limits remembered from an earlier session, shown until this one reports its own. */
export function rememberedLimits(s: TrackerState, limits: unknown): TrackerState {
  if (s.limits.length > 0 || !Array.isArray(limits)) return s
  const ok = limits.filter(
    (l): l is UsageLimit => l !== null && typeof l === 'object' && typeof l.kind === 'string' && typeof l.percent === 'number',
  )
  return ok.length === 0 ? s : { ...s, limits: ok, limitsFromBefore: true }
}

/** Where a percentage stands against the warning thresholds. */
export function levelOf(percent: number | undefined, warnAt: number, alertAt: number): ContextLevel {
  if (percent === undefined) return 'ok'
  if (alertAt > 0 && percent >= alertAt) return 'alert'
  if (warnAt > 0 && percent >= warnAt) return 'warn'
  return 'ok'
}

const RANK: Record<ContextLevel, number> = { ok: 0, warn: 1, alert: 2 }

/**
 * Whether the context crossed into a higher level than already warned about.
 * Returns the new state and the level to warn about (undefined: no warning).
 * Dropping back (after /compact or /clear) re-arms the warning.
 */
export function contextWarning(s: TrackerState, warnAt: number, alertAt: number): { state: TrackerState; warn?: ContextLevel } {
  const level = levelOf(s.context.percent, warnAt, alertAt)
  if (level === s.context.warned) return { state: s }
  const state = { ...s, context: { ...s.context, warned: level } }
  return RANK[level] > RANK[s.context.warned] ? { state, warn: level } : { state }
}

function patchSession(s: TrackerState, fn: (x: SessionTokens) => SessionTokens): TrackerState {
  if (s.sessionId === undefined) return s
  return { ...s, sessions: s.sessions.map(x => (x.id === s.sessionId ? fn(x) : x)) }
}

/**
 * Read the `hooks` block of Claude Code's settings into a flat list.
 * The settings shape is: { [event]: [{ matcher?: string, hooks: [{ type, command }] }] }.
 * Anything that does not match that shape is skipped, never thrown on.
 */
export function hooksFromSettings(value: unknown): HookInfo[] {
  if (value === null || typeof value !== 'object') return []
  const out: HookInfo[] = []
  for (const [event, groups] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue
    for (const g of groups) {
      if (g === null || typeof g !== 'object') continue
      const group = g as { matcher?: unknown; hooks?: unknown }
      const commands = Array.isArray(group.hooks) ? group.hooks.length : 0
      if (commands === 0) continue
      out.push({ event, matcher: typeof group.matcher === 'string' ? group.matcher : '', commands })
    }
  }
  return out
}
