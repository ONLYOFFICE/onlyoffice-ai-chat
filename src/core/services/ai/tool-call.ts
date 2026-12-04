import type { ThreadMessageLike } from "@assistant-ui/react";
import type {
  Progress,
  ToolProgressArtifact,
} from "../../../shared/tool-progress";
import type { ReadonlyJSONObject } from "assistant-stream/utils";
import logger from "../../../shared/logger";
import { withToolsAdded } from "../../../shared/tools-added";
import { resolveAttachmentRefs } from "../../actions/attachment-resolution";
import {
  drainPages,
  isPaginationEnabled,
  messagesCursorOf,
} from "../../storage";
import { chat } from "../../actions/chat";
import type { ActionArgs } from "../../actions/types";
import type { ReasoningLevel } from "../../../shared/reasoning-level";
import type { StorageAdapter } from "../../storage";
import type { ToolPermissionMode } from "../../../shared/tool-permission-mode";
import type { Profile } from "../../types";
import {
  isToolCallSettled,
  processStream,
  resolvePendingToolCalls,
} from "./stream";
import {
  lastUserMessage,
  toBareMessages,
  toRequestHistory,
} from "./request-history";
import type { ChatEvent } from "./types";
import {
  isMcpImageBlock,
  mcpImageToDataUrl,
  parseMcpEnvelope,
} from "../../../shared/mcp-result";

/**
 * Shared context threaded through the tool-call helpers — bundled so
 * each helper signature stays short. The engine owns one instance and
 * passes it to every helper.
 */
export type ToolCallContext = {
  storage: StorageAdapter;
  /** Mirrors {@link AIEngineDeps.pagination} for the resume-history read. */
  pagination?: boolean | (() => boolean);
  /** Mirrors {@link AIEngineDeps.persistIntervalMs} for the resumed stream. */
  persistIntervalMs?: number;
  /** Mirrors {@link AIEngineDeps.defaultToolPermissionMode} for the resumed stream. */
  defaultToolPermissionMode?: ToolPermissionMode;
  /**
   * Mirrors {@link AIEngineDeps.parallelToolCalls}, resolved for the
   * round. On, {@link resumeChat} holds the provider round until every
   * tool call of the message has a result, surfacing the next unresolved
   * one instead; off, it resumes right after the one result it was given.
   */
  parallelToolCalls?: boolean;
};

/** One settled tool call: the part index and what the model should see. */
export type ToolCallOutcome = {
  idx: number;
  result: unknown;
};

/**
 * Tool-call variant of {@link ThreadMessageLike} content parts. Mirrors
 * the inline shape from `@assistant-ui/react` so DTOs that read from or
 * write into `message.content` stay aligned with the runtime type
 * instead of duplicating a looser local definition.
 */
export type ToolCallPart = Extract<
  Exclude<ThreadMessageLike["content"], string>[number],
  { type: "tool-call" }
>;

/**
 * Locate the tool-call content part inside `message` at the given
 * `idx`, narrowing the type. Returns `null` if the index does not
 * point at a tool-call entry — used to reject malformed
 * `approve` / `deny` requests without throwing.
 */
export function readToolCall(
  message: ThreadMessageLike,
  idx: number
): ToolCallPart | null {
  if (!Array.isArray(message.content)) return null;
  const part = message.content[idx] as unknown;
  if (
    !part ||
    typeof part !== "object" ||
    !("type" in part) ||
    (part as { type?: string }).type !== "tool-call"
  ) {
    return null;
  }
  return part as ToolCallPart;
}

/**
 * An approve / deny that names a tool call no longer waiting for an answer.
 *
 * `status` / `expose` let a host that maps thrown errors onto HTTP (the
 * DocSpace Node service does) answer 409 before the event stream opens —
 * the engine throws this before its first yield.
 */
export class ToolCallNotPendingError extends Error {
  readonly status = 409;
  readonly expose = true;

  constructor(message: string) {
    super(message);
    this.name = "ToolCallNotPendingError";
  }
}

