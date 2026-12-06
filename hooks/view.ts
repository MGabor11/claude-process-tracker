// Turns the tracker's state into plain lines of text. Pure, so the pane and the
// line above the prompt in tracker.tsx only have to draw each line, and tests
// can check the wording.

import type { TrackerState } from './model'
import { isRunning, levelOf, topTools } from './model'
import type { AgentTools } from './model'

export type Line = {
  text: string
  color?: 'green' | 'yellow' | 'red' | 'cyan' | 'magenta'
  bold?: boolean
  dim?: boolean
}

/** Which sections are shown. Each one is an option in /config. */
export type Sections = {
  usage: boolean
  agents: boolean
  skills: boolean
  hooks: boolean
  sessions: boolean
}

export const ALL_SECTIONS: Sections = { usage: true, agents: true, skills: true, hooks: true, sessions: true }

export type ViewOptions = {
  /** Width in columns. */
  cols: number
  /** How many sessions the token list shows. */
  sessionsShown: number
  now: number
  /** Which sections to show (default: all). */
  sections?: Sections
  /** Percent where a bar turns yellow, and red (0: never). */
  warnAt?: number
  alertAt?: number
}

/** 1234 -> "1.2k", 1234567 -> "1.2M". */
export function tokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
  return `${(n / 1_000_000).toFixed(1)}M`
}

export function usd(n: number | undefined): string {
  return n === undefined ? '' : `$${n.toFixed(2)}`
}

/** 65_000 ms -> "1m05s". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

/** Cut a text to `cols` columns, with an ellipsis. */
export function fit(text: string, cols: number): string {
  if (cols <= 0) return ''
  return text.length <= cols ? text : `${text.slice(0, Math.max(0, cols - 1))}…`
}

/** A bar of `width` cells, filled to `percent`. */
export function bar(percent: number, width: number): string {
  const p = Math.min(100, Math.max(0, percent))
  const full = Math.round((p / 100) * width)
  return '█'.repeat(full) + '░'.repeat(Math.max(0, width - full))
}

