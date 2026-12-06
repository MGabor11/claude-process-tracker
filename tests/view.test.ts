import { describe, expect, test } from 'claude-code/testing'

import { emptyState, sessionStarted, skillStarted } from '../hooks/model'
import { duration, fit, lines, tokens } from '../hooks/view'

const NOW = 1_700_000_000_000

describe('formatting', () => {
  test('tokens', () => {
    expect(tokens(950)).toBe('950')
    expect(tokens(1234)).toBe('1.2k')
    expect(tokens(45_600)).toBe('46k')
    expect(tokens(1_250_000)).toBe('1.3M')
  })

  test('duration', () => {
    expect(duration(9_000)).toBe('9s')
    expect(duration(65_000)).toBe('1m05s')
  })

  test('fit cuts with an ellipsis', () => {
    expect(fit('abcdef', 4)).toBe('abc…')
    expect(fit('abc', 4)).toBe('abc')
  })
})

describe('the pane', () => {
  test('an empty session shows each section', () => {
    const text = lines(emptyState(), { cols: 60, sessionsShown: 5, now: NOW }).map(l => l.text)
    expect(text).toContain('Agents')
    expect(text).toContain('Skills')
    expect(text).toContain('Hooks (configured)')
    expect(text).toContain('Tokens per session')
  })

  test('a running skill shows its time so far', () => {
    let s = sessionStarted(emptyState(), 's1', '/work/app', NOW)
    s = skillStarted(s, { id: 't', name: 'pdf' }, NOW)
    const text = lines(s, { cols: 60, sessionsShown: 5, now: NOW + 3000 }).map(l => l.text)
    expect(text).toContain('  ● pdf · 3s')
  })

  test('no line is wider than the pane', () => {
    const s = sessionStarted(emptyState(), 'a-very-long-session-id', '/a/very/long/folder/name/for/testing', NOW)
    for (const l of lines(s, { cols: 20, sessionsShown: 5, now: NOW })) expect(l.text.length <= 20).toBe(true)
  })
})
