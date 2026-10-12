/**
 * Live progress of a running tool call.
 *
 * A tool that works for a while (a sub-agent, a long MCP job) can report
 * what it is doing, one line per step. Whoever runs the call (the engine
 * for adapter and system tools, the widget for host and custom-server
 * tools) passes a listener in {@link ToolCallOptions}, collects the lines
 * and puts them on the pending tool-call part as `artifact.progress`; the
 * tool card draws them while the call has no result. The lines are a
 * display aid only: they never reach the model and are not persisted.
 *
 * Reporting is switched on with `AIEngineDeps.toolProgress` (and the
 * widget's `toolProgress` prop). While it is off no listener is passed and
 * tools run as before.
 */

/** Receives one progress line of a running tool call. */
export type ToolProgressListener = (line: string) => void;

/** Per-call options a tool source receives next to the arguments. */
export interface ToolCallOptions {
  /**
   * Set only while progress reporting is on. A tool reports a line for
   * every step it takes; a source that has nothing to report ignores it.
   */
  onProgress?: ToolProgressListener;
}

/** The shape the tool-call part's `artifact` carries while the call runs. */
export interface ToolProgressArtifact {
  /** One line per step, oldest first. */
  progress: string[];
}

/**
 * The steps on a tool-call part's `artifact`, oldest first. Anything else
 * the artifact holds is ignored, as are non-string or blank lines.
 */
export function readToolProgress(artifact: unknown): string[] {
  if (!artifact || typeof artifact !== "object") return [];
  const progress = (artifact as { progress?: unknown }).progress;
  if (!Array.isArray(progress)) return [];
  return progress
    .filter((line): line is string => typeof line === "string")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Collects the lines of one call: trims them, drops blanks and a repeat of
 * the previous line (MCP servers resend the same message with a new
 * percentage), keeps the newest {@link MAX_PROGRESS_LINES}. `push` returns
 * whether the list changed, so the caller redraws only then.
 */
export const MAX_PROGRESS_LINES = 40;

export function createProgressLog(): {
  push: (line: string) => boolean;
  lines: () => string[];
} {
  const lines: string[] = [];
  return {
    push(line) {
      const text = line.trim();
      if (!text || text === lines[lines.length - 1]) return false;
      lines.push(text);
      if (lines.length > MAX_PROGRESS_LINES) lines.shift();
      return true;
    },
    lines: () => [...lines],
  };
}

/**
 * MCP progress (`notifications/progress`) for a request that carried
 * `_meta.progressToken`. Only the human-readable `message` makes a step;
 * a bare `progress`/`total` pair has nothing to show and is skipped.
 * Returns the line when the notification belongs to `token`.
 */
export function mcpProgressLine(
  params: unknown,
  token: string | number
): string | undefined {
  if (!params || typeof params !== "object") return undefined;
  const { progressToken, message } = params as {
    progressToken?: unknown;
    message?: unknown;
  };
  if (progressToken !== token) return undefined;
  return typeof message === "string" && message.trim() ? message : undefined;
}
