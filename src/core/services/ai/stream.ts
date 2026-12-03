import type { ThreadMessageLike } from "@assistant-ui/react";
import type { SendMessageResult } from "../../../shared/send-message-args";
import type { ReasoningLevel } from "../../../shared/reasoning-level";
import type { ToolPermissionMode } from "../../../shared/tool-permission-mode";
import { stripToolIntent } from "../../../shared/tool-intent";
import {
  readProgramData,
  withProgramData,
} from "../../../shared/programmatic-tools";
import type { ActionArgs } from "../../actions/types";
import type { StorageAdapter } from "../../storage";
import logger from "../../../shared/logger";
import type { Profile } from "../../types";
import { isAllowAlwaysListed } from "../tools/allow-always";
import { readToolPermissionMode, resolveAutoAllow } from "../tools/auto-allow";
import { withoutReplyVersions } from "./reply-versions";
import { readToolCall } from "./tool-call";
import type { ChatEvent } from "./types";

/**
 * Whether a stored message carries content worth sending to the provider.
 *
 * Persisted terminal turns can be empty shells: an error or cancellation
 * that arrived before any delta is saved as `content: ""` plus a status,
 * so the UI can render "Error" / "Stopped" after a reload. Such a turn
 * must be kept out of the *request* history — most providers reject an
 * empty assistant turn (e.g. Anthropic 400). Callers filter prior
 * messages through this helper before handing them to the provider.
 */
export function hasSendableContent(message: ThreadMessageLike): boolean {
  const content = message.content;
  if (typeof content === "string") return content.trim().length > 0;
  return Array.isArray(content) && content.length > 0;
}

/**
 * Whether a tool-call part has been answered. A provider opens a call with
 * no `result` or with `result: ""` (Mistral), so both mean "pending"; the
 * engine never persists an empty result (see `normalizeToolResult`), so an
 * answered call can never read as pending again. Every pending/resolved
 * check goes through here so the helpers cannot disagree.
 *
 * A program (see `shared/programmatic-tools`) is run by the provider and
 * has nothing for the engine to answer, so it always reads as settled:
 * with or without its output it is never surfaced, run or approved, and
 * it stays in the request history the provider resumes it from.
 */
export function isToolCallSettled(part: unknown): boolean {
  if (readProgramData(part)) return true;
  const result = (part as { result?: unknown } | null)?.result;
  return result !== undefined && result !== null && result !== "";
}

/**
 * Drop assistant tool-call parts that never got a result — a turn the
 * user stopped while the tool was executing leaves a `tool-call` with no
 * `result` persisted in storage. Sending it as request history produces
 * an unpaired `function_call` (no `function_call_output`), which OpenAI's
 * Responses API rejects with "No tool output found for function call".
 *
 * Stripping the dangling part keeps any sibling text; an assistant
 * message left with no content is then removed by {@link hasSendableContent}.
 * Resolved tool calls (including a cancelled `{ cancelled: true }` result)
 * are untouched, so legit multi-tool history is preserved. Applied to
 * request history only — never to what's persisted/displayed.
 */
export function stripUnresolvedToolCalls(
  messages: ThreadMessageLike[]
): ThreadMessageLike[] {
  return messages.map((m) => {
    if (m.role !== "assistant" || !Array.isArray(m.content)) return m;
    const content = m.content.filter(
      (c) =>
        !(
          c &&
          typeof c === "object" &&
          (c as { type?: string }).type === "tool-call" &&
          !isToolCallSettled(c)
        )
    );
    return content.length === m.content.length ? m : { ...m, content };
  });
}

/**
 * Indices of every incomplete tool-call (no `result`) in an assistant
 * message's content, in the order the model emitted them. One entry is
 * the usual case; several means the model called tools in parallel
 * (`AIEngineDeps.parallelToolCalls`), and the engine settles them all
 * before the next provider round.
 *
 * @param message - The assistant message to scan.
 * @returns The content indices, empty when nothing is pending.
 */
export function findPendingToolCalls(message: ThreadMessageLike): number[] {
  if (!Array.isArray(message.content)) return [];
  const pending: number[] = [];
  message.content.forEach((c, idx) => {
    if (
      c &&
      typeof c === "object" &&
      (c as { type?: string }).type === "tool-call" &&
      !isToolCallSettled(c)
    ) {
      pending.push(idx);
    }
  });
  return pending;
}

