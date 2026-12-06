import { describe, expect, test } from 'claude-code/testing'

import { contextWarning, emptyState, isoOf, levelOf, measured, rememberedLimits, sessionStarted, withAgents } from '../hooks/model'
import { bar, compactLine, lines, limitLabel, resetsIn } from '../hooks/view'

const NOW = Date.parse('2026-12-06T12:00:00Z')

const FIVE = { kind: 'five_hour', percent: 12, resetsAt: '2026-12-06T14:30:00Z' }
const WEEK = { kind: 'seven_day', percent: 41, resetsAt: '2026-12-09T12:00:00Z' }

describe('measurements', () => {
  test('context percent, tokens and window are kept', () => {
    const s = measured(emptyState(), { tokens: 84_000, window: 200_000, percent: 42 }, NOW)
    expect(s.context.percent).toBe(42)
    expect(s.context.tokens).toBe(84_000)
  })

  test('percent is worked out when not reported', () => {
    const s = measured(emptyState(), { tokens: 50_000, window: 200_000 }, NOW)
    expect(s.context.percent).toBe(25)
  })

  test('limits are replaced only when reported', () => {
    let s = measured(emptyState(), { tokens: 1, limits: [FIVE, WEEK] }, NOW)
    s = measured(s, { tokens: 2 }, NOW)
    expect(s.limits.length).toBe(2)
  })

  test('remembered limits show until fresh ones arrive', () => {
    let s = rememberedLimits(emptyState(), [FIVE, { nope: true }])
    expect(s.limits.length).toBe(1)
    expect(s.limitsFromBefore).toBe(true)
    s = measured(s, { tokens: 1, limits: [WEEK] }, NOW)
    expect(s.limitsFromBefore).toBe(undefined)
    expect(s.limits[0]?.kind).toBe('seven_day')
  })

  test('reset times in seconds or ms become ISO', () => {
    expect(isoOf(1_765_000_000)).toBe(new Date(1_765_000_000_000).toISOString())
    expect(isoOf(1_765_000_000_000)).toBe(new Date(1_765_000_000_000).toISOString())
    expect(isoOf('2026-12-06T14:30:00Z')).toBe('2026-12-06T14:30:00Z')
    expect(isoOf(undefined)).toBe(undefined)
  })
})

describe('context warning', () => {
  test('levels', () => {
    expect(levelOf(50, 75, 90)).toBe('ok')
    expect(levelOf(80, 75, 90)).toBe('warn')
    expect(levelOf(95, 75, 90)).toBe('alert')
    expect(levelOf(95, 0, 0)).toBe('ok')
  })

  test('warns once per crossing, and again after dropping back', () => {
    let s = measured(emptyState(), { tokens: 1, percent: 80 }, NOW)
    let r = contextWarning(s, 75, 90)
    expect(r.warn).toBe('warn')
    r = contextWarning(r.state, 75, 90)
    expect(r.warn).toBe(undefined)
    s = measured(r.state, { tokens: 1, percent: 92 }, NOW)
    r = contextWarning(s, 75, 90)
    expect(r.warn).toBe('alert')
    s = measured(r.state, { tokens: 1, percent: 10 }, NOW)
    r = contextWarning(s, 75, 90)
    expect(r.warn).toBe(undefined)
    s = measured(r.state, { tokens: 1, percent: 78 }, NOW)
    expect(contextWarning(s, 75, 90).warn).toBe('warn')
  })
})

describe('usage view', () => {
  test('bar', () => {
    expect(bar(50, 10)).toBe('█████░░░░░')
    expect(bar(150, 4)).toBe('████')
  })

  test('reset times and labels', () => {
    expect(resetsIn('2026-12-06T14:30:00Z', NOW)).toBe('in 2h30m')
    expect(resetsIn('2026-12-06T11:00:00Z', NOW)).toBe('')
    expect(limitLabel('five_hour')).toBe('5-hour')
    expect(limitLabel('seven_day')).toBe('Weekly')
  })

  test('the usage section shows context, 5-hour and weekly', () => {
    const s = measured(emptyState(), { tokens: 84_000, window: 200_000, percent: 42, limits: [WEEK, FIVE] }, NOW)
    const text = lines(s, { cols: 80, sessionsShown: 5, now: NOW }).map(l => l.text)
    expect(text.some(t => t.startsWith('  Context') && t.includes('42% 84k/200k'))).toBe(true)
    const five = text.findIndex(t => t.includes('5-hour'))
    const week = text.findIndex(t => t.includes('Weekly'))
    expect(five > 0 && week > five).toBe(true)
    expect(text[five]?.includes('12% · resets in 2h30m')).toBe(true)
  })

  test('a section switched off is left out', () => {
    const text = lines(emptyState(), {
      cols: 80,
      sessionsShown: 5,
      now: NOW,
      sections: { usage: false, agents: true, skills: false, hooks: false, sessions: false },
    }).map(l => l.text)
    expect(text.includes('Usage')).toBe(false)
    expect(text.includes('Skills')).toBe(false)
    expect(text.includes('Agents')).toBe(true)
  })

  test('subagent cost and total', () => {
    const s = withAgents(emptyState(), [
      { id: 'a', type: 'Explore', description: 'x', status: 'running', costUsd: 0.12 },
      { id: 'b', type: 'Plan', description: 'y', status: 'completed', costUsd: 0.3 },
    ])
    const text = lines(s, { cols: 80, sessionsShown: 5, now: NOW }).map(l => l.text)
    expect(text.some(t => t.includes('$0.12'))).toBe(true)
    expect(text).toContain('  subagents total: $0.42')
  })

  test('the line above the prompt', () => {
    let s = sessionStarted(emptyState(), 's', '/w/app', NOW)
    s = measured(s, { tokens: 1, percent: 80, costUsd: 1.5, limits: [FIVE, WEEK] }, NOW)
    s = withAgents(s, [{ id: 'a', type: 'Explore', description: 'x', status: 'running' }])
    const l = compactLine(s, { cols: 100, sessionsShown: 5, now: NOW })
    expect(l.text).toBe('ctx 80% · 5h 12% · wk 41% · ○ main + 1 agent · $1.50')
    expect(l.color).toBe('yellow')
  })
})

describe('missing counts', () => {
  test('a measurement without tokens keeps the last count', () => {
    let s = measured(emptyState(), { tokens: 84_000, window: 200_000, percent: 42 }, NOW)
    s = measured(s, { window: 200_000 }, NOW)
    expect(s.context.tokens).toBe(84_000)
    expect(s.context.percent).toBe(42)
  })
})
