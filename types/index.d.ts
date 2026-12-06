// The types the tracker keeps, and its $.state contract. Claude Code requires
// this file to be self-contained: no imports. hooks/model.ts imports from here.
// Bump STATE_SHAPE in hooks/tracker.tsx when TrackerState changes shape, so a
// hot reload ignores what older code stored instead of misreading it.

/** One agent as the tracker shows it: the main conversation or a subagent. */
export type AgentRow = {
  id: string
  parentId?: string
  /** The agent type, e.g. `Explore` or `general-purpose`. */
  type: string
  /** The short task description given when it was started. */
  description: string
  /** The status Claude Code reports (`running`, `completed`, `failed`, ...). */
  status: string
  model?: string
  /** Tokens in the agent's context right now. */
  tokens?: number
  costUsd?: number
}

/** A skill that was invoked through the Skill tool. */
export type SkillRun = {
  /** The tool call's id, so the end can be matched to the start. */
  id: string
  name: string
  /** Undefined for the main conversation. */
  agentId?: string
  startedAt: number
  endedAt?: number
  failed?: boolean
  /** `tool`: Claude called the Skill tool. `command`: you typed it as a slash command; it ends with the turn. */
  via?: 'tool' | 'command'
}

/** The tools one agent (or main) has called. */
export type AgentTools = {
  /** Calls per tool name, e.g. { Bash: 9, Read: 5 }. */
  counts: Record<string, number>
  /** The last call, short: `Bash ./gradlew test`. */
  last?: string
  lastAt?: number
}

/** A hook configured in Claude Code's settings (settings.json `hooks`). */
export type HookInfo = {
  /** The hook event, e.g. `PreToolUse` or `Stop`. */
  event: string
  /** The matcher, e.g. `Bash` or `Edit|Write`; empty matches everything. */
  matcher: string
  /** How many commands run for this event and matcher. */
  commands: number
}

/** Token use of one session, kept across sessions. */
export type SessionTokens = {
  id: string
  /** The folder the session ran in, for a readable label. */
  cwd?: string
  startedAt: number
  updatedAt: number
  /** Tokens in the main context at the last measurement. */
  contextTokens: number
  /** The context window size, when known. */
  window?: number
  /** Tokens of all subagents of the session, at their last reading. */
  subagentTokens: number
  costUsd?: number
}

/** A subscription usage window as Claude Code reports it. */
export type UsageLimit = {
  /** `five_hour` (the 5-hour window), `seven_day` (the weekly window), or another kind. */
  kind: string
  /** Share used, 0 to 100. */
  percent: number
  /** When the window resets, ISO 8601. */
  resetsAt?: string
}

/** How full the context window is, against the warning thresholds. */
export type ContextLevel = 'ok' | 'warn' | 'alert'

export type TrackerState = {
  sessionId?: string
  main: {
    model?: string
    busy: boolean
    toolCalls: number
  }
  agents: AgentRow[]
  /** Tool calls per agent: `main` for the main conversation, else the subagent's id. */
  tools: Record<string, AgentTools>
  skills: SkillRun[]
  hooks: HookInfo[]
  /** This session first, then earlier ones, newest first. */
  sessions: SessionTokens[]
  /** The current context window use. */
  context: {
    tokens?: number
    window?: number
    /** Share of the window used, 0 to 100. */
    percent?: number
    /** The level already warned about, so a warning shows once per crossing. */
    warned: ContextLevel
  }
  /** Subscription usage windows, the last ones Claude Code reported. */
  limits: UsageLimit[]
  /** The limits come from an earlier session, until this one reports them. */
  limitsFromBefore?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'process-tracker': {
      tracker: Shaped<TrackerState>
    }
  }
}