/** One unresolved tool call of a message, with its approval verdict. */
export type PendingToolCall = {
  /** Index of the part inside `message.content`. */
  idx: number;
  /** `null` when the part carries no name. */
  toolName: string | null;
  /** Whether the call may run without asking — see {@link resolveAutoAllow}. */
  autoAllow: boolean;
};

/** The scope {@link resolvePendingToolCalls} reads the permission state in. */
export type PendingToolCallScope = {
  /** Mirrors {@link ProcessStreamContext.entityId}. */
  entityId?: string;
  /** Mirrors {@link ProcessStreamContext.defaultToolPermissionMode}. */
  defaultToolPermissionMode?: ToolPermissionMode;
  /** The tools offered this turn; their metadata feeds the verdict. */
  tools?: ActionArgs["tools"];
};

/**
 * List the unresolved tool calls of an assistant message, each with the
 * verdict of the permission mode. Whether a call skips the dialog is the
 * mode's call (see {@link resolveAutoAllow}): under "ask" nothing does,
 * not even a tool pinned to the persisted "always-allow" list; "auto"
 * lets the list, `requireApproval === false` and read-only /
 * non-destructive MCP annotations skip it; "allow" runs everything. The
 * list is keyed per server, so the lookup composes the same
 * `${serverType}_${toolName}` token the settings routes and the approval
 * dialog write (DocSpace bug 84009). The permission state is read once
 * for the whole message.
 *
 * @param storage - Storage the permission state is read from.
 * @param scope - Where to read it and which tools were offered.
 * @param message - The assistant message to scan.
 * @returns The pending calls in emission order, empty when none.
 */
export async function resolvePendingToolCalls(
  storage: StorageAdapter,
  scope: PendingToolCallScope,
  message: ThreadMessageLike
): Promise<PendingToolCall[]> {
  const indices = findPendingToolCalls(message);
  if (indices.length === 0) return [];
  const [allowList, mode] = await Promise.all([
    storage.toolPrefs.readAllowAlways(scope.entityId),
    readToolPermissionMode(
      storage,
      scope.entityId,
      scope.defaultToolPermissionMode
    ),
  ]);
  return indices.map((idx) => {
    const toolName = readToolCall(message, idx)?.toolName ?? null;
    const tool = scope.tools?.find((t) => t.name === toolName);
    const autoAllow =
      !!toolName &&
      resolveAutoAllow(mode, {
        allowListed: isAllowAlwaysListed(
          allowList,
          tool?.serverType,
          toolName
        ),
        requireApproval: tool?.requireApproval,
        annotations: tool?.annotations,
      });
    return { idx, toolName, autoAllow };
  });
}

/** Calls run from one answer; the rest are answered without running. */
export const MAX_TOOL_CALLS_PER_ANSWER = 10;

/** JSON with sorted keys, so equal arguments give equal text. */
function canonicalArgs(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalArgs).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)
    );
    const fields = entries.map(
      ([key, item]) => `${JSON.stringify(key)}:${canonicalArgs(item)}`
    );
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Identity of a tool-call part: its id, tool and arguments together. The
 * id alone is not enough — some compatible providers start numbering call
 * ids again on each reply, so one id can name different operations. The
 * synthetic `aiChatIntent` argument is left out: it is the model's free-form
 * label of the call, and a replay may word it differently.
 * `undefined` for a part that is not a tool call or carries no id.
 */
function toolCallKey(part: unknown): string | undefined {
  const call = part as {
    type?: string;
    toolCallId?: string;
    toolName?: string;
    args?: unknown;
  } | null;
  if (call?.type !== "tool-call" || !call.toolCallId) return undefined;
  return JSON.stringify([
    call.toolCallId,
    call.toolName,
    canonicalArgs(
      stripToolIntent((call.args ?? {}) as Record<string, unknown>)
    ),
  ]);
}

/**
 * Drop the calls a resumed reply only replays: a provider may send back
 * the calls it was just answered for, and running them again would repeat
 * their side effects. A replay is told apart from a new call by position —
 * the reply's first calls must repeat the base message's last calls, in
 * order (same id, tool and arguments), and their saved results stay. An
 * equal call that comes after other calls ran is new work (read, switch
 * the document, read again) even when a provider that restarts its call
 * ids gives it the old id, so it is kept and runs.
 *
 * @param base - The stored message the reply resumes (its calls settled).
 * @param fresh - The resumed reply, before it is merged into `base`.
 * @returns `fresh` without the replayed calls, or `fresh` itself when it
 *   replays none.
 * @see settleExtraToolCalls for the calls repeated inside one reply.
 */
