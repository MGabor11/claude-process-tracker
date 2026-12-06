import { describe, expect, test } from 'claude-code/testing'

import {
  describeCall,
  emptyState,
  skillEnded,
  skillStarted,
  skillsEndedWithTurn,
  slashCommandOf,
  toolCalled,
  topTools,
  withAgents,
} from '../hooks/model'
import { compactLine, lines } from '../hooks/view'

const NOW = 1_765_000_000_000

describe('tool calls per agent', () => {
  test('counted per agent, with the last call', () => {
    let s = toolCalled(emptyState(), undefined, 'Bash', 'Bash ./gradlew test', NOW)
    s = toolCalled(s, undefined, 'Read', 'Read MainActivity.kt', NOW + 1)
    s = toolCalled(s, undefined, 'Bash', 'Bash ./gradlew lint', NOW + 2)
    s = toolCalled(s, 'sub', 'Grep', 'Grep TODO', NOW + 3)
    expect(s.tools.main?.counts).toEqual({ Bash: 2, Read: 1 })
    expect(s.tools.main?.last).toBe('Bash ./gradlew lint')
    expect(s.tools.sub?.counts).toEqual({ Grep: 1 })
    expect(topTools(s.tools.main, 4)).toEqual([
      ['Bash', 2],
      ['Read', 1],
    ])
  })

  test('describeCall says what a call does', () => {
    expect(describeCall('Bash', { command: './gradlew   connectedAndroidTest' })).toBe('Bash ./gradlew connectedAndroidTest')
    expect(describeCall('Read', { file_path: '/p/app/src/MainActivity.kt' })).toBe('Read MainActivity.kt')
    expect(describeCall('Grep', { pattern: 'TODO' })).toBe('Grep TODO')
    expect(describeCall('WebFetch', { url: 'https://developer.android.com/x' })).toBe('WebFetch developer.android.com')
    expect(describeCall('mcp__github__create_issue', {})).toBe('github:create_issue')
    expect(describeCall('TodoWrite', {})).toBe('TodoWrite')
  })

  test('the pane lists the tools under main and under a running subagent', () => {
    let s = withAgents(emptyState(), [{ id: 'sub', type: 'Explore', description: 'map', status: 'running' }])
    s = { ...s, main: { ...s.main, busy: true } }
    s = toolCalled(s, undefined, 'Bash', 'Bash adb devices', NOW)
    s = toolCalled(s, 'sub', 'Glob', 'Glob **/*.kt', NOW)
    const text = lines(s, { cols: 80, sessionsShown: 5, now: NOW }).map(l => l.text)
    expect(text).toContain('    tools: Bash 1')
    expect(text).toContain('    ▸ Bash adb devices')
    expect(text).toContain('    tools: Glob 1')
    expect(text).toContain('    ▸ Glob **/*.kt')
    expect(compactLine(s, { cols: 200, sessionsShown: 5, now: NOW }).text.includes('▸ Bash adb devices')).toBe(true)
  })
})

describe('skills typed as slash commands', () => {
  test('a skill command is recognised, built-ins are not', () => {
    expect(slashCommandOf(undefined, '/device-test all')).toBe('device-test')
    expect(slashCommandOf('device-test', '')).toBe('device-test')
    expect(slashCommandOf({ name: 'my-plugin:deploy' }, '')).toBe('my-plugin:deploy')
    expect(slashCommandOf(undefined, '/model sonnet')).toBe(undefined)
    expect(slashCommandOf(undefined, '/ptrack off')).toBe(undefined)
    expect(slashCommandOf(undefined, 'run the device tests')).toBe(undefined)
  })

  test('runs until the main turn ends, and shows with its slash', () => {
    let s = skillStarted(emptyState(), { id: 'c1', name: 'device-test', via: 'command' }, NOW)
    expect(lines(s, { cols: 80, sessionsShown: 5, now: NOW + 4000 }).map(l => l.text)).toContain('  ● /device-test · 4s')
    s = skillsEndedWithTurn(s, 'some-subagent', NOW + 5000)
    expect(s.skills[0]?.endedAt).toBe(undefined)
    s = skillsEndedWithTurn(s, undefined, NOW + 9000)
    expect(s.skills[0]?.endedAt).toBe(NOW + 9000)
  })

  test('a skill called by a subagent ends with that subagent\'s turn', () => {
    let s = skillStarted(emptyState(), { id: 't1', name: 'pdf', agentId: 'sub', via: 'tool' }, NOW)
    s = skillsEndedWithTurn(s, undefined, NOW + 1)
    expect(s.skills[0]?.endedAt).toBe(undefined)
    s = skillsEndedWithTurn(s, 'sub', NOW + 2)
    expect(s.skills[0]?.endedAt).toBe(NOW + 2)
  })

  test('a failed call ends at once', () => {
    let s = skillStarted(emptyState(), { id: 't1', name: 'pdf', via: 'tool' }, NOW)
    s = skillEnded(s, 't1', true, NOW + 1)
    expect(s.skills[0]?.failed).toBe(true)
  })
})
