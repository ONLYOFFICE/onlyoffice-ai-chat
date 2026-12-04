/**
 * Live progress of a running tool call, in the shape of MCP progress
 * (https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/progress).
 *
 * A tool that works for a while (a sub-agent, a long MCP job) reports
 * progress notifications: a `progress` value that increases with each one,
 * an optional `total`, an optional human-readable `message`. Whoever runs
 * the call (the engine for adapter and system tools, the widget for host
 * and custom-server tools) passes a {@link ProgressCallback} as
 * `onprogress`, the name and signature the MCP TypeScript SDK uses in its
 * `RequestOptions`; an MCP server receives it as a `progressToken` and its
 * `notifications/progress` are handed to the callback. The notifications
 * so far travel on the pending tool-call part as `artifact.progress`, and
 * the tool card draws them while the call has no result. They are a
 * display aid only: they never reach the model and are not persisted.
 *
 * Reporting is switched on with `AIEngineDeps.toolProgress` (and the
 * widget's `toolProgress` prop). While it is off no callback is passed and
 * tools run as before.
 */

/**
 * One progress notification without its token: the params of MCP
 * `notifications/progress` (the SDK's `Progress`).
 */
export interface Progress {
  /** Progress so far; increases with each notification. May be fractional. */
  progress: number;
  /** Total to reach, when known. May be fractional. */
  total?: number;
  /** Human-readable description of the current step. */
  message?: string;
}

/** Receives the progress notifications of a running call (the SDK's `ProgressCallback`). */
export type ProgressCallback = (progress: Progress) => void;

/** Per-call options a tool source receives next to the arguments. */
export interface ToolCallOptions {
  /**
   * Set only while progress reporting is on. A tool reports a notification
   * for each step it takes; a source that has nothing to report ignores it.
   */
  onprogress?: ProgressCallback;
  /**
   * Extra `_meta` fields of the MCP `tools/call` request, sent next to the
   * `progressToken`. A source that is not an MCP server ignores it.
   */
  meta?: Record<string, unknown>;
  /**
   * Call a tool the MCP server did not list (one it hides from the model
   * but still answers). A source that is not an MCP server ignores it.
   */
  unlisted?: boolean;
  /**
   * Cancels the call: the server is told to stop and the call rejects with
   * an `AbortError`. A source that is not an MCP server ignores it.
   */
  signal?: AbortSignal;
  /**
   * How long the call may run in total, in milliseconds, whatever progress
   * it reports. Replaces the 10-minute ceiling of a stdio MCP call, for a
   * job known to take longer; the 30-second wait for the next sign of life
   * stays. Anything but a positive finite number keeps the default. Only a
   * stdio MCP server has such a ceiling: other sources ignore it.
   */
  maxTimeoutMs?: number;
}

/** The shape the tool-call part's `artifact` carries while the call runs. */
export interface ToolProgressArtifact {
  /**
   * The notifications so far, oldest first, one per distinct `message`: a
   * notification that repeats the last message (or has none) updates the
   * numbers of the last entry instead of adding one.
   */
  progress: Progress[];
}

/** Whether `value` is a valid {@link Progress}; a blank message counts as none. */
export function toProgress(value: unknown): Progress | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { progress, total, message } = value as Record<string, unknown>;
  if (typeof progress !== "number" || !Number.isFinite(progress)) {
    return undefined;
  }
  const text = typeof message === "string" ? message.trim() : "";
  return {
    progress,
    ...(typeof total === "number" && Number.isFinite(total) ? { total } : {}),
    ...(text ? { message: text } : {}),
  };
}

/** The notifications on a tool-call part's `artifact`; invalid entries are dropped. */
export function readToolProgress(artifact: unknown): Progress[] {
  if (!artifact || typeof artifact !== "object") return [];
  const progress = (artifact as { progress?: unknown }).progress;
  if (!Array.isArray(progress)) return [];
  return progress
    .map(toProgress)
    .filter((entry): entry is Progress => entry !== undefined);
}

/**
 * Collects the notifications of one call into the entries the artifact
 * carries (see {@link ToolProgressArtifact.progress}), every one of them:
 * the card shows the whole log. `push` returns whether the entries changed,
 * so the caller redraws only then.
 */
export function createProgressLog(): {
  push: (progress: Progress) => boolean;
  entries: () => Progress[];
} {
  const entries: Progress[] = [];
  return {
    push(value) {
      const next = toProgress(value);
      if (!next) return false;
      const last = entries[entries.length - 1];
      if (last && (!next.message || next.message === last.message)) {
        if (last.progress === next.progress && last.total === next.total) {
          return false;
        }
        entries[entries.length - 1] = {
          progress: next.progress,
          ...(next.total !== undefined ? { total: next.total } : {}),
          ...(last.message ? { message: last.message } : {}),
        };
        return true;
      }
      entries.push(next);
      return true;
    },
    entries: () => entries.map((entry) => ({ ...entry })),
  };
}

/**
 * The {@link Progress} of an MCP `notifications/progress` whose params
 * carry `token`, or `undefined` for another request's or a malformed one.
 */
export function readProgressNotification(
  params: unknown,
  token: string | number
): Progress | undefined {
  if (!params || typeof params !== "object") return undefined;
  if ((params as { progressToken?: unknown }).progressToken !== token) {
    return undefined;
  }
  return toProgress(params);
}