export function dropReplayedToolCalls(
  base: ThreadMessageLike,
  fresh: ThreadMessageLike
): ThreadMessageLike {
  if (!Array.isArray(base.content) || !Array.isArray(fresh.content)) {
    return fresh;
  }
  const baseKeys = base.content
    .filter((part) => part?.type === "tool-call")
    .map((part) => (isToolCallSettled(part) ? toolCallKey(part) : undefined));
  const freshCalls = fresh.content.flatMap((part, index) =>
    part?.type === "tool-call" ? [{ index, key: toolCallKey(part) }] : []
  );
  let replayed = 0;
  for (let k = Math.min(baseKeys.length, freshCalls.length); k > 0; k--) {
    const tail = baseKeys.slice(baseKeys.length - k);
    if (
      tail.every((key, i) => key !== undefined && key === freshCalls[i].key)
    ) {
      replayed = k;
      break;
    }
  }
  if (replayed === 0) return fresh;
  const dropped = new Set(freshCalls.slice(0, replayed).map((c) => c.index));
  const content = fresh.content.filter((_, index) => !dropped.has(index));
  return { ...fresh, content } as ThreadMessageLike;
}

/**
 * Trim the pending calls of one answer: a call that repeats a pending call
 * before it (same id, tool and arguments — a provider that sent one call
 * twice) is dropped, and the calls past {@link MAX_TOOL_CALLS_PER_ANSWER}
 * are answered without running. Some models write dozens of calls in one
 * answer, each planned without the result of the one before. Settled calls
 * of earlier rounds are left alone and never make a new call a duplicate —
 * a resumed reply's replays are removed by {@link dropReplayedToolCalls}.
 *
 * @param message - The merged assistant message of the round.
 * @returns The trimmed message, or `message` itself when nothing changed.
 */
export function settleExtraToolCalls(
  message: ThreadMessageLike
): ThreadMessageLike {
  if (!Array.isArray(message.content)) return message;
  const pending = new Set<string>();
  let runnable = 0;
  let changed = false;
  const content = message.content.flatMap((part) => {
    if (part?.type !== "tool-call" || isToolCallSettled(part)) return [part];
    const key = toolCallKey(part);
    if (key !== undefined) {
      if (pending.has(key)) {
        changed = true;
        return [];
      }
      pending.add(key);
    }
    if (runnable < MAX_TOOL_CALLS_PER_ANSWER) {
      runnable += 1;
      return [part];
    }
    changed = true;
    const result = `Not run: at most ${MAX_TOOL_CALLS_PER_ANSWER} tool calls are run from one answer. Call it again if it is still needed.`;
    return [{ ...part, result }];
  });
  return changed ? { ...message, content } : message;
}

/**
 * Context passed to {@link processStream}. The engine resolves the
 * thread coordinates and supplies an optional {@link ToolDispatcher};
 * everything else (middleware, user callbacks, UI side-effects) is
 * applied by the consumer of the resulting `AsyncGenerator<ChatEvent>`.
 *
 * `isResume` distinguishes the first stream after a user message
 * (creates a new assistant message in storage) from a stream resumed
 * after a tool result (updates the existing assistant message in
 * place — that's the message that previously held the tool call).
 */
export type ProcessStreamContext = {
  storage: StorageAdapter;
  threadId: string;
  profile?: Profile;
  profileId?: string;
  tools?: ActionArgs["tools"];
  isReasoning?: boolean;
  reasoningLevel?: ReasoningLevel;
  signal?: AbortSignal;
  isResume?: boolean;
  /**
   * Opaque scope token forwarded to scoped storage reads (e.g.
   * `toolPrefs.readAllowAlways`, `preferences.readToolPermissionMode`).
   * Engine never inspects it.
   */
  entityId?: string;
  /**
   * The permission mode assumed while none is persisted in scope — the
   * host's `PreferenceDefaults.toolPermissionMode` where it overrides one.
   * Defaults to `"auto"`.
   */
  defaultToolPermissionMode?: ToolPermissionMode;
  /**
   * How often the in-flight assistant message is flushed to storage while
   * streaming, in milliseconds. The UI still receives every delta; storage
   * sees at most one write per interval plus the authoritative terminal
   * write, and a write never overlaps the previous one. The window of text
   * lost if the process dies mid-stream equals this interval, so the
   * default ({@link DEFAULT_PERSIST_INTERVAL_MS}) suits a local adapter;
   * a host whose adapter is a remote HTTP hop raises it (a few seconds).
   * Values below {@link MIN_PERSIST_INTERVAL_MS} are clamped; a
   * non-finite or non-positive value falls back to the default.
   */
  persistIntervalMs?: number;
  /** Existing assistant messageId to update when `isResume` is true. */
  resumeMessageId?: string;
  /**
   * Existing assistant message content (e.g. the tool-call + result that
   * triggered the resume). When set, every delta from the new round
   * is *merged* into this content rather than replacing it, so the same
   * assistant bubble keeps its tool-call and gains the follow-up text.
   */
  resumeBaseMessage?: ThreadMessageLike;
};

