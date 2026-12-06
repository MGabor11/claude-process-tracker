// The $.state contract of claude-process-tracker: what it keeps for a session.
// Bump STATE_SHAPE in hooks/tracker.tsx when the shape of TrackerState changes,
// so a hot reload ignores what older code stored instead of misreading it.
import type { TrackerState } from '../hooks/model'

// `Shaped<T>` comes from Claude Code's own 'claude-code' module.

declare module 'claude-code' {
  interface PluginState {
    'claude-process-tracker': {
      tracker: Shaped<TrackerState>
    }
  }
}