/**
 * Load the message an approve / deny targets from storage and check the
 * call is still the one the round is paused on.
 *
 * The decision has to be taken on the *persisted* message, not on the
 * copy the caller sends: `resumeChat` writes whatever result it is handed
 * onto the message, so an approve / deny replayed for a call that already
 * has a result overwrote it (DocSpace bugs 84283, 84285, 84287), a repeated
 * deny ran a fresh assistant round for a call denied long ago (84288), and
 * an approve for a call in an earlier turn mutated history after the
 * dialog had moved on (84291). A call counts as pending when its part has
 * no `result` — the same predicate `findPendingToolCall` pauses the stream
 * on — and its message is the thread's newest one.
 *
 * @returns the stored message, for the caller to resume from.
 * @throws {ToolCallNotPendingError} when the message is unknown, carries no
 *   tool call at `idx`, the call already has a result, or a later message
 *   exists in the thread.
 */
export async function loadPendingToolCall(
  storage: StorageAdapter,
  pagination: ToolCallContext["pagination"],
  input: { threadId: string; messageId: string; idx: number }
): Promise<ThreadMessageLike> {
  const stored = await storage.messages.readById(input.messageId);
  if (!stored) {
    throw new ToolCallNotPendingError(`Message "${input.messageId}" not found`);
  }
  const part = readToolCall(stored, input.idx);
  if (!part) {
    throw new ToolCallNotPendingError(
      `Message "${input.messageId}" has no tool call at index ${input.idx}`
    );
  }
  if (isToolCallSettled(part)) {
    throw new ToolCallNotPendingError(
      `Tool call "${part.toolName}" in message "${input.messageId}" is already resolved`
    );
  }
  const tail = await readThreadTail(storage, pagination, input.threadId);
  const tailId = tail ? (tail as { id?: string }).id : undefined;
  if (tailId !== undefined && tailId !== input.messageId) {
    throw new ToolCallNotPendingError(
      `Message "${input.messageId}" is not the latest message of thread "${input.threadId}"`
    );
  }
  return stored;
}

/**
 * The newest message of a thread: one descending page when the storage
 * paginates, the last entry of a full read otherwise (a storage without
 * pagination ignores `count` / `direction`, see `MessagesStorage`).
 */
async function readThreadTail(
  storage: StorageAdapter,
  pagination: ToolCallContext["pagination"],
  threadId: string
): Promise<ThreadMessageLike | undefined> {
  if (isPaginationEnabled(pagination)) {
    const page = await storage.messages.readByThread(
      threadId,
      1,
      undefined,
      "desc"
    );
    return page[0];
  }
  const all = await storage.messages.readByThread(threadId);
  return all[all.length - 1];
}

/** Read the `args` payload from a tool-call part, defaulting to `{}`. */
export function readToolCallArgs(
  message: ThreadMessageLike,
  idx: number
): ReadonlyJSONObject {
  return readToolCall(message, idx)?.args ?? ({} as ReadonlyJSONObject);
}

/** Replace the content entry at `idx` with `next`, returning a fresh message. */
export function replaceContentPart(
  message: ThreadMessageLike,
  idx: number,
  next: ToolCallPart
): ThreadMessageLike {
  const content = Array.isArray(message.content)
    ? message.content.map((item, i) => (i === idx ? next : item))
    : message.content;
  return { ...message, content } as ThreadMessageLike;
}

/**
 * Replace the arguments of the tool-call at `idx` — `args` and its raw
 * `argsText` together — leaving every other field untouched. No-op if the
 * part at `idx` is not a tool-call.
 *
 * `argsText` must follow: the OpenAI and Mistral converters send it, not
 * `args`, as the call's arguments, so a stale one would show the model the
 * original call next to the result of the rewritten one.
 */
export function patchToolCallArgs(
  message: ThreadMessageLike,
  idx: number,
  args: ReadonlyJSONObject
): ThreadMessageLike {
  const original = readToolCall(message, idx);
  if (!original) return message;
  return replaceContentPart(message, idx, {
    ...original,
    args,
    argsText: JSON.stringify(args),
  });
}

/**
 * Patch only the `result` field of the tool-call at `idx`. No-op if the
 * part at `idx` is not a tool-call.
 */
export function patchToolCallResult(
  message: ThreadMessageLike,
  idx: number,
  result: unknown
): ThreadMessageLike {
  const original = readToolCall(message, idx);
  if (!original) return message;
  return replaceContentPart(message, idx, { ...original, result });
}

/**
 * Put the tools a call made available on the tool-call at `idx` as
 * `artifact.toolsAdded` (see `shared/tools-added`). No-op if the part at
 * `idx` is not a tool-call or the list holds no name.
 */
