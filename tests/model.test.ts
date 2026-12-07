import { describe, expect, test } from 'claude-code/testing'

import {
  emptyState,
  hooksFromSettings,
  isRunning,
  measured,
  sessionStarted,
  skillEnded,
  skillStarted,
  toolCalled,
  withAgents,
} from '../hooks/model'

const NOW = 1_700_000_000_000

describe('agents', () => {
  test('ended statuses are not running', () => {
    expect(isRunning('running')).toBe(true)
    expect(isRunning('completed')).toBe(false)
    expect(isRunning('Failed')).toBe(false)
  })

  test('subagent tokens add up on the current session', () => {
    let s = sessionStarted(emptyState(), 's1', '/work/app', NOW)
    s = withAgents(s, [
      { id: 'a', type: 'Explore', description: 'find', status: 'running', tokens: 1000 },
      { id: 'b', type: 'Plan', description: 'plan', status: 'completed', tokens: 500 },
    ])
    expect(s.sessions[0]?.subagentTokens).toBe(1500)
  })

  test('main tool calls count, subagent ones do not', () => {
    const s = toolCalled(toolCalled(emptyState(), undefined, 'Bash', 'Bash ls', NOW), 'sub-1', 'Read', 'Read a.kt', NOW)
    expect(s.main.toolCalls).toBe(1)
  })
})

describe('skills', () => {
  test('a skill runs, then ends', () => {
    let s = skillStarted(emptyState(), { id: 't1', name: 'pdf' }, NOW)
    expect(s.skills[0]?.endedAt).toBe(undefined)
    s = skillEnded(s, 't1', false, NOW + 5000)
    expect(s.skills[0]?.endedAt).toBe(NOW + 5000)
    expect(s.skills[0]?.failed).toBe(undefined)
  })

  test('the same call is not added twice', () => {
    let s = skillStarted(emptyState(), { id: 't1', name: 'pdf' }, NOW)
    s = skillStarted(s, { id: 't1', name: 'pdf' }, NOW + 1)
    expect(s.skills.length).toBe(1)
  })
})

describe('sessions', () => {
  test('a new session goes first and the old ones are kept', () => {
    const old = { id: 'old', startedAt: NOW - 1, updatedAt: NOW - 1, contextTokens: 10, subagentTokens: 0 }
    const s = sessionStarted(emptyState(), 'new', '/x', NOW, [old])
    expect(s.sessions.map(x => x.id)).toEqual(['new', 'old'])
  })

  test('a measurement updates only the current session', () => {
    const old = { id: 'old', startedAt: NOW - 1, updatedAt: NOW - 1, contextTokens: 10, subagentTokens: 0 }
    let s = sessionStarted(emptyState(), 'new', '/x', NOW, [old])
    s = measured(s, { tokens: 42_000, window: 200_000, costUsd: 0.31 }, NOW + 1)
    expect(s.sessions[0]?.contextTokens).toBe(42_000)
    expect(s.sessions[1]?.contextTokens).toBe(10)
  })
})

describe('hooks from settings', () => {
  test('reads events, matchers and command counts', () => {
    const hooks = hooksFromSettings({
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'a' }, { type: 'command', command: 'b' }] }],
    })
    expect(hooks).toEqual([
      { event: 'PreToolUse', matcher: 'Bash', commands: 1 },
      { event: 'Stop', matcher: '', commands: 2 },
    ])
  })

  test('ignores anything malformed', () => {
    expect(hooksFromSettings(undefined)).toEqual([])
    expect(hooksFromSettings({ Stop: 'nope', X: [null, { hooks: [] }] })).toEqual([])
  })
})
