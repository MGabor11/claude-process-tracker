// Turns the tracker's state into plain lines of text. Pure, so the pane in
// tracker.tsx only has to draw each line, and tests can check the wording.

import type { TrackerState } from './model'
import { isRunning } from './model'

export type Line = {
  text: string
  color?: 'green' | 'yellow' | 'red' | 'cyan' | 'magenta'
  bold?: boolean
  dim?: boolean
}

export type ViewOptions = {
  /** Width of the pane in columns. */
  cols: number
  /** How many sessions the token list shows. */
  sessionsShown: number
  now: number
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

/** The last folder of a path: "/home/me/work/app" -> "app". */
function folder(path: string | undefined): string {
  if (!path) return ''
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

export function lines(s: TrackerState, o: ViewOptions): Line[] {
  const out: Line[] = []
  const add = (l: Line) => out.push({ ...l, text: fit(l.text, o.cols) })
  const heading = (text: string) => add({ text, bold: true, color: 'cyan' })

  // Agents: main first, then subagents (running first).
  heading('Agents')
  const main = s.main
  add({
    text: `${main.busy ? '●' : '○'} main${main.model ? ` · ${main.model}` : ''} · ${main.toolCalls} tool calls`,
    color: main.busy ? 'green' : undefined,
  })
  const subs = [...s.agents].sort((a, b) => Number(isRunning(b.status)) - Number(isRunning(a.status)))
  if (subs.length === 0) add({ text: '  no subagents', dim: true })
  for (const a of subs) {
    const running = isRunning(a.status)
    const failed = a.status.toLowerCase() === 'failed'
    const extra = [a.model, a.tokens !== undefined ? `${tokens(a.tokens)} tok` : undefined].filter(Boolean).join(' · ')
    add({
      text: `${a.parentId ? '    ' : '  '}${running ? '●' : failed ? '✗' : '✓'} ${a.type}: ${a.description}${extra ? ` (${extra})` : ''}`,
      color: running ? 'green' : failed ? 'red' : undefined,
      dim: !running && !failed,
    })
  }

  // Skills: running ones, then the most recent finished ones.
  heading('Skills')
  if (s.skills.length === 0) add({ text: '  none used yet', dim: true })
  for (const k of [...s.skills].reverse()) {
    const running = k.endedAt === undefined
    const took = duration((k.endedAt ?? o.now) - k.startedAt)
    add({
      text: `  ${running ? '●' : k.failed ? '✗' : '✓'} ${k.name} · ${took}${k.agentId ? ' · in subagent' : ''}`,
      color: running ? 'green' : k.failed ? 'red' : undefined,
      dim: !running && !k.failed,
    })
  }

  // Hooks: configured in settings. Claude Code does not report hook runs to mods, so this is what *can* run.
  heading('Hooks (configured)')
  if (s.hooks.length === 0) add({ text: '  none configured', dim: true })
  for (const h of s.hooks) {
    add({ text: `  ${h.event}${h.matcher ? ` [${h.matcher}]` : ''} · ${h.commands} cmd` })
  }

  // Tokens per session.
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

  add({ text: '/ptrack off to switch off', dim: true })
  return out
}