export function patchToolCallToolsAdded(
  message: ThreadMessageLike,
  idx: number,
  names: ReadonlyArray<unknown>
): ThreadMessageLike {
  const original = readToolCall(message, idx);
  const added = names.filter(
    (name): name is string => typeof name === "string"
  );
  if (!original || added.length === 0) return message;
  return replaceContentPart(message, idx, {
    ...original,
    artifact: withToolsAdded(original.artifact, added),
  });
}

/**
 * Put the progress of a running call on the tool-call at `idx` as
 * `artifact.progress` (see `shared/tool-progress`). No-op if the part at
 * `idx` is not a tool-call.
 */
export function patchToolCallProgress(
  message: ThreadMessageLike,
  idx: number,
  progress: readonly Progress[]
): ThreadMessageLike {
  const original = readToolCall(message, idx);
  if (!original) return message;
  // Next to whatever the part already keeps there: a call issued by a
  // program is tied to it through its artifact.
  const artifact: ToolProgressArtifact = {
    ...(original.artifact as object | undefined),
    progress: [...progress],
  };
  return replaceContentPart(message, idx, { ...original, artifact });
}

/**
 * If `result` carries inline image data, persist the image(s) to
 * `storage.attachments` — linked to the owning message/thread so the
 * existing cascade deletes reclaim them — and swap the inline body for
 * a lightweight ref marker.
 *
 * Two result shapes are recognised, both by SHAPE rather than by tool
 * name:
 *
 * - `{ data: { base64 } }` — the library's canonical image-generation
 *   payload (built-in `generate_image`, an integrator's own image tool
 *   exposed via `HostToolSource`). Becomes `{ data: { ref } }`.
 * - An MCP `tools/call` envelope whose `content` holds
 *   `{ type: "image", data, mimeType }` blocks (a screenshot tool, a
 *   chart renderer, …). Each block becomes `{ type: "image", ref,
 *   mimeType }`; text blocks and the rest of the envelope are kept.
 *   `resolveAttachmentRefs` hydrates the refs back to inline base64 on
 *   the way to the provider, so the model does see the picture — the
 *   base64 just never lands in `storage.messages`.
 *
 * Keeps the megabyte-scale base64 out of the message store and out of
 * the UI's message list: the UI hydrates the refs through
 * `api.attachments`.
 *
 * Any non-matching result — web-search payloads, error envelopes, plain
 * strings, an already-swapped ref marker — or a storage write that
 * throws falls through with the original result untouched, so tools
 * never break just because persistence hiccuped.
 */
export async function persistGeneratedImage(
  storage: StorageAdapter,
  toolName: string,
  result: unknown,
  scope: { messageId: string; threadId: string; entityId?: string }
): Promise<unknown> {
  if (typeof result !== "string") return result;

  const mcp = parseMcpEnvelope(result);
  if (mcp) return persistMcpImages(storage, toolName, result, mcp, scope);

  let base64: string | undefined;
  try {
    const parsed = JSON.parse(result) as { data?: { base64?: unknown } };
    if (typeof parsed?.data?.base64 === "string") base64 = parsed.data.base64;
  } catch {
    return result;
  }
  if (!base64) return result;

  try {
    const record = await storage.attachments.create({
      kind: "image",
      source: "tool",
      title: toolName || "generated-image",
      base64,
      messageId: scope.messageId,
      threadId: scope.threadId,
      entityId: scope.entityId,
    });
    return JSON.stringify({ data: { ref: record.id } });
  } catch (e) {
    logger.error("[image] failed to persist generated image attachment", e);
    return result;
  }
}

/**
 * MCP branch of {@link persistGeneratedImage}: every inline `image`
 * block of the envelope is stored as a tool-sourced image attachment
 * (as a data URL, the form `Attachment.base64` documents) and replaced
 * by its ref. A result with no inline image blocks is returned as is.
 */
