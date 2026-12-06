// Pure state for the tracker. Nothing in this file talks to Claude Code: every
// function takes the current state and returns a new one, so it is easy to test
// (see tests/model.test.ts) and easy to reason about.

import type { AgentRow, HookInfo, SessionTokens, SkillRun, TrackerState } from '../types'

export type { AgentRow, HookInfo, SessionTokens, SkillRun, TrackerState }

/** Most sessions kept in history. */
export const SESSIONS_KEPT = 20
/** Most finished skill runs kept for the "recent" list. */
const SKILLS_KEPT = 10

export function emptyState(): TrackerState {
  return { main: { busy: false, toolCalls: 0 }, agents: [], skills: [], hooks: [], sessions: [] }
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

/** Claude Code measured the session's context and cost. */
export function measured(s: TrackerState, m: { tokens: number; window?: number; costUsd?: number }, now: number): TrackerState {
  return patchSession(s, x => ({
    ...x,
    contextTokens: m.tokens,
    window: m.window ?? x.window,
    costUsd: m.costUsd ?? x.costUsd,
    updatedAt: now,
  }))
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
