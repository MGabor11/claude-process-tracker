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

export type TrackerState = {
  sessionId?: string
  main: {
    model?: string
    busy: boolean
    toolCalls: number
  }
  agents: AgentRow[]
  skills: SkillRun[]
  hooks: HookInfo[]
  /** This session first, then earlier ones, newest first. */
  sessions: SessionTokens[]
}

declare module 'claude-code' {
  interface PluginState {
    'process-tracker': {
      tracker: Shaped<TrackerState>
    }
  }
}