async function persistMcpImages(
  storage: StorageAdapter,
  toolName: string,
  result: string,
  envelope: NonNullable<ReturnType<typeof parseMcpEnvelope>>,
  scope: { messageId: string; threadId: string; entityId?: string }
): Promise<string> {
  const content = envelope.content ?? [];
  if (!content.some((b) => isMcpImageBlock(b) && mcpImageToDataUrl(b))) {
    return result;
  }
  try {
    const next: unknown[] = [];
    let index = 0;
    for (const block of content) {
      const dataUrl = isMcpImageBlock(block) ? mcpImageToDataUrl(block) : null;
      if (!isMcpImageBlock(block) || !dataUrl) {
        next.push(block);
        continue;
      }
      index += 1;
      const record = await storage.attachments.create({
        kind: "image",
        source: "tool",
        title: `${toolName || "tool"}-image-${index}`,
        base64: dataUrl,
        messageId: scope.messageId,
        threadId: scope.threadId,
        entityId: scope.entityId,
      });
      next.push({
        type: "image",
        ref: record.id,
        ...(block.mimeType ? { mimeType: block.mimeType } : {}),
      });
    }
    return JSON.stringify({ ...envelope, content: next });
  } catch (e) {
    logger.error("[image] failed to persist MCP image attachment", e);
    return result;
  }
}

/** What a tool that answered with nothing is recorded as. */
export const EMPTY_TOOL_RESULT = "(empty result)";

/**
 * Coerce a tool result to the string form the provider requires: a tool
 * result becomes the `content` of an OpenAI `tool` message, which must be a
 * string. Library tools already return JSON strings, but a consumer that
 * approves a structured (object) result via `approveToolCall` would persist a
 * raw object that the provider gateway rejects with a deserialization error
 * (Bug 82862). Strings pass through unchanged; everything else is
 * JSON-serialized.
 *
 * An empty answer (`""`, `undefined`) becomes {@link EMPTY_TOOL_RESULT}: an
 * empty result reads as "pending" (see `isToolCallSettled`), and a parallel
 * resume would surface and run the same call again without end.
 *
 * {@link resumeChat} applies it to every result it stores. A caller that
 * writes a result onto the message itself, without resuming (the widget
 * after Stop, or on questions closed without an answer), applies it too, so
 * the stored call looks the same whichever path settled it.
 */
export function normalizeToolResult(result: unknown): string {
  if (typeof result === "string") return result || EMPTY_TOOL_RESULT;
  try {
    // `JSON.stringify` returns `undefined` for `undefined` and functions.
    return JSON.stringify(result) ?? EMPTY_TOOL_RESULT;
  } catch {
    return String(result);
  }
}

/**
 * Persist `result` onto the assistant message and resume the chat
 * stream with the augmented history.
 *
 * Called by both {@link AIEngine.approveToolCall} (with the consumer-
 * supplied tool result) and {@link AIEngine.denyToolCall} (with
 * `"User deny tool call"`).
 */