/** "in 2h10m" until an ISO time; empty if unknown or already past. */
export function resetsIn(iso: string | undefined, now: number): string {
  const at = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(at) || at <= now) return ''
  const m = Math.round((at - now) / 60_000)
  if (m < 60) return `in ${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `in ${h}h${String(m % 60).padStart(2, '0')}m`
  return `in ${Math.round(h / 24)}d`
}

/** The label of a subscription usage window. */
export function limitLabel(kind: string): string {
  if (kind === 'five_hour') return '5-hour'
  if (kind === 'seven_day') return 'Weekly'
  return kind.replace(/_/g, ' ')
}

function limitOrder(kind: string): number {
  return kind === 'five_hour' ? 0 : kind === 'seven_day' ? 1 : 2
}

function levelColor(percent: number | undefined, warnAt: number, alertAt: number): Line['color'] {
  const level = levelOf(percent, warnAt, alertAt)
  return level === 'alert' ? 'red' : level === 'warn' ? 'yellow' : 'green'
}

/** The last folder of a path: "/home/me/work/app" -> "app". */
function folder(path: string | undefined): string {
  if (!path) return ''
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

/** The side pane: one line per row, section by section. */
export function lines(s: TrackerState, o: ViewOptions): Line[] {
  const out: Line[] = []
  const add = (l: Line) => out.push({ ...l, text: fit(l.text, o.cols) })
  const heading = (text: string) => add({ text, bold: true, color: 'cyan' })
  const show = o.sections ?? ALL_SECTIONS
  const warnAt = o.warnAt ?? 75
  const alertAt = o.alertAt ?? 90

  if (show.usage) usageSection(s, o, add, heading, warnAt, alertAt)
  if (show.agents) agentsSection(s, add, heading)
  if (show.skills) skillsSection(s, o, add, heading)
  if (show.hooks) hooksSection(s, add, heading)
  if (show.sessions) sessionsSection(s, o, add, heading)

  add({ text: '/ptrack off to switch off · /config for options', dim: true })
  return out
}

type Add = (l: Line) => void

// Usage: the context window and the subscription windows, each with a bar.
function usageSection(s: TrackerState, o: ViewOptions, add: Add, heading: (t: string) => void, warnAt: number, alertAt: number): void {
  heading('Usage')
  const barWidth = Math.max(5, Math.min(20, o.cols - 30))
  const c = s.context
  if (c.percent === undefined) add({ text: '  Context: no measurement yet', dim: true })
  else {
    const size = c.tokens !== undefined ? ` ${tokens(c.tokens)}${c.window ? `/${tokens(c.window)}` : ''}` : ''
    add({ text: `  ${'Context'.padEnd(7)} ${bar(c.percent, barWidth)} ${Math.round(c.percent)}%${size}`, color: levelColor(c.percent, warnAt, alertAt) })
  }
  const limits = [...s.limits].sort((a, b) => limitOrder(a.kind) - limitOrder(b.kind))
  if (limits.length === 0) add({ text: '  Plan usage: not reported yet', dim: true })
  for (const l of limits) {
    const reset = resetsIn(l.resetsAt, o.now)
    add({
      text: `  ${limitLabel(l.kind).padEnd(7)} ${bar(l.percent, barWidth)} ${Math.round(l.percent)}%${reset ? ` · resets ${reset}` : ''}`,
      color: levelColor(l.percent, warnAt, alertAt),
      dim: s.limitsFromBefore,
    })
  }
  if (limits.length > 0 && s.limitsFromBefore) add({ text: '  (from an earlier session)', dim: true })
}

// Agents: main first, then subagents (running first), each with tokens and cost.
function agentsSection(s: TrackerState, add: Add, heading: (t: string) => void): void {
  heading('Agents')
  const main = s.main
  add({
    text: `${main.busy ? '●' : '○'} main${main.model ? ` · ${main.model}` : ''} · ${main.toolCalls} tool calls`,
    color: main.busy ? 'green' : undefined,
  })
  toolLines(s.tools.main, '    ', main.busy, add)
  const subs = [...s.agents].sort((a, b) => Number(isRunning(b.status)) - Number(isRunning(a.status)))
  if (subs.length === 0) add({ text: '  no subagents', dim: true })
  for (const a of subs) {
    const running = isRunning(a.status)
    const failed = a.status.toLowerCase() === 'failed'
    const extra = [a.model, a.tokens !== undefined ? `${tokens(a.tokens)} tok` : undefined, a.costUsd !== undefined ? usd(a.costUsd) : undefined]
      .filter(Boolean)
      .join(' · ')
    add({
      text: `${a.parentId ? '    ' : '  '}${running ? '●' : failed ? '✗' : '✓'} ${a.type}: ${a.description}${extra ? ` (${extra})` : ''}`,
      color: running ? 'green' : failed ? 'red' : undefined,
      dim: !running && !failed,
    })
    toolLines(s.tools[a.id], a.parentId ? '      ' : '    ', running, add)
  }
  const total = s.agents.reduce((sum, a) => sum + (a.costUsd ?? 0), 0)
  if (s.agents.some(a => a.costUsd !== undefined)) add({ text: `  subagents total: ${usd(total)}`, dim: true })
}

/** Under an agent: its most used tools, and its last call (only while it runs). */
function toolLines(t: AgentTools | undefined, indent: string, running: boolean, add: Add): void {
  const top = topTools(t, 4)
  if (top.length > 0) add({ text: `${indent}tools: ${top.map(([name, n]) => `${shortTool(name)} ${n}`).join(' · ')}`, dim: true })
  if (running && t?.last) add({ text: `${indent}▸ ${t.last}`, color: 'magenta' })
}

/** `mcp__github__create_issue` -> `github:create_issue`. */
function shortTool(name: string): string {
  return name.startsWith('mcp__') ? name.slice(5).replace('__', ':') : name
}

/** A skill's name as shown: typed ones with their slash. */
function skillName(k: { name: string; via?: string }): string {
  return k.via === 'command' ? `/${k.name}` : k.name
}

// Skills: running ones, then the most recent finished ones.
function skillsSection(s: TrackerState, o: ViewOptions, add: Add, heading: (t: string) => void): void {
  heading('Skills')
  if (s.skills.length === 0) add({ text: '  none used yet', dim: true })
  for (const k of [...s.skills].reverse()) {
    const running = k.endedAt === undefined
    const took = duration((k.endedAt ?? o.now) - k.startedAt)
    add({
      text: `  ${running ? '●' : k.failed ? '✗' : '✓'} ${skillName(k)} · ${took}${k.agentId ? ' · in subagent' : ''}`,
      color: running ? 'green' : k.failed ? 'red' : undefined,
      dim: !running && !k.failed,
    })
  }
}

// Hooks: configured in settings. Claude Code does not report hook runs to mods, so this is what *can* run.
function hooksSection(s: TrackerState, add: Add, heading: (t: string) => void): void {
  heading('Hooks (configured)')
  if (s.hooks.length === 0) add({ text: '  none configured', dim: true })
  for (const h of s.hooks) add({ text: `  ${h.event}${h.matcher ? ` [${h.matcher}]` : ''} · ${h.commands} cmd` })
}

// Tokens per session: this one first, then earlier ones.
function sessionsSection(s: TrackerState, o: ViewOptions, add: Add, heading: (t: string) => void): void {
  heading('Tokens per session')
  const shown = s.sessions.slice(0, Math.max(1, o.sessionsShown))
  if (shown.length === 0) add({ text: '  no measurement yet', dim: true })
  for (const x of shown) {
    const current = x.id === s.sessionId
    const ctx = x.window ? `${tokens(x.contextTokens)}/${tokens(x.window)}` : tokens(x.contextTokens)
    const sub = x.subagentTokens > 0 ? ` + ${tokens(x.subagentTokens)} sub` : ''
    const label = folder(x.cwd) || x.id.slice(0, 8)
    add({
      text: `  ${current ? '▸' : ' '} ${label} · ${ctx}${sub}${x.costUsd !== undefined ? ` · ${usd(x.costUsd)}` : ''}`,
      bold: current,
      dim: !current,
    })
  }
}

/** The one line shown above the prompt: the essentials of each shown section, cut to the width. */
export function compactLine(s: TrackerState, o: ViewOptions): Line {
  const parts: string[] = []
  const show = o.sections ?? ALL_SECTIONS
  if (show.usage) {
    if (s.context.percent !== undefined) parts.push(`ctx ${Math.round(s.context.percent)}%`)
    for (const l of [...s.limits].sort((a, b) => limitOrder(a.kind) - limitOrder(b.kind))) {
      const short = l.kind === 'five_hour' ? '5h' : l.kind === 'seven_day' ? 'wk' : limitLabel(l.kind)
      parts.push(`${short} ${Math.round(l.percent)}%`)
    }
  }
  if (show.agents) {
    const running = s.agents.filter(a => isRunning(a.status)).length
    parts.push(`${s.main.busy ? '●' : '○'} main${running > 0 ? ` + ${running} agent${running === 1 ? '' : 's'}` : ''}`)
    const last = s.tools.main?.last
    if (s.main.busy && last) parts.push(`▸ ${fit(last, 30)}`)
  }
  if (show.skills) {
    const skills = s.skills.filter(k => k.endedAt === undefined).map(skillName)
    if (skills.length > 0) parts.push(`skill: ${skills.join(', ')}`)
  }
  if (show.sessions) {
    const cur = s.sessions.find(x => x.id === s.sessionId)
    if (cur?.costUsd !== undefined) parts.push(usd(cur.costUsd))
  }
  const worst = Math.max(s.context.percent ?? 0, ...s.limits.map(l => l.percent))
  const level = levelOf(worst, o.warnAt ?? 75, o.alertAt ?? 90)
  return {
    text: fit(parts.join(' · '), o.cols),
    color: level === 'alert' ? 'red' : level === 'warn' ? 'yellow' : undefined,
    dim: level === 'ok',
  }
}