/**
 * Merge the freshly-streamed assistant snapshot into the resume base
 * message. Preserves the base content (typically the tool-call + result
 * the model is responding to) and appends the new content from `fresh`.
 */
function mergeResume(
  base: ThreadMessageLike,
  fresh: ThreadMessageLike
): ThreadMessageLike {
  const baseContent = Array.isArray(base.content) ? base.content : [];
  const freshContent = Array.isArray(fresh.content) ? fresh.content : [];
  // `metadata.steps` is one entry per provider round, so a resumed round
  // appends its step after the ones the base already carries instead of
  // replacing them; the rest of the metadata follows the fresh snapshot.
  const baseSteps = base.metadata?.steps ?? [];
  const freshSteps = fresh.metadata?.steps ?? [];
  let metadata =
    baseSteps.length > 0 || freshSteps.length > 0
      ? {
          ...base.metadata,
          ...fresh.metadata,
          steps: [...baseSteps, ...freshSteps],
        }
      : fresh.metadata;
  // `custom` belongs to the message, not to a provider round — a
  // regenerated reply's versions live there and must outlive a tool hop
  // whose provider snapshot carries no metadata at all.
  const baseCustom = base.metadata?.custom;
  if (baseCustom) {
    metadata = {
      ...metadata,
      custom: { ...baseCustom, ...metadata?.custom },
    };
  }
  return {
    ...fresh,
    role: fresh.role ?? base.role,
    content: joinPrograms(baseContent, freshContent),
    ...(metadata ? { metadata } : {}),
  } as ThreadMessageLike;
}

/** What a program that ended without an output is recorded with. */
export const UNFINISHED_PROGRAM_RESULT = "The program did not finish.";

/**
 * Close the programs of a reply that is over. A program whose output
 * never came (the round was stopped, failed, or the model ended on it)
 * would otherwise stay a call without a result: a card that keeps
 * spinning and a reply that never reads as finished. Closed here it
 * carries no output id, so the provider layer does not send it back.
 *
 * @param message - The reply as it is about to be stored.
 * @returns The reply with every such program marked failed, or `message`
 *   itself when there is none.
 */
export function closeUnfinishedPrograms(
  message: ThreadMessageLike
): ThreadMessageLike {
  if (!Array.isArray(message.content)) return message;
  let changed = false;
  const content = message.content.map((part) => {
    if (part.type !== "tool-call" || !readProgramData(part)) return part;
    if (part.result !== undefined && part.result !== null) return part;
    changed = true;
    return { ...part, result: UNFINISHED_PROGRAM_RESULT, isError: true };
  });
  return changed ? ({ ...message, content } as ThreadMessageLike) : message;
}

type ContentParts = Exclude<ThreadMessageLike["content"], string>;

/**
 * Append a resumed round to the stored content, folding what it says
 * about a program the base already holds into that program's part. A
 * program paused on a tool call finishes in a later round, and the
 * provider stream of that round only knows the program by its call id:
 * left as a part of its own, the output would show as a second program
 * and the first would never get one.
 */