export async function* resumeChat(
  ctx: ToolCallContext,
  input: {
    threadId: string;
    messageId: string;
    idx: number;
    message: ThreadMessageLike;
    result: unknown;
    /**
     * Results of further calls of the same message, settled together with
     * `idx` / `result` in one storage write — the batch of adapter tools
     * a parallel turn ran side by side.
     */
    moreResults?: ReadonlyArray<ToolCallOutcome>;
    profile: Profile;
    profileId: string;
    isReasoning?: boolean;
    reasoningLevel?: ReasoningLevel;
    signal?: AbortSignal;
    tools?: ActionArgs["tools"];
    /** System-prompt override; threaded so it survives the tool-call resume. */
    prompt?: ActionArgs["prompt"];
    /** MCP server notes; threaded so they survive the tool-call resume. */
    toolInstructions?: ActionArgs["toolInstructions"];
    /** Opaque scope token forwarded to scoped storage reads. */
    entityId?: string;
    /** Host entity pair — mirrors {@link AdapterRunContext.entityMeta}. */
    entityMeta?: Pick<ActionArgs, "entityId" | "entityTitle" | "source">;
    /** Proxy fetch — mirrors {@link ActionArgs.fetch}. */
    fetch?: ActionArgs["fetch"];
    /**
     * Resume with a bare round (see `ApproveToolCallInput.bare`): the
     * request carries the round's user message alone, no tools and no
     * thread id. The caller passes `prompt` already stripped (see
     * `bareActionArgs`) and neither `tools` nor `toolInstructions`.
     */
    bare?: boolean;
  }
): AsyncGenerator<ChatEvent> {
  if (!readToolCall(input.message, input.idx)) return;

  const outcomes: ToolCallOutcome[] = [
    { idx: input.idx, result: input.result },
    ...(input.moreResults ?? []),
  ];
  let updatedMessage = input.message;
  for (const outcome of outcomes) {
    const toolCall = readToolCall(updatedMessage, outcome.idx);
    if (!toolCall) continue;

    // Tool-generated images: persist the base64 to `storage.attachments`
    // and swap it for a lightweight `{ data: { ref } }` marker before the
    // result touches `storage.messages`. This is the single chokepoint for
    // every tool-result path — engine auto-exec (`executeAdapterTool`),
    // UI approve, and deny all funnel through here — so the megabyte-scale
    // base64 never lands in the message and is never re-sent to the model.
    //
    // A tool result must reach the provider as a string; a raw object is
    // rejected by the gateway when it deserializes messages.content (Bug
    // 82862). Serialize any non-string result first, so that an object-
    // shaped host result is both persisted as a string and recognised by
    // the image detection below.
    const result = await persistGeneratedImage(
      ctx.storage,
      toolCall.toolName,
      normalizeToolResult(outcome.result),
      {
        messageId: input.messageId,
        threadId: input.threadId,
        entityId: input.entityId,
      }
    );
    updatedMessage = replaceContentPart(updatedMessage, outcome.idx, {
      ...toolCall,
      result,
    });
  }

  // Persist the tool result(s) onto the assistant message that issued the
  // call. The UI has already displayed it locally — see the post-
  // `tool-call-executed` handling in `useMessages` — so we don't yield a
  // synthetic `message-delta` here (that previously double-added the
  // message in the runtime list).
  await ctx.storage.messages.update(input.messageId, updatedMessage);

  // Every call of the answer runs before the next provider round, parallel
  // or not: a route may ignore parallel_tool_calls: false. The engine's
  // `runChatStream` routes the event like any other — adapter tools run
  // in-engine, the rest reach the consumer.
  //
  // Not after Stop: the rest of the answer must not run (a write tool
  // would still change the document). The round below is then ended by
  // the aborted signal, as it was when one result led straight to it.
  // A bare round resumes a call no model made: nothing else is pending.
  const [next] =
    input.signal?.aborted || input.bare
    ? []
    : await resolvePendingToolCalls(
        ctx.storage,
        {
          entityId: input.entityId,
          defaultToolPermissionMode: ctx.defaultToolPermissionMode,
          tools: input.tools,
        },
        updatedMessage
      );
  if (next) {
    yield {
      type: "tool-call-pending",
      message: { ...updatedMessage, id: input.messageId },
      idx: next.idx,
      messageId: input.messageId,
      threadId: input.threadId,
      autoAllow: next.autoAllow,
    };
    return;
  }

  const stored = isPaginationEnabled(ctx.pagination)
    ? await drainPages(
        (count, cursor) =>
          ctx.storage.messages.readByThread(input.threadId, count, cursor),
        messagesCursorOf,
        (m) => m.id ?? ""
      )
    : await ctx.storage.messages.readByThread(input.threadId);

  const actionArgs: ActionArgs = {
    ...input.entityMeta,
    profile: input.profile,
    // Left out of a bare round: the provider pins a session to it.
    ...(input.bare ? {} : { threadId: input.threadId }),
    messages: input.bare
      ? toBareMessages(lastUserMessage(stored))
      : await resolveAttachmentRefs(
          toRequestHistory(stored),
          ctx.storage.attachments
        ),
    tools: input.tools,
    parallelToolCalls: ctx.parallelToolCalls,
    prompt: input.prompt,
    toolInstructions: input.toolInstructions,
    isReasoning: input.isReasoning,
    reasoningLevel: input.reasoningLevel,
    signal: input.signal,
    fetch: input.fetch,
  };

  // Resume into the SAME assistant message: the new round's snapshots
  // are merged onto `updatedMessage` (which carries the tool-call +
  // result) so the UI keeps a single bubble that gains the follow-up
  // text. Without `resumeBaseMessage` the merge would overwrite the
  // tool-call content because the provider stream starts from a fresh
  // empty assistant message.
  yield* processStream(chat(actionArgs), {
    storage: ctx.storage,
    threadId: input.threadId,
    profile: input.profile,
    profileId: input.profileId,
    tools: input.tools,
    isReasoning: input.isReasoning,
    reasoningLevel: input.reasoningLevel,
    signal: input.signal,
    entityId: input.entityId,
    persistIntervalMs: ctx.persistIntervalMs,
    defaultToolPermissionMode: ctx.defaultToolPermissionMode,
    isResume: true,
    resumeMessageId: input.messageId,
    resumeBaseMessage: updatedMessage,
  });
}