function joinPrograms(base: ContentParts, fresh: ContentParts): ContentParts {
  const stored = new Map<string, number>();
  base.forEach((part, idx) => {
    if (part.type === "tool-call" && part.toolCallId && readProgramData(part)) {
      stored.set(part.toolCallId, idx);
    }
  });
  if (stored.size === 0) return [...base, ...fresh];
  const content = [...base];
  for (const part of fresh) {
    const update = readProgramData(part);
    const idx =
      update && part.type === "tool-call" && part.toolCallId
        ? stored.get(part.toolCallId)
        : undefined;
    if (!update || part.type !== "tool-call" || idx === undefined) {
      content.push(part);
      continue;
    }
    const target = content[idx] as typeof part;
    content[idx] = {
      ...target,
      // The round that only reports the output carries no code.
      ...(part.argsText ? { args: part.args, argsText: part.argsText } : {}),
      ...(part.result !== undefined ? { result: part.result } : {}),
      ...(part.isError ? { isError: true } : {}),
      artifact: withProgramData(target.artifact, update),
    } as typeof part;
  }
  return content as ContentParts;
}

/** Default {@link ProcessStreamContext.persistIntervalMs}. */
export const DEFAULT_PERSIST_INTERVAL_MS = 150;

/** Lower bound for {@link ProcessStreamContext.persistIntervalMs}. */
export const MIN_PERSIST_INTERVAL_MS = 50;

/**
 * Resolve the configured persist interval: clamp to the lower bound so a
 * tiny value cannot turn the timer into a write-per-macrotask loop, and
 * fall back to the default for anything that is not a positive number.
 */
export function resolvePersistInterval(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_PERSIST_INTERVAL_MS;
  }
  return Math.max(value, MIN_PERSIST_INTERVAL_MS);
}

/**
 * Drive a `SendMessageResult` stream end-to-end:
 *
 * - On the first delta, persist the assistant message
 *   (`storage.messages.create`) and emit `message-start`. Subsequent
 *   deltas patch storage + emit `message-delta`.
 * - On terminal `isEnd` events:
 *   - `incomplete` → emit `message-incomplete` and stop.
 *   - assistant message contains an unresolved tool-call → forward to
 *     {@link handleToolCall}, which decides between auto-resolve
 *     (continues with `tool-call-executed`) and surfacing
 *     `tool-call-pending` to the caller.
 *   - otherwise → emit `message-end`.
 *
 * When `isResume` is true the first delta updates `resumeMessageId`
 * instead of creating a new message — used by the post-tool-call
 * resume path.
 *
 * No middleware or user callbacks are invoked; the consumer is free
 * to wrap this stream and apply them.
 */
export async function* processStream(
  stream: AsyncGenerator<SendMessageResult>,
  ctx: ProcessStreamContext
): AsyncGenerator<ChatEvent> {
  const { storage, threadId } = ctx;
  let messageId = ctx.resumeMessageId ?? "";
  let inited = !!ctx.isResume;
  // Last streamed snapshot — the accumulated assistant content the user
  // has already seen. Reused when a terminal `incomplete` event arrives so
  // a mid-stream error / cancellation keeps its partial text instead of
  // being overwritten by the provider's empty error/stop shell.
  let lastSnapshot: ThreadMessageLike | undefined = ctx.resumeBaseMessage;
  const base = ctx.resumeBaseMessage;
  const merge = (m: ThreadMessageLike) => (base ? mergeResume(base, m) : m);
  // Stamp the storage-assigned id onto the in-flight message so the UI
  // runtime tracks it by a stable id across deltas instead of falling
  // back to an array-index id (which churns on every append).
  const withId = (m: ThreadMessageLike): ThreadMessageLike =>
    messageId ? { ...m, id: messageId } : m;

  // Coalesce per-delta persistence. The UI still receives every
  // `message-delta` event (streaming is unaffected), but storage is written
  // on a timer — at most once per `persistIntervalMs` — instead of a full
  // whole-message rewrite on every token, which is costly against a remote /
  // host storage adapter and back-pressures the stream loop. The delta loop
  // never awaits a write: it only refreshes `lastSnapshot` and marks it
  // dirty. The first `create` still happens immediately (it yields the
  // `messageId`), and every terminal branch writes the authoritative final
  // message after `settle()` so it can neither race a periodic write nor be
  // overwritten by a stale snapshot.
  const intervalMs = resolvePersistInterval(ctx.persistIntervalMs);
  let dirty = false;
  let inflight: Promise<void> | null = null;

  // Write the latest snapshot if it changed since the previous write. A tick
  // that lands while a write is still in flight is skipped — the next tick or
  // the terminal flush picks the content up — so writes never overlap and
  // storage sees them in order.
  const flush = (): Promise<void> => {
    if (inflight) return inflight;
    if (!dirty || !messageId || !lastSnapshot) return Promise.resolve();
    dirty = false;
    const snapshot = lastSnapshot;
    inflight = storage.messages
      .update(messageId, snapshot)
      .catch((e: unknown) => {
        // A failed periodic write must not kill the stream; the terminal
        // write retries with the final content.
        logger.warn("[stream] periodic persist failed", e);
        dirty = true;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  const timer = setInterval(() => {
    void flush();
  }, intervalMs);

  // Stop the timer and wait for an in-flight periodic write before a
  // terminal write, so the final `update` is always the last one applied.
  const settle = async (): Promise<void> => {
    clearInterval(timer);
    if (inflight) await inflight;
    dirty = false;
  };

  const persistFinal = async (message: ThreadMessageLike): Promise<void> => {
    await settle();
    if (!messageId) {
      const stored = await storage.messages.create(threadId, message);
      messageId = stored.id ?? "";
    } else {
      await storage.messages.update(messageId, message);
    }
  };

  try {
    for await (const result of stream) {
      if ("isEnd" in result) {
        let final = merge(
          base
            ? dropReplayedToolCalls(base, result.responseMessage)
            : result.responseMessage
        );

        if (final.status?.type === "incomplete") {
          // Persist the terminal state (error / cancelled) so it survives a
          // reload. The provider's error/stop response carries an empty
          // body, so we keep the last streamed snapshot's content (the
          // partial text already shown) and attach only the status. With no
          // prior delta there is nothing to preserve — save the empty shell
          // plus status; `hasSendableContent` keeps it out of future
          // request history.
          const persisted = closeUnfinishedPrograms({
            ...(lastSnapshot ?? final),
            status: final.status,
          } as ThreadMessageLike);
          await persistFinal(persisted);
          yield {
            type: "message-incomplete",
            message: withId(persisted),
          };
          return;
        }

        if (final?.role === "assistant" && Array.isArray(final.content)) {
          // The first unresolved call is surfaced; the rest follow one at a
          // time from `resumeChat` as each result lands, so the consumer
          // handles every round the same way.
          final = settleExtraToolCalls(final);
          const [first] = await resolvePendingToolCalls(storage, ctx, final);
          if (first) {
            await persistFinal(final);

            yield {
              type: "tool-call-pending",
              message: withId(final),
              idx: first.idx,
              messageId,
              threadId,
              autoAllow: first.autoAllow,
            };
            return;
          }
        }

        final = closeUnfinishedPrograms(final);
        await persistFinal(final);

        yield { type: "message-end", message: withId(final), messageId };
        return;
      }

      const merged = merge(result);
      lastSnapshot = merged;
      if (!inited) {
        const stored = await storage.messages.create(threadId, merged);
        messageId = stored.id ?? "";
        inited = true;
        yield { type: "message-start", message: withId(merged), messageId };
      } else {
        if (messageId) {
          // Persisted lazily — the next timer tick, the terminal write, or
          // the post-loop salvage below writes this content.
          dirty = true;
        }
        // The snapshot kept for storage keeps a regenerated reply's earlier
        // versions; the delta goes out without them (see
        // `withoutReplyVersions`) — every chunk would otherwise resend them.
        yield {
          type: "message-delta",
          message: withId(withoutReplyVersions(merged)),
          messageId,
        };
      }
    }

    // Providers normally close with a terminal `isEnd` (handled above, which
    // returns). If the stream instead exhausts without one, persist the last
    // coalesced delta so nothing streamed is lost.
    if (dirty && messageId && lastSnapshot) {
      await settle();
      await storage.messages.update(messageId, lastSnapshot);
    }
  } finally {
    // Runs on normal exit, on a thrown error and on generator `return()`
    // (the consumer stopped iterating) — the timer must never outlive the
    // stream. The terminal branches above leave nothing dirty; if we get
    // here with a staged snapshot the stream died early (provider threw,
    // consumer bailed), so salvage it best-effort — the text was already
    // shown, losing it to the interval would be a regression against the
    // per-delta writes this replaced. Errors are swallowed so a storage
    // failure cannot mask the exception that brought us here.
    clearInterval(timer);
    if (dirty && messageId && lastSnapshot) {
      dirty = false;
      try {
        if (inflight) await inflight;
        await storage.messages.update(messageId, lastSnapshot);
      } catch (e) {
        logger.warn("[stream] salvage persist failed", e);
      }
    }
  }
}
