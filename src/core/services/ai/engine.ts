import type { ThreadMessageLike } from "@assistant-ui/react";
import type { ReadonlyJSONObject } from "assistant-stream/utils";
import { ActionType } from "../../../shared/action-type";
import logger from "../../../shared/logger";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { isBuiltinAskUserTool } from "../../../shared/ask-user";
import type { TMCPItem } from "../../../shared/mcp-item";
import {
  collectRefIds,
  extractRefIdsFromMessage,
  resolveAttachmentRefs,
  toTitleMessage,
} from "../../actions/attachment-resolution";
import {
  drainPages,
  isPaginationEnabled,
  messagesCursorOf,
} from "../../storage";
import { AttachmentsEngine } from "../attachments";
import { chat } from "../../actions/chat";
import { compactionMetaOf } from "../../actions/compaction";
import { generateTitle } from "../../actions/title";
import type { SourceScope } from "../../../shared/source-meta";
import type { ActionArgs } from "../../actions/types";
import { AssignmentsEngine } from "../assignments";
import type { ResolvedAssignment } from "../assignments/types";
import { ThreadsEngine } from "../threads";
import { drainToFinal, runSync } from "./actions";
import { runCustomOnce, runCustomStream } from "./custom";
import {
  type OpenAIStreamChunk,
  toOpenAIChatCompletionStream,
} from "./openai-format";
import { processStream, resolvePendingToolCalls } from "./stream";
import {
  bareActionArgs,
  stampBareRound,
  toBareMessages,
  toRequestHistory,
} from "./request-history";
import {
  HOST_CALL_KEY,
  HOST_CALL_TOOL_NAME,
} from "../../../shared/host-call";
import { allowAlwaysToken, isAllowAlwaysListed } from "../tools/allow-always";
import { compactThread, resolveCompactionOptions } from "./compaction";
import {
  loadPendingToolCall,
  patchToolCallArgs,
  patchToolCallToolsAdded,
  readToolCall,
  resumeChat,
} from "./tool-call";
import {
  type ReplyVersionsCustom,
  collectReplyVersionRefIds,
  findReplacedReply,
  hasReplyContent,
  stampReplyVersions,
  versionsForRegenerate,
} from "./reply-versions";
import { pinBaseTools, readBaseTools, withBaseTools } from "./base-tools";
import {
  type AdapterBatchItem,
  type AdapterRunContext,
  buildToolContext,
  withProgrammaticTools,
  withToolSearch,
  executeAdapterTool,
  executeAdapterTools,
  resolveToolSource,
  type ToolContext,
} from "./tools";
import { resolveRoomSkills, withSkillsIndex } from "../context/skills";
import type {
  AIEngineDeps,
  ApproveToolCallInput,
  PendingToolCallData,
  ChatEvent,
  DenyToolCallInput,
  RegenerateStreamInput,
  SeedCall,
  SendCustomInput,
  SendInput,
  SendStreamInput,
} from "./types";

/**
 * Name a thread is created with, before the generated title lands. Also the
 * marker that tells a late title it may still claim the thread: a thread
 * carrying anything else has a name of its own.
 */
const PLACEHOLDER_TITLE = "New chat";

/**
 * Resolve an {@link AIEngineDeps} switch given either as a boolean or as a
 * getter read at request time. Unset is off.
 */
const resolveFlag = (flag: boolean | (() => boolean) | undefined): boolean =>
  typeof flag === "function" ? flag() : (flag ?? false);

/**
 * Thin orchestrator that binds the AI actions layer to a
 * {@link StorageAdapter} via the {@link AssignmentsEngine} and
 * {@link ThreadsEngine} sub-engines.
 *
 * The engine is **transport-agnostic and middleware-free**: every
 * observable event is encoded as a {@link ChatEvent} on the returned
 * `AsyncGenerator`. User middleware (`beforeSend`, `onStreamChunk`,
 * `beforeToolCall`, `afterToolResult`, `beforeDisplay`, `onError`)
 * and UI callbacks live with the consumer of the stream — typically
 * the browser, even when the engine itself runs server-side.
 *
 * Tool-call lifecycle:
 *
 * - **Adapter tools** (contributed by {@link ToolsAdapter}) are
 *   executed in-engine by {@link executeAdapterTool}; the chat resumes
 *   automatically without surfacing a pause to the consumer.
 * - **User tools** (from `actionArgs.tools`) yield `tool-call-pending`
 *   to the consumer with an `autoAllow` flag derived from
 *   `storage.toolPrefs.readAllowAlways()`. The consumer dispatches the
 *   tool itself and resumes via {@link approveToolCall} (with the
 *   result) or {@link denyToolCall} (no result — engine writes
 *   `"User deny tool call"`).
 *
 * Other entry points:
 *
 * - {@link send} — any `ActionType`. One-shot: resolve the profile,
 *   invoke the action on a single message, return the response. No
 *   thread, no history, no persistence.
 * - {@link sendCustom} — free-form one-turn call with a caller-supplied
 *   system prompt. Runs against the caller's `profileId` when supplied,
 *   otherwise the `Default` profile. Mode (stream vs one-shot) chosen
 *   at call time via `isStream`.
 */
// Stamp the round's context scope into the user message before it is
// persisted: the message blob is the only per-thread storage that needs no
// backend schema change, so the conversation's context survives on the
// thread itself. The message store derives the thread's context back from
// the last user message when a thread is re-opened.
function stampThreadContext(
  message: ThreadMessageLike,
  contextEntityId: string | undefined
): ThreadMessageLike {
  if (!contextEntityId) return message;
  return {
    ...message,
    metadata: {
      ...message.metadata,
      custom: { ...message.metadata?.custom, contextEntityId },
    },
  };
}

/**
 * Pull the host-supplied entity pair out of an `actionArgs` envelope so
 * resume rounds can carry it forward. Returns `undefined` when the host
 * described no entity, keeping the run context free of empty objects.
 */
/** The host-entity fields of a round that reach the provider's `metadata`. */
type RoundMeta = Pick<ActionArgs, "entityId" | "entityTitle" | "source">;

function entityMetaOf(
  actionArgs: Omit<ActionArgs, "profile" | "messages"> | undefined
): RoundMeta | undefined {
  const source = actionArgs?.source;
  if (!actionArgs?.entityId && !actionArgs?.entityTitle && !source) {
    return undefined;
  }
  return {
    entityId: actionArgs?.entityId,
    entityTitle: actionArgs?.entityTitle,
    ...(source ? { source } : {}),
  };
}

/**
 * The stored reply an event belongs to, when the event carries one: its
 * storage id, its snapshot, and whether the event ends the round.
 */
function replyOf(
  event: ChatEvent
):
  | { id: string | undefined; message: ThreadMessageLike; isTerminal: boolean }
  | undefined {
  switch (event.type) {
    case "message-start":
    case "message-delta":
      return { id: event.messageId, message: event.message, isTerminal: false };
    case "message-end":
    case "tool-call-pending":
      return { id: event.messageId, message: event.message, isTerminal: true };
    case "message-incomplete":
      return { id: event.message.id, message: event.message, isTerminal: true };
    default:
      return undefined;
  }
}

/**
 * Whether an event is the empty shell a provider yields when the round is
 * stopped before its first token — stored by `processStream`, yet with
 * nothing in it worth replacing a reply with.
 */
function isStoppedShell(event: ChatEvent): boolean {
  if (event.type !== "message-incomplete") return false;
  const status = event.message.status as { reason?: string } | undefined;
  return status?.reason === "cancelled" && !hasReplyContent(event.message);
}

export class AIEngine {
  private readonly deps: AIEngineDeps;
  private readonly assignments: AssignmentsEngine;
  private readonly threads: ThreadsEngine;

  private readonly attachments: AttachmentsEngine;

  constructor(deps: AIEngineDeps) {
    this.deps = deps;
    this.assignments =
      deps.assignments ?? new AssignmentsEngine({ storage: deps.storage });
    this.threads =
      deps.threads ??
      new ThreadsEngine({
        storage: deps.storage,
        pagination: deps.pagination,
        resolveSource: deps.resolveSource,
      });
    this.attachments = new AttachmentsEngine({ storage: deps.storage });
  }

  /**
   * The host-entity fields the round sends to the provider. With
   * {@link AIEngineDeps.resolveSource} wired the hook is authoritative: its
   * answer is the only source, and the caller's legacy `entityId` /
   * `entityTitle` pair is dropped as well — an unresolved round then sends
   * no `metadata` at all instead of a client-chosen `agent_id`. Without the
   * hook the caller's `actionArgs` fields are forwarded as-is. Resolved once
   * per entry point and threaded into every provider request of the round.
   */
  private async roundMeta(
    scope: SourceScope,
    actionArgs: Omit<ActionArgs, "profile" | "messages"> | undefined
  ): Promise<RoundMeta | undefined> {
    if (this.deps.resolveSource) {
      // Explicit `undefined`s so the spread overrides whatever the caller
      // put in `actionArgs`; `providerFor` skips falsy fields.
      return {
        entityId: undefined,
        entityTitle: undefined,
        source: await this.deps.resolveSource(scope),
      };
    }
    return entityMetaOf(actionArgs);
  }

  /**
   * Read a thread's complete history for the provider request. With
   * {@link AIEngineDeps.pagination} enabled the read walks the thread in
   * cursor pages (bounded requests, same complete result); otherwise it
   * is the single unbounded call — the pre-pagination behavior.
   */
  private readAllMessages(threadId: string): Promise<ThreadMessageLike[]> {
    if (!isPaginationEnabled(this.deps.pagination)) {
      return this.deps.storage.messages.readByThread(threadId);
    }
    return drainPages(
      (count, cursor) =>
        this.deps.storage.messages.readByThread(threadId, count, cursor),
      messagesCursorOf,
      (m) => m.id ?? ""
    );
  }

  /** Resolve the configured system-source server types (lazy or static). */
  private getSystemServerTypes(): string[] {
    const value = this.deps.systemServerTypes;
    return typeof value === "function" ? value() : (value ?? []);
  }

  /** Resolve the global `forceProxy` switch (lazy or static). */
  private isProxyForced(): boolean {
    return resolveFlag(this.deps.forceProxy);
  }

  /** Resolve the `toolProgress` switch (lazy or static). */
  private isToolProgressEnabled(): boolean {
    return resolveFlag(this.deps.toolProgress);
  }

  /** Resolve the `parallelToolCalls` switch (lazy or static). */
  private isParallelToolCallsEnabled(): boolean {
    return resolveFlag(this.deps.parallelToolCalls);
  }

  /**
   * Finish a round's tool context once its profile is known: which tools
   * wait behind the provider's tool search, then which ones a program
   * may call.
   */
  private settleTools(
    ctx: ToolContext,
    profile: Parameters<typeof withProgrammaticTools>[1],
    entityId: string | undefined
  ): Promise<ToolContext> {
    return withProgrammaticTools(withToolSearch(ctx, profile), profile, {
      enabled: resolveFlag(this.deps.programmaticToolCalling),
      storage: this.deps.storage,
      entityId,
      defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
    });
  }

  /**
   * Keep the thread's base tools loaded (see `base-tools.ts`) for the
   * servers named in {@link AIEngineDeps.baseToolServers}; nothing is
   * read or changed when the host named none. A server the thread sees
   * for the first time has its set stored on `thread.userMessage`, the
   * message of the round, when the path has one.
   *
   * @param ctx - The context {@link buildToolContext} built.
   * @param thread - The thread's stored messages, or its id to read them.
   */
  private async withBaseTools(
    ctx: ToolContext,
    thread: {
      threadId: string;
      history?: ReadonlyArray<ThreadMessageLike>;
      userMessage?: ThreadMessageLike;
    }
  ): Promise<ToolContext> {
    const value = this.deps.baseToolServers;
    const servers = typeof value === "function" ? value() : (value ?? []);
    if (servers.length === 0) return ctx;
    const history =
      thread.history ?? (await this.readAllMessages(thread.threadId));
    const pinned = pinBaseTools(
      ctx.mergedTools,
      servers,
      readBaseTools(history)
    );
    const message = thread.userMessage;
    if (pinned.added && message?.id) {
      // The round goes on without the record: the next one then settles
      // the set again, on the tools the server lists by then.
      try {
        await this.deps.storage.messages.update(
          message.id,
          withBaseTools(message, pinned.added)
        );
      } catch (e) {
        logger.error(
          `[tools] base tools not stored for thread ${thread.threadId}`,
          e
        );
      }
    }
    return { ...ctx, mergedTools: pinned.tools };
  }

  /** Resolve the `disableBuiltinImageTool` switch (lazy or static). */
  private isBuiltinImageToolDisabled(): boolean {
    return resolveFlag(this.deps.disableBuiltinImageTool);
  }

  /** Resolve the `disableAskUserTool` switch (lazy or static). */
  private isAskUserToolDisabled(): boolean {
    return resolveFlag(this.deps.disableAskUserTool);
  }

  /**
   * The caller-supplied tools for a round, minus the built-in
   * `ask_user_question` tool when the host switched it off via
   * {@link AIEngineDeps.disableAskUserTool}.
   */
  private callerTools(tools: TMCPItem[] | undefined): TMCPItem[] {
    const list = tools ?? [];
    return this.isAskUserToolDisabled()
      ? list.filter((tool) => !isBuiltinAskUserTool(tool))
      : list;
  }

  /**
   * {@link callerTools} for the paths that pass `actionArgs` through as
   * given (`send`, `sendCustom`): `{ tools }` when the caller sent tools,
   * nothing otherwise, so an absent list stays absent.
   *
   * A `deferLoading` mark is dropped here: these one-shot paths do not
   * settle the marks against the profile, so a tool a caller marked could
   * reach a provider that has no search to find it with.
   * An `allowedCallers` mark goes the same way: nothing here answers the
   * calls a program would make.
   */
  private callerToolsArg(tools: TMCPItem[] | undefined): {
    tools?: TMCPItem[];
  } {
    if (!tools) return {};
    return {
      tools: this.callerTools(tools).map((tool) => {
        if (
          tool.deferLoading === undefined &&
          tool.allowedCallers === undefined
        ) {
          return tool;
        }
        const { deferLoading, allowedCallers, ...rest } = tool;
        void deferLoading;
        void allowedCallers;
        return rest;
      }),
    };
  }

  /**
   * Resolve the custom fetch (if any) to wire into the provider
   * request for the given profile. Two independent code paths:
   *
   * - `providerType === "external"` — the External provider has no
   *   transport of its own; the engine **must** supply
   *   {@link PlatformAdapter.externalFetch} as `creds.fetch`. Throws a
   *   clear error when the dep wasn't configured, so the failure
   *   surfaces as a normal request error instead of an opaque network
   *   crash inside the inner SDK.
   *
   * - Any other provider — the per-profile `Profile.useProxy` flag, OR
   *   the global {@link AIEngineDeps.forceProxy} switch, opts into
   *   {@link PlatformAdapter.fetchProxy}; otherwise the SDK uses the
   *   global `fetch`.
   */
  private pickFetch(profile: {
    providerType?: string;
    useProxy?: boolean;
  }): import("../../../shared/provider-credentials").ProviderFetch | undefined {
    if (profile.providerType === "external") {
      if (!this.deps.externalFetch) {
        throw new Error(
          'PlatformAdapter.externalFetch is required for profiles with providerType: "external"'
        );
      }
      return this.deps.externalFetch;
    }
    return profile.useProxy || this.isProxyForced()
      ? this.deps.fetchProxy
      : undefined;
  }

  /**
   * Resolve the profile to use for a chat round. If `overrideId` is
   * supplied (the UI's session-level model pick from the composer), load
   * it directly from storage — that pick wins over the persisted Chat
   * assignment for the current request without mutating the assignment.
   *
   * When no override is given, `fallbackThreadId` lets a request that
   * continues an existing thread (tool approve/deny) recover the profile
   * the thread is already bound to — persisted by `sendWithStream` via
   * `appendUserMessage`. This keeps a resume on the thread's own model
   * even when the caller (any client of this engine, not just this UI)
   * didn't re-send `profileId`, instead of silently dropping to the global
   * default. Falls back to {@link AssignmentsEngine.resolveForAction} only
   * when neither the override nor the thread yields a live profile.
   */
  private async resolveChatProfile(
    overrideId: string | undefined,
    entityId: string | undefined,
    fallbackThreadId?: string
  ): Promise<ResolvedAssignment> {
    if (overrideId) {
      const profile = await this.deps.storage.profiles.readById(overrideId);
      if (profile) return { profileId: overrideId, profile };
    }
    if (fallbackThreadId) {
      const thread = await this.deps.storage.threads.readById(fallbackThreadId);
      if (thread?.profileId) {
        const profile = await this.deps.storage.profiles.readById(
          thread.profileId
        );
        if (profile) return { profileId: thread.profileId, profile };
      }
    }
    return this.assignments.resolveForAction(ActionType.Chat, entityId);
  }

  /**
   * Resolve the profile for a {@link sendCustom} call. When `overrideId`
   * is supplied and live, load it directly from storage — the caller's
   * profile pick wins over the `Default` slot for this request without
   * mutating any assignment, mirroring {@link resolveChatProfile}.
   * Falls back to the `Default` assignment when no override is given or
   * the id no longer resolves to a live profile.
   */
  private async resolveCustomProfile(
    overrideId: string | undefined
  ): Promise<ResolvedAssignment> {
    if (overrideId) {
      const profile = await this.deps.storage.profiles.readById(overrideId);
      if (profile) return { profileId: overrideId, profile };
    }
    return this.assignments.resolveForAction(ActionType.Default);
  }

  async *sendWithStream(input: SendStreamInput): AsyncGenerator<ChatEvent> {
    const contextScope = input.contextEntityId ?? input.entityId;
    const userMessage = stampThreadContext(
      input.userMessage,
      input.contextEntityId
    );
    const { profileId, profile } = await this.resolveChatProfile(
      input.profileId,
      contextScope,
      // Recover the thread's own model when the caller omits profileId, so a
      // message sent without an explicit pick keeps the thread's stored
      // profile instead of overwriting it with the Chat/Default assignment
      // (Bug 82860). Undefined for a brand-new thread — the assignment wins.
      input.threadId
    );
    const meta = await this.roundMeta(
      { entityId: contextScope, threadId: input.threadId },
      input.actionArgs
    );

    let threadId = input.threadId ?? "";
    let titlePromise: Promise<string> | null = null;
    let priorMessages: ThreadMessageLike[] = [];
    // What the thread held before this round, and the round's own stored
    // message: where the thread's base tools are read from and kept.
    let threadHistory: ThreadMessageLike[] = [];
    let storedRoundMessage: ThreadMessageLike | undefined;
    const isNewThread = !threadId;

    // The user message as the request carries it: attachments inline. An
    // existing thread hydrates it early, for compaction to measure.
    let requestUserMessage: ThreadMessageLike = userMessage;
    // A bare round sends the user message alone: the history is not read
    // and nothing is compacted (the summary request carries the thread id).
    const bare = input.bare === true || input.seedCall !== undefined;

    if (!isNewThread) {
      if (!bare) {
        threadHistory = await this.readAllMessages(threadId);
        priorMessages = toRequestHistory(threadHistory);
      }
      const storedUserMessage = await this.threads.appendUserMessage(
        threadId,
        userMessage,
        profileId
      );
      storedRoundMessage = storedUserMessage;
      const messageId = storedUserMessage.id!;
      await this.attachments.linkToMessage(
        extractRefIdsFromMessage(userMessage),
        messageId,
        threadId
      );
      yield {
        type: "user-message-stored",
        message: storedUserMessage,
        messageId,
      };

      // Measured on the history the round would send, with the new user
      // message counted but held out: the question of the round is never
      // folded into a summary. Its attachments are read here, so a large
      // document counts at its real size; the hydrated copy goes on to the
      // request below. The summary lands after the stored user message,
      // which is why the request is cut on `coversUntil` rather than on its
      // position.
      if (!bare) {
        [requestUserMessage] = await resolveAttachmentRefs(
          [userMessage],
          this.deps.storage.attachments
        );
        const compacted = await compactThread({
          storage: this.deps.storage,
          threadId,
          actionArgs: {
            ...input.actionArgs,
            profile,
            threadId,
            ...meta,
            fetch: this.pickFetch(profile),
          },
          messages: priorMessages,
          pending: [requestUserMessage],
          pickFetch: (p) => this.pickFetch(p),
          options: resolveCompactionOptions(this.deps.compaction),
        });
        if (compacted.event) yield compacted.event;
        priorMessages = compacted.messages;
      }
    } else {
      // Create the thread up-front with a placeholder title so the stream
      // has a stable id to persist messages against. Generate the real
      // title in parallel and yield it once both the title and the
      // assistant reply have settled.
      const placeholder = await this.deps.storage.threads.create(
        PLACEHOLDER_TITLE,
        profileId,
        input.entityId
      );
      threadId = placeholder.threadId;
      const stored = await this.deps.storage.messages.create(
        threadId,
        userMessage
      );
      storedRoundMessage = stored;
      if (stored.id) {
        await this.attachments.linkToMessage(
          extractRefIdsFromMessage(userMessage),
          stored.id,
          threadId
        );
      }

      // Surface the placeholder thread to the UI immediately so it shows up
      // in the threads list and the active threadId switches over before the
      // assistant reply starts streaming. The real title arrives in a second
      // `thread-title` event once `generateTitle` resolves.
      yield {
        type: "thread-title",
        threadId,
        title: PLACEHOLDER_TITLE,
        profileId,
      };

      if (stored.id) {
        yield {
          type: "user-message-stored",
          message: stored,
          messageId: stored.id,
        };
      }

      // The title is built from the message text and the names of its
      // attachments, never from the hydrated files: a document or a picture
      // sent to the title model made the request of a conversation started
      // with a file slow enough to lose the race with the reply, and the
      // thread then stayed "New chat" until the next read of the thread
      // list. Started here, before the attachments are read for the chat
      // request, so it does not wait for them either.
      titlePromise = generateTitle({
        ...meta,
        profile,
        messages: [toTitleMessage(userMessage)],
        fetch: this.pickFetch(profile),
      })
        .then((t) => t || PLACEHOLDER_TITLE)
        // The round must survive a title the provider would not produce, but
        // the reason has to be recoverable: swallowed silently, a refused or
        // unreachable title request is indistinguishable from a thread whose
        // name simply never arrived.
        .catch((e) => {
          logger.error(`[title] generation failed for thread ${threadId}`, e);
          return PLACEHOLDER_TITLE;
        });
    }

    if (bare) {
      const bareEvents = input.seedCall
        ? this.seedHostCall(threadId, input.seedCall)
        : processStream(
            stampBareRound(
              chat({
                ...bareActionArgs(input.actionArgs),
                profile,
                messages: toBareMessages(userMessage),
                ...meta,
                fetch: this.pickFetch(profile),
              })
            ),
            {
              storage: this.deps.storage,
              threadId,
              profile,
              profileId,
              isReasoning: input.actionArgs?.isReasoning,
              reasoningLevel: input.actionArgs?.reasoningLevel,
              signal: input.actionArgs?.signal,
              entityId: contextScope,
              persistIntervalMs: this.deps.persistIntervalMs,
              defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
            }
          );
      if (titlePromise) {
        yield* this.mergeTitleEvents(
          bareEvents,
          titlePromise,
          threadId,
          profileId
        );
      } else {
        yield* bareEvents;
      }
      return;
    }

    // The room's skills travel with the request; the index rides the prompt
    // override, the tool the tool list, and both are absent when nothing is
    // enabled.
    const skills = resolveRoomSkills(input.actionArgs?.contextRooms);
    const prompt = withSkillsIndex(input.actionArgs?.prompt, skills);

    const toolCtx = await this.settleTools(
      await this.withBaseTools(
        await buildToolContext(
          this.deps.storage,
          this.deps.toolsAdapter,
          this.callerTools(input.actionArgs?.tools),
          contextScope,
          {
            attachmentId: collectRefIds([...priorMessages, userMessage]),
          },
          this.getSystemServerTypes(),
          this.isBuiltinImageToolDisabled(),
          skills
        ),
        { threadId, history: threadHistory, userMessage: storedRoundMessage }
      ),
      profile,
      contextScope
    );

    const proxiedFetch = this.pickFetch(profile);

    // Single hydration point for the chat request: image/file refs become
    // inline base64 here. The title request of a new thread is built from
    // the bare message above and never reads them.
    const resolvedMessages = await resolveAttachmentRefs(
      [...priorMessages, requestUserMessage],
      this.deps.storage.attachments
    );

    const actionArgs: ActionArgs = {
      ...input.actionArgs,
      prompt,
      profile,
      messages: resolvedMessages,
      tools: toolCtx.mergedTools,
      parallelToolCalls: this.isParallelToolCallsEnabled(),
      threadId,
      ...meta,
      fetch: proxiedFetch,
    };

    const stream = processStream(chat(actionArgs), {
      storage: this.deps.storage,
      threadId,
      profile,
      profileId,
      tools: toolCtx.mergedTools,
      isReasoning: input.actionArgs?.isReasoning,
      reasoningLevel: input.actionArgs?.reasoningLevel,
      signal: input.actionArgs?.signal,
      entityId: contextScope,
      persistIntervalMs: this.deps.persistIntervalMs,
      defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
    });

    const chatEvents = this.runChatStream(stream, toolCtx, {
      profile,
      profileId,
      tools: toolCtx.mergedTools,
      prompt,
      toolInstructions: input.actionArgs?.toolInstructions,
      skills,
      isReasoning: input.actionArgs?.isReasoning,
      reasoningLevel: input.actionArgs?.reasoningLevel,
      signal: input.actionArgs?.signal,
      entityId: contextScope,
      entityMeta: meta,
      fetch: proxiedFetch,
      webSearchFetch: this.deps.webSearchFetch ?? this.deps.fetchProxy,
      pickFetch: (p) => this.pickFetch(p),
      toolProgress: this.isToolProgressEnabled(),
      parallelToolCalls: this.isParallelToolCallsEnabled(),
      pagination: this.deps.pagination,
      persistIntervalMs: this.deps.persistIntervalMs,
      defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
    });

    if (titlePromise) {
      yield* this.mergeTitleEvents(
        chatEvents,
        titlePromise,
        threadId,
        profileId
      );
    } else {
      yield* chatEvents;
    }
  }

  /**
   * Open a reply with a host call (see {@link SendStreamInput.seedCall}):
   * store an assistant message that holds the call and pause on it. No
   * provider is asked; the consumer runs the call and resumes the round
   * through {@link approveToolCall}.
   */
  private async *seedHostCall(
    threadId: string,
    seedCall: SeedCall
  ): AsyncGenerator<ChatEvent> {
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: `${HOST_CALL_TOOL_NAME}_${crypto.randomUUID()}`,
          toolName: HOST_CALL_TOOL_NAME,
          args: seedCall.args as ReadonlyJSONObject,
          argsText: JSON.stringify(seedCall.args),
        },
      ],
      metadata: { custom: { [HOST_CALL_KEY]: { title: seedCall.title } } },
    };
    const stored = await this.deps.storage.messages.create(threadId, message);
    const messageId = stored.id ?? "";
    const withId: ThreadMessageLike = { ...message, id: messageId };
    yield { type: "message-start", message: withId, messageId };
    yield {
      type: "tool-call-pending",
      message: withId,
      idx: 0,
      messageId,
      threadId,
      autoAllow: true,
      hostCall: true,
    };
  }

  /**
   * Multiplex the async title generation into the chat event stream.
   *
   * The `thread-title` event is yielded the moment the title resolves —
   * interleaved between chunks while the reply is still streaming (the
   * common case, since the title request starts before the chat
   * request). Previously the generator awaited the title only AFTER the
   * stream, so a slow/hung title request kept the whole round (and the
   * UI busy state) open with nothing left to say.
   *
   * When the reply ends first, the round closes IMMEDIATELY — nothing
   * ever holds it open just to rename a thread — and the title is
   * persisted out-of-band once it resolves (see
   * {@link persistDetachedTitle}). It reaches the UI on the next read of
   * the thread list rather than as an event, because there is no stream
   * left to carry one. The same happens when the consumer walks away
   * early (`return`/`throw`, a dropped connection): the write no longer
   * dies with the generator. The one case that still delivers an event is
   * a round paused on a tool call: it isn't over (the consumer is in the
   * approval dialog and the continuation runs as a separate stream), so
   * the generator stays open and the title lands as a trailing event.
   *
   * This matters because a title is generated **once**, on the round that
   * creates the thread: every later round carries a `threadId`, so a
   * dropped title left the thread named "New chat" for good (Bug 83841).
   *
   * A title whose write to storage fails is dropped (logged, no event) —
   * never propagated, since that would abort the reply this generator is
   * carrying.
   */
  private async *mergeTitleEvents(
    events: AsyncGenerator<ChatEvent>,
    titlePromise: Promise<string>,
    threadId: string,
    profileId: string
  ): AsyncGenerator<ChatEvent> {
    // Tagged so the race below can tell a resolved title apart from a
    // stream IteratorResult.
    let pendingTitle: Promise<{ __title: string }> | null = titlePromise.then(
      (title) => ({ __title: title })
    );
    let pendingEvent: Promise<IteratorResult<ChatEvent>> | null = null;

    // Persisting the title is a cosmetic rename, so it must never take the
    // reply down with it. The write can fail for reasons the engine cannot
    // predict — host storage offline, a bounded title column rejecting the
    // value — and this generator is carrying the assistant's reply: an
    // escaping rejection aborts the stream mid-sentence and the user loses
    // an answer that had already arrived. Log it, keep the placeholder
    // title, and let the reply finish. No `thread-title` event is emitted on
    // failure: the UI would otherwise show a name a reload throws away.
    const emitTitle = async (title: string): Promise<ChatEvent | null> => {
      try {
        await this.deps.storage.threads.update(threadId, title);
      } catch (e) {
        logger.error(
          `[title] failed to persist title of thread ${threadId}`,
          e
        );
        return null;
      }
      return { type: "thread-title", threadId, title, profileId };
    };

    let pausedForToolCall = false;

    try {
      while (true) {
        pendingEvent ??= events.next();
        const winner = pendingTitle
          ? await Promise.race([pendingEvent, pendingTitle])
          : await pendingEvent;

        if ("__title" in winner) {
          pendingTitle = null;
          const titleEvent = await emitTitle(winner.__title);
          if (titleEvent) {
            yield titleEvent;
          }
          // `pendingEvent` is still in flight — loop back and await it.
          continue;
        }

        pendingEvent = null;
        if (winner.done) break;
        pausedForToolCall = winner.value.type === "tool-call-pending";
        yield winner.value;
      }

      // Stream exhausted with the title still pending. A round paused on
      // a tool call isn't over — hold the generator so the title still
      // lands as a trailing event while the approval dialog is open.
      // Otherwise (reply terminal) fall through: the round closes now and
      // the `finally` below writes the title without it.
      if (pendingTitle && pausedForToolCall) {
        const { __title } = await pendingTitle;
        pendingTitle = null;
        const titleEvent = await emitTitle(__title);
        if (titleEvent) {
          yield titleEvent;
        }
      }
    } finally {
      // Whatever ended the round — a terminal reply, an early `return`, a
      // throw — a title still in flight is persisted on its own instead of
      // being dropped with the generator. Detached on purpose: awaiting it
      // here would hold the round open again, which is what this generator
      // exists to avoid.
      if (pendingTitle) {
        this.persistDetachedTitle(pendingTitle, threadId);
      }
      // Forward early termination (consumer `return`/`throw`) to the
      // inner stream so the provider request is torn down — `yield*`
      // would have done this automatically; a manual pump must not leak.
      await events.return(undefined).catch(() => undefined);
    }
  }

  /**
   * Persist a title whose round is already over.
   *
   * The write outlives the generator on purpose: the title request is not
   * bound to the round's abort signal, so it resolves even after the reply
   * ended or the consumer walked away, and the rename is a plain storage
   * call that needs nothing from the closed stream. Hosts whose storage
   * adapter dies with the request (a per-request transaction, say) see the
   * failure as a logged rejection rather than a broken reply.
   *
   * Two things it refuses to do: rename a thread the user has since named
   * (anything other than the placeholder is the owner's choice — the title
   * arrived too late to win), and write the placeholder back over itself.
   * A thread that vanished meanwhile surfaces as a rejected write, logged
   * like any other; there is no reply left for it to damage.
   *
   * The guard is a read followed by a write, not one atomic operation:
   * {@link ThreadsStorage.update} takes no expected-value argument, so a
   * rename landing between the two still loses. The read is kept adjacent
   * to the write — nothing is awaited in between — so the window is one
   * storage round trip rather than the whole title request. Closing it
   * properly needs a compare-and-swap in the adapter contract.
   *
   * No `thread-title` event follows — the stream that would have carried it
   * is gone, so the name reaches the UI with the next read of the thread.
   */
  private persistDetachedTitle(
    pending: Promise<{ __title: string }>,
    threadId: string
  ): void {
    void pending
      .then(async ({ __title: title }) => {
        if (title === PLACEHOLDER_TITLE) {
          return;
        }
        const thread = await this.deps.storage.threads.readById(threadId);
        if (thread && thread.title !== PLACEHOLDER_TITLE) {
          return;
        }
        await this.deps.storage.threads.update(threadId, title);
      })
      .catch((e) => {
        logger.error(
          `[title] failed to persist late title of thread ${threadId}`,
          e
        );
      });
  }

  /**
   * Same chat round as {@link sendWithStream}, re-encoded as an
   * OpenAI Chat Completions stream (`chat.completion.chunk` objects).
   * Lets a host expose an OpenAI-compatible `POST /v1/chat/completions`
   * (`stream: true`) endpoint backed by the in-app pipeline: storage,
   * title generation, tool-call pauses, and middleware-free events are
   * identical — only the wire shape differs. Tool calls terminate the
   * stream with `finish_reason: "tool_calls"`, mirroring OpenAI's own
   * tool-calling protocol. See {@link toOpenAIChatCompletionStream}.
   */
  async *sendWithStreamOpenAI(
    input: SendStreamInput
  ): AsyncGenerator<OpenAIStreamChunk> {
    const contextScope = input.contextEntityId ?? input.entityId;
    const { profile } = await this.resolveChatProfile(
      input.profileId,
      contextScope,
      input.threadId
    );
    yield* toOpenAIChatCompletionStream(this.sendWithStream(input), {
      model: profile.modelId,
    });
  }

  /**
   * Re-roll the assistant reply to a user turn in an existing thread.
   * Drops every trailing message after that user message (later turns and
   * any extra hops), persists the deletion, and streams a fresh reply
   * against the unchanged user prompt. `input.messageId` selects the turn —
   * regenerating an older one rewinds the thread to it; without it the
   * last user message is used. Skips title generation and thread creation
   * — the thread must already exist.
   *
   * The replaced reply is not lost: it becomes a version of the new one
   * (`metadata.custom.replyVersions`, see `reply-versions.ts`). It stays in
   * storage until the new reply's message exists, then hands its image
   * attachments over and is deleted — so a round that dies before
   * producing anything, or is stopped before its first token, leaves the
   * old reply where it was.
   */
  async *regenerateStream(
    input: RegenerateStreamInput
  ): AsyncGenerator<ChatEvent> {
    const contextScope = input.contextEntityId ?? input.entityId;
    const { profileId, profile } = await this.resolveChatProfile(
      input.profileId,
      contextScope,
      // Recover the thread's own model when the caller omits profileId, so a
      // message sent without an explicit pick keeps the thread's stored
      // profile instead of overwriting it with the Chat/Default assignment
      // (Bug 82860). Undefined for a brand-new thread — the assignment wins.
      input.threadId
    );
    const meta = await this.roundMeta(
      { entityId: contextScope, threadId: input.threadId },
      input.actionArgs
    );

    const stored = await this.readAllMessages(input.threadId);

    // The turn to re-roll from. An explicit `messageId` lets the caller
    // rewind to an older user message; anything after it is dropped.
    // Falls back to the last user message when the id is absent or no
    // longer in the thread, and never targets a non-user message.
    let userIdx = -1;
    if (input.messageId !== undefined) {
      const idx = stored.findIndex((m) => m.id === input.messageId);
      if (idx >= 0 && stored[idx].role === "user") userIdx = idx;
    }
    if (userIdx < 0 && input.keepCount !== undefined) {
      // The id was optimistic (never stored) — fall back to the caller's
      // position, which the UI keeps in lockstep with the thread.
      //
      // A position only means anything against the thread the caller was
      // looking at, so require that thread to still be the one in storage
      // when the caller told us how long it was. Without this, an edit
      // that shifts messages while preserving user/assistant alignment
      // (an even-sized change, or a user+assistant pair deleted from
      // another tab) leaves `keepCount - 1` on a *different* user turn —
      // the role check below passes and we silently re-roll the wrong
      // message, hard-deleting everything after it.
      const lengthMatches =
        input.expectedLength === undefined ||
        input.expectedLength === stored.length;
      const idx = input.keepCount - 1;
      if (
        lengthMatches &&
        idx >= 0 &&
        idx < stored.length &&
        stored[idx].role === "user"
      ) {
        userIdx = idx;
      }
    }
    if (userIdx < 0) {
      for (let i = stored.length - 1; i >= 0; i--) {
        if (stored[i].role === "user") {
          userIdx = i;
          break;
        }
      }
    }
    if (userIdx < 0) return;

    // A summary is stored after the user message of the round that made
    // it, so one that covers only turns before the re-rolled message sits
    // in the tail and must survive the re-roll; one that covers a turn
    // being re-rolled (a rewind past it) describes an answer that is about
    // to change and goes with the rest of the tail. The re-rolled message
    // itself counts as part of its turn: a summary that ends on it (the
    // tail budget moved the cut past a large question) would fold the
    // question away, leaving the request with the recap and no user turn
    // to answer.
    const kept = stored.slice(0, userIdx + 1);
    const keptIds = new Set(stored.slice(0, userIdx).map((m) => m.id));
    const tail = stored.slice(userIdx + 1);
    // The turn's own reply, whose versions carry over. The UI picks the
    // same row through the same helper, so both keep it until the new
    // reply exists.
    const turnReply = findReplacedReply(stored, userIdx);
    const replaced = turnReply?.id ? turnReply : undefined;
    const keptSummaries: ThreadMessageLike[] = [];
    for (const m of tail) {
      const meta = compactionMetaOf(m);
      if (meta && keptIds.has(meta.coversUntil)) {
        keptSummaries.push(m);
        continue;
      }
      if (m === replaced) continue;
      if (m.id) await this.deps.storage.messages.delete(m.id);
    }
    const versions = versionsForRegenerate(replaced);

    let priorMessages = toRequestHistory([...kept, ...keptSummaries]);

    // Same measure as on a fresh round: the re-rolled user message is held
    // out of the measured history and appended after it, exactly as
    // `sendWithStream` appends the round's new message — otherwise a
    // `keepRecent: 0` cut lands past it and the question itself is folded
    // into the summary, leaving the request without a closing user turn.
    const last = priorMessages[priorMessages.length - 1];
    const rerolled =
      last && last.role === "user" && !compactionMetaOf(last)
        ? last
        : undefined;
    const compacted = await compactThread({
      storage: this.deps.storage,
      threadId: input.threadId,
      actionArgs: {
        ...input.actionArgs,
        profile,
        threadId: input.threadId,
        ...meta,
        fetch: this.pickFetch(profile),
      },
      messages: rerolled ? priorMessages.slice(0, -1) : priorMessages,
      pending: rerolled ? [rerolled] : undefined,
      pickFetch: (p) => this.pickFetch(p),
      options: resolveCompactionOptions(this.deps.compaction),
    });
    if (compacted.event) yield compacted.event;
    priorMessages = rerolled
      ? [...compacted.messages, rerolled]
      : compacted.messages;

    const skills = resolveRoomSkills(input.actionArgs?.contextRooms);
    const prompt = withSkillsIndex(input.actionArgs?.prompt, skills);

    const toolCtx = await this.settleTools(
      await this.withBaseTools(
        await buildToolContext(
          this.deps.storage,
          this.deps.toolsAdapter,
          this.callerTools(input.actionArgs?.tools),
          contextScope,
          { attachmentId: collectRefIds(priorMessages) },
          this.getSystemServerTypes(),
          this.isBuiltinImageToolDisabled(),
          skills
        ),
        // Only what the re-roll keeps: a set stored on a turn it drops
        // goes with that turn.
        {
          threadId: input.threadId,
          history: kept,
          userMessage: kept[userIdx],
        }
      ),
      profile,
      contextScope
    );

    const proxiedFetch = this.pickFetch(profile);

    const actionArgs: ActionArgs = {
      ...input.actionArgs,
      prompt,
      profile,
      messages: await resolveAttachmentRefs(
        priorMessages,
        this.deps.storage.attachments
      ),
      tools: toolCtx.mergedTools,
      parallelToolCalls: this.isParallelToolCallsEnabled(),
      threadId: input.threadId,
      ...meta,
      fetch: proxiedFetch,
    };

    const provider = chat(actionArgs);
    const stream = processStream(
      versions ? stampReplyVersions(provider, versions) : provider,
      {
        storage: this.deps.storage,
        threadId: input.threadId,
        profile,
        profileId,
        tools: toolCtx.mergedTools,
        isReasoning: input.actionArgs?.isReasoning,
        reasoningLevel: input.actionArgs?.reasoningLevel,
        signal: input.actionArgs?.signal,
        entityId: contextScope,
        persistIntervalMs: this.deps.persistIntervalMs,
        defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
      }
    );

    const handedOff = replaced?.id
      ? this.retireReplacedReply(
          stream,
          replaced.id,
          versions,
          compacted.event?.type === "context-compacted"
            ? compacted.event.messageId || undefined
            : undefined
        )
      : stream;

    yield* this.runChatStream(handedOff, toolCtx, {
      profile,
      profileId,
      tools: toolCtx.mergedTools,
      prompt,
      toolInstructions: input.actionArgs?.toolInstructions,
      skills,
      isReasoning: input.actionArgs?.isReasoning,
      reasoningLevel: input.actionArgs?.reasoningLevel,
      signal: input.actionArgs?.signal,
      entityId: contextScope,
      entityMeta: meta,
      fetch: proxiedFetch,
      webSearchFetch: this.deps.webSearchFetch ?? this.deps.fetchProxy,
      pickFetch: (p) => this.pickFetch(p),
      toolProgress: this.isToolProgressEnabled(),
      parallelToolCalls: this.isParallelToolCallsEnabled(),
      pagination: this.deps.pagination,
      persistIntervalMs: this.deps.persistIntervalMs,
      defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
    });
  }

  /**
   * Resume the chat after the consumer has executed the tool. The
   * supplied `result` is persisted onto the assistant message that
   * issued the call, and a fresh `processStream` is started with the
   * augmented history. The consumer (UI) is responsible for the actual
   * tool dispatch and for any `beforeToolCall` / `afterToolResult`
   * middleware.
   */
  async *approveToolCall(
    input: ApproveToolCallInput
  ): AsyncGenerator<ChatEvent> {
    // Decide on the persisted message, before any side effect (the host
    // hook, the always-allow pin): a replayed or stale approve must change
    // nothing (DocSpace bugs 84283, 84287, 84291).
    const stored = await this.loadPendingToolCall(input);
    // Arguments rewritten by the consumer's `beforeToolCall` middleware go
    // onto the stored call: a system tool below runs with them, and the
    // persisted history shows what actually ran.
    const pending: ApproveToolCallInput & PendingToolCallData = {
      ...input,
      message: patchToolCallToolsAdded(
        input.args ? patchToolCallArgs(stored, input.idx, input.args) : stored,
        input.idx,
        Array.isArray(input.addedTools) ? input.addedTools : []
      ),
    };
    const contextScope = input.contextEntityId ?? input.entityId;
    // Resolved once here and handed to whichever branch resumes the chat, so
    // the host's hook runs a single time per entry point.
    const meta = await this.roundMeta(
      { entityId: contextScope, threadId: input.threadId },
      input.actionArgs
    );
    if (input.bare) {
      // No tool list is built: a bare round offers none, and the call it
      // resumes is the host's own, which no list names.
      yield* this.resumeBare(pending, input.result, meta ?? {});
      return;
    }
    const toolCall = readToolCall(pending.message, pending.idx);
    const systemServerTypes = this.getSystemServerTypes();
    const skills = resolveRoomSkills(input.actionArgs?.contextRooms);
    // The merged tool list is needed to attribute the approved call to its
    // server (for the always-allow token) and to tell a system tool apart;
    // built once, only when either consumer asks for it.
    const toolCtx =
      toolCall && (input.allowAlways || systemServerTypes.length > 0)
        ? await buildToolContext(
            this.deps.storage,
            this.deps.toolsAdapter,
            this.callerTools(input.actionArgs?.tools),
            contextScope,
            undefined,
            systemServerTypes,
            this.isBuiltinImageToolDisabled(),
            skills
          )
        : undefined;

    if (input.allowAlways && toolCall && toolCtx) {
      // Pinned under the same `${serverType}_${toolName}` token the live
      // round checks and the settings routes read — the bare call name an
      // MCP server's tool goes by was saved before, which the per-server
      // lookup never found (DocSpace bug 84009).
      const tool = toolCtx.mergedTools.find(
        (t) => t.name === toolCall.toolName
      );
      const token = allowAlwaysToken(tool?.serverType, toolCall.toolName);
      const current =
        await this.deps.storage.toolPrefs.readAllowAlways(contextScope);
      if (!isAllowAlwaysListed(current, tool?.serverType, toolCall.toolName)) {
        await this.deps.storage.toolPrefs.upsertAllowAlways(
          [...current, token],
          contextScope
        );
      }
    }

    // System (server-executed) tools: the consumer ran nothing — execute
    // the tool in-engine and resume, ignoring any client-supplied result.
    // Skipped entirely when no system source is configured (no overhead).
    if (systemServerTypes.length > 0 && toolCall && toolCtx) {
      const { profile, profileId } = await this.resolveChatProfile(
        input.profileId,
        contextScope,
        input.threadId
      );
      if (toolCtx.systemToolNames.has(toolCall.toolName)) {
        const proxiedFetch = this.pickFetch(profile);
        // The context above was built before the profile was known.
        const searchCtx = await this.settleTools(
          await this.withBaseTools(toolCtx, { threadId: input.threadId }),
          profile,
          contextScope
        );
        const runCtx: AdapterRunContext = {
          profile,
          profileId,
          tools: searchCtx.mergedTools,
          prompt: withSkillsIndex(input.actionArgs?.prompt, skills),
          toolInstructions: input.actionArgs?.toolInstructions,
          skills,
          isReasoning: input.actionArgs?.isReasoning,
          reasoningLevel: input.actionArgs?.reasoningLevel,
          signal: input.actionArgs?.signal,
          entityId: contextScope,
          entityMeta: meta,
          fetch: proxiedFetch,
          webSearchFetch: this.deps.webSearchFetch ?? this.deps.fetchProxy,
          pickFetch: (p) => this.pickFetch(p),
          toolProgress: this.isToolProgressEnabled(),
          parallelToolCalls: this.isParallelToolCallsEnabled(),
          pagination: this.deps.pagination,
          persistIntervalMs: this.deps.persistIntervalMs,
          defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
        };
        const resumed = executeAdapterTool(
          this.deps.storage,
          this.deps.toolsAdapter,
          {
            type: "tool-call-pending",
            message: pending.message,
            idx: input.idx,
            messageId: input.messageId,
            threadId: input.threadId,
            autoAllow: false,
          },
          runCtx
        );
        yield* this.runChatStream(resumed, searchCtx, runCtx);
        return;
      }
    }

    yield* this.resumeAndContinue(pending, input.result, meta ?? {});
  }

  /**
   * Deny the pending tool call and resume the chat immediately with
   * `"User deny tool call"` as the result.
   */
  async *denyToolCall(input: DenyToolCallInput): AsyncGenerator<ChatEvent> {
    // Same finality check as `approveToolCall`: a deny replayed for a call
    // that was already answered overwrote its result and ran another
    // assistant round (DocSpace bugs 84285, 84288).
    const pending: PendingToolCallData = {
      ...input,
      message: await this.loadPendingToolCall(input),
    };
    yield* this.resumeAndContinue(pending, "User deny tool call");
  }

  /**
   * The stored message an approve / deny may resume from — see
   * {@link loadPendingToolCall}. Throws before the first event is yielded,
   * so a host streaming the generator can still answer with a status.
   */
  private loadPendingToolCall(
    input: DenyToolCallInput
  ): Promise<ThreadMessageLike> {
    return loadPendingToolCall(this.deps.storage, this.deps.pagination, input);
  }

  /**
   * Persist `result`, resume the provider stream, and run it through
   * {@link runChatStream} so adapter-served tools that surface in the
   * follow-up rounds keep being auto-executed in-engine instead of
   * leaking out to the UI as `tool-call-pending`. Shared by
   * {@link approveToolCall} and {@link denyToolCall}.
   */
  private async *resumeAndContinue(
    input: PendingToolCallData,
    result: unknown,
    resolved?: RoundMeta | undefined
  ): AsyncGenerator<ChatEvent> {
    const contextScope = input.contextEntityId ?? input.entityId;
    const { profile, profileId } = await this.resolveChatProfile(
      input.profileId,
      contextScope,
      input.threadId
    );
    // `approveToolCall` has already asked the host; only the deny path
    // arrives here without an answer.
    const meta =
      resolved ??
      (await this.roundMeta(
        { entityId: contextScope, threadId: input.threadId },
        input.actionArgs
      ));

    const skills = resolveRoomSkills(input.actionArgs?.contextRooms);
    const prompt = withSkillsIndex(input.actionArgs?.prompt, skills);
    const toolCtx = await this.settleTools(
      await this.withBaseTools(
        await buildToolContext(
          this.deps.storage,
          this.deps.toolsAdapter,
          this.callerTools(input.actionArgs?.tools),
          contextScope,
          undefined,
          this.getSystemServerTypes(),
          this.isBuiltinImageToolDisabled(),
          skills
        ),
        { threadId: input.threadId }
      ),
      profile,
      contextScope
    );
    const proxiedFetch = this.pickFetch(profile);
    const runCtx: AdapterRunContext = {
      profile,
      profileId,
      tools: toolCtx.mergedTools,
      prompt,
      toolInstructions: input.actionArgs?.toolInstructions,
      skills,
      isReasoning: input.actionArgs?.isReasoning,
      reasoningLevel: input.actionArgs?.reasoningLevel,
      signal: input.actionArgs?.signal,
      entityId: contextScope,
      entityMeta: meta,
      fetch: proxiedFetch,
      webSearchFetch: this.deps.webSearchFetch ?? this.deps.fetchProxy,
      pickFetch: (p) => this.pickFetch(p),
      toolProgress: this.isToolProgressEnabled(),
      parallelToolCalls: this.isParallelToolCallsEnabled(),
      pagination: this.deps.pagination,
      persistIntervalMs: this.deps.persistIntervalMs,
      defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
    };

    const resumed = resumeChat(
      {
        storage: this.deps.storage,
        pagination: this.deps.pagination,
        persistIntervalMs: this.deps.persistIntervalMs,
        defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
        parallelToolCalls: this.isParallelToolCallsEnabled(),
      },
      {
        threadId: input.threadId,
        messageId: input.messageId,
        idx: input.idx,
        message: input.message,
        result,
        profile,
        profileId,
        isReasoning: input.actionArgs?.isReasoning,
        reasoningLevel: input.actionArgs?.reasoningLevel,
        signal: input.actionArgs?.signal,
        tools: toolCtx.mergedTools,
        prompt,
        toolInstructions: input.actionArgs?.toolInstructions,
        entityId: contextScope,
        entityMeta: meta,
        fetch: proxiedFetch,
      }
    );

    yield* this.runChatStream(resumed, toolCtx, runCtx);
  }

  /**
   * Persist `result` and resume with a bare round (see
   * {@link ApproveToolCallInput.bare}): no tools, so nothing of the reply
   * needs the routing of {@link runChatStream}.
   */
  private async *resumeBare(
    input: PendingToolCallData,
    result: unknown,
    meta: RoundMeta
  ): AsyncGenerator<ChatEvent> {
    const contextScope = input.contextEntityId ?? input.entityId;
    const { profile, profileId } = await this.resolveChatProfile(
      input.profileId,
      contextScope,
      input.threadId
    );
    const bareArgs = bareActionArgs(input.actionArgs);
    yield* resumeChat(
      {
        storage: this.deps.storage,
        pagination: this.deps.pagination,
        persistIntervalMs: this.deps.persistIntervalMs,
        defaultToolPermissionMode: this.deps.defaultToolPermissionMode,
      },
      {
        threadId: input.threadId,
        messageId: input.messageId,
        idx: input.idx,
        message: input.message,
        result,
        profile,
        profileId,
        isReasoning: bareArgs.isReasoning,
        reasoningLevel: bareArgs.reasoningLevel,
        signal: bareArgs.signal,
        prompt: bareArgs.prompt,
        entityId: contextScope,
        entityMeta: meta,
        fetch: this.pickFetch(profile),
        bare: true,
      }
    );
  }

  /**
   * Pass a regenerated round's events through, deleting the reply it
   * replaces once the new reply has something to show: the first event
   * whose snapshot has content ({@link hasReplyContent}), or the event that
   * ends the round. The new message already holds the old reply
   * as a version, so from then on the old row is a duplicate; until then it
   * is the only copy.
   *
   * The new row is stored on the first chunk, and that chunk can be empty:
   * Anthropic's `message_start`, or any provider's role-only opening delta.
   * A round stopped before its first token therefore stores an empty shell
   * — the provider's "stopped" message, or just the opening snapshot when
   * the consumer stops reading. Keeping that shell as the active reply
   * would push the real answer behind an arrow, and the UI — which stops
   * reading at Stop and never sees the shell — puts the old reply back on
   * screen. So the shell is deleted instead, a cancelled shell's event is
   * not passed on, and storage ends where the screen does: on the old reply.
   *
   * The hand-off runs beside the stream rather than ahead of the event, so
   * the first token is not held up by two storage writes, and is awaited
   * before the generator finishes — on a Stop too, since `finally` runs on
   * `return()`.
   */
  private async *retireReplacedReply(
    stream: AsyncGenerator<ChatEvent>,
    replacedId: string,
    versions: ReplyVersionsCustom | undefined,
    roundSummaryId?: string
  ): AsyncGenerator<ChatEvent> {
    let handOff: Promise<void> | undefined;
    let isReplaced = false;
    // The new reply's row while it is still empty: deleted if the round
    // ends before it gets any content.
    let shellId: string | undefined;
    try {
      for await (const event of stream) {
        if (!handOff) {
          const reply = replyOf(event);
          if (reply?.id && reply.id !== replacedId) {
            if (isStoppedShell(event)) {
              shellId = undefined;
              handOff = this.dropStoppedShell(reply.id);
              continue;
            }
            if (reply.isTerminal || hasReplyContent(reply.message)) {
              shellId = undefined;
              isReplaced = true;
              handOff = this.handOffReply(replacedId, reply.id, versions);
            } else {
              shellId = reply.id;
            }
          }
        }
        yield event;
      }
    } finally {
      // The round ended — Stop, the consumer stopped reading, or the stream
      // threw — while the new reply was still empty.
      if (!handOff && shellId) handOff = this.dropStoppedShell(shellId);
      await handOff;
      // A summary this round stored sits after the old reply when no new
      // reply came to follow it, which leaves the old reply short of the
      // thread's end, and its versions out of the picker's reach. The round
      // is undone instead; the next one compacts again if it still has to.
      if (!isReplaced && roundSummaryId) {
        await this.dropRoundSummary(roundSummaryId);
      }
    }
  }

  /** Delete a summary a regenerate stored, for a round that replaced nothing. */
  private async dropRoundSummary(summaryId: string): Promise<void> {
    try {
      await this.deps.storage.messages.delete(summaryId);
    } catch (e) {
      logger.warn(`[regenerate] failed to delete summary ${summaryId}`, e);
    }
  }

  /**
   * Re-home the kept versions' attachments onto `newId`, then delete the
   * old reply. Never rejects: it runs beside a live stream, and a storage
   * failure here must not end a round that is producing its answer.
   */
  private async handOffReply(
    replacedId: string,
    newId: string,
    versions: ReplyVersionsCustom | undefined
  ): Promise<void> {
    // Only the kept versions' files move. A dropped version (errored,
    // empty) takes its own with it through the delete's cascade.
    const refIds = versions ? collectReplyVersionRefIds(versions.others) : [];
    if (refIds.length > 0) {
      try {
        // The ids are read out of the versions' text, tool results
        // included, which a tool or a prompt injection may have written.
        // Only files the replaced reply owns move: a ref naming another
        // message's attachment, another thread's included, stays where
        // it is.
        const owned = (
          await this.deps.storage.attachments.readManyByIds(refIds)
        )
          .filter((a) => a?.messageId === replacedId)
          .map((a) => a?.id)
          .filter((id): id is string => typeof id === "string");
        if (owned.length > 0) {
          await this.deps.storage.attachments.updateManyByIds(owned, {
            messageId: newId,
          });
        }
      } catch (e) {
        // Losing an old version's picture is better than keeping a
        // duplicate reply in the thread — go on with the delete.
        logger.warn(
          `[regenerate] failed to re-home attachments of ${replacedId}`,
          e
        );
      }
    }
    try {
      await this.deps.storage.messages.delete(replacedId);
    } catch (e) {
      // The old row stays as a duplicate of the version the new reply
      // carries — untidy, but the answer being streamed is intact.
      logger.warn(`[regenerate] failed to delete replaced ${replacedId}`, e);
    }
  }

  /** Delete the empty shell of a round stopped before its first token. */
  private async dropStoppedShell(shellId: string): Promise<void> {
    try {
      await this.deps.storage.messages.delete(shellId);
    } catch (e) {
      logger.warn(`[regenerate] failed to delete stopped shell ${shellId}`, e);
    }
  }

  /**
   * Drain a chat stream, intercepting `tool-call-pending` events whose
   * tool was contributed by the {@link ToolsAdapter}: those tools are
   * executed in-engine via {@link executeAdapterTool}, and the chat is
   * resumed with the result without going through the UI approve / deny
   * round-trip. Tools sourced from `actionArgs.tools` are forwarded
   * untouched so the UI can run its `beforeToolCall` middleware.
   *
   * A call to a tool that is in neither list — a name the model invented,
   * or one switched off mid-thread (Web search toggled off, an MCP server
   * removed) — is resolved in-engine with a "not available" error result
   * and the chat resumes, instead of surfacing a phantom approval dialog
   * (which would throw and hang the turn if approved). This is the single
   * chokepoint every send / regenerate / resume round funnels through.
   */
  private async *runChatStream(
    stream: AsyncGenerator<ChatEvent>,
    toolCtx: ToolContext,
    runCtx: AdapterRunContext
  ): AsyncGenerator<ChatEvent> {
    for await (const event of stream) {
      if (event.type === "tool-call-pending" && runCtx.parallelToolCalls) {
        // A parallel turn: everything the engine can settle on its own —
        // adapter tools that need no approval, names no dispatcher serves
        // — runs as one batch. Whatever is left (host tools, system tools
        // awaiting approval) resurfaces one call at a time from the
        // resume, through the single-call branches below.
        const batch = await this.planAdapterBatch(event, toolCtx, runCtx);
        if (batch.length > 0) {
          const resumed = executeAdapterTools(
            this.deps.storage,
            this.deps.toolsAdapter,
            event,
            batch,
            runCtx
          );
          yield* this.runChatStream(resumed, toolCtx, runCtx);
          return;
        }
      }

      if (event.type === "tool-call-pending") {
        const toolCall = readToolCall(event.message, event.idx);
        const toolSource = resolveToolSource(
          toolCall?.toolName ?? null,
          toolCtx.userToolNames,
          toolCtx.adapterToolNames
        );

        if (toolSource === "adapter" && toolCall) {
          // System tools execute server-side but must be approved in the
          // UI first (unless already always-allowed). Everything else
          // adapter-served (web-search, image-gen, host adapter) runs
          // silently in-engine as before.
          const needsApproval =
            toolCtx.systemToolNames.has(toolCall.toolName) && !event.autoAllow;

          if (!needsApproval) {
            const resumed = executeAdapterTool(
              this.deps.storage,
              this.deps.toolsAdapter,
              event,
              runCtx
            );
            yield* this.runChatStream(resumed, toolCtx, runCtx);
            return;
          }

          // Surface the pending call to the consumer flagged as
          // server-executed: it shows the approval dialog and resumes via
          // approveToolCall (no result) — the engine runs the tool.
          yield { ...event, serverExecuted: true };
          continue;
        }

        if (toolSource === "unknown" && toolCall) {
          // The model asked for a tool that isn't offered this turn.
          // Resolve it with a "not available" result and resume so the
          // model recovers on the same turn — never surface it for
          // approval (dispatching a phantom tool throws and hangs).
          const resumed = resumeChat(
            {
              storage: this.deps.storage,
              pagination: runCtx.pagination,
              persistIntervalMs: runCtx.persistIntervalMs,
              defaultToolPermissionMode: runCtx.defaultToolPermissionMode,
              parallelToolCalls: runCtx.parallelToolCalls,
            },
            {
              threadId: event.threadId,
              messageId: event.messageId,
              idx: event.idx,
              message: event.message,
              result: JSON.stringify({
                error: `Tool "${toolCall.toolName}" is not available.`,
              }),
              profile: runCtx.profile,
              profileId: runCtx.profileId,
              isReasoning: runCtx.isReasoning,
              reasoningLevel: runCtx.reasoningLevel,
              signal: runCtx.signal,
              tools: runCtx.tools,
              prompt: runCtx.prompt,
              toolInstructions: runCtx.toolInstructions,
              entityId: runCtx.entityId,
              entityMeta: runCtx.entityMeta,
              fetch: runCtx.fetch,
            }
          );
          yield* this.runChatStream(resumed, toolCtx, runCtx);
          return;
        }
      }
      yield event;
    }
  }

  /**
   * The calls of a paused parallel turn that the engine settles without
   * the consumer: adapter-served tools the permission mode lets run, and
   * tools no list offers, which get the same "not available" result the
   * single-call path feeds back. Calls that need the consumer are left
   * out and surface later, one at a time.
   */
  private async planAdapterBatch(
    event: Extract<ChatEvent, { type: "tool-call-pending" }>,
    toolCtx: ToolContext,
    runCtx: AdapterRunContext
  ): Promise<AdapterBatchItem[]> {
    const pending = await resolvePendingToolCalls(
      this.deps.storage,
      {
        entityId: runCtx.entityId,
        defaultToolPermissionMode: runCtx.defaultToolPermissionMode,
        tools: runCtx.tools,
      },
      event.message
    );
    const batch: AdapterBatchItem[] = [];
    for (const call of pending) {
      if (!call.toolName) continue;
      const source = resolveToolSource(
        call.toolName,
        toolCtx.userToolNames,
        toolCtx.adapterToolNames
      );
      if (source === "adapter") {
        const needsApproval =
          toolCtx.systemToolNames.has(call.toolName) && !call.autoAllow;
        if (!needsApproval) batch.push({ idx: call.idx });
      } else if (source === "unknown") {
        batch.push({
          idx: call.idx,
          result: JSON.stringify({
            error: `Tool "${call.toolName}" is not available.`,
          }),
        });
      }
    }
    return batch;
  }

  async send(input: SendInput): Promise<ThreadMessageLike> {
    const contextScope = input.contextEntityId ?? input.entityId;
    const { profile } = await this.assignments.resolveForAction(
      input.actionType,
      contextScope
    );
    // Hydrate image/file refs into inline data before the provider sees
    // them — mirrors the streaming paths. Without this a Vision/OCR/etc.
    // action would ship the raw ref (or a host URL) instead of base64.
    const actionArgs: ActionArgs = {
      ...input.actionArgs,
      ...this.callerToolsArg(input.actionArgs?.tools),
      profile,
      messages: await resolveAttachmentRefs(
        [input.userMessage],
        this.deps.storage.attachments
      ),
      ...(await this.roundMeta({ entityId: contextScope }, input.actionArgs)),
      fetch: this.pickFetch(profile),
    };

    return input.actionType === ActionType.Chat
      ? drainToFinal(chat(actionArgs))
      : runSync(input.actionType, actionArgs);
  }

  sendCustom(
    input: SendCustomInput
  ): AsyncGenerator<SendMessageResult> | Promise<ThreadMessageLike> {
    const pick = this.pickFetch.bind(this);
    const attachments = this.deps.storage.attachments;
    const resolveProfile = () => this.resolveCustomProfile(input.profileId);
    // No scope of its own on this path — the `actionArgs.entityId` hint is
    // the only place a caller can name the entry (mirrors the host's own
    // `sendCustom` handling).
    const withSource = async (): Promise<SendCustomInput> => ({
      ...input,
      actionArgs: {
        ...input.actionArgs,
        ...this.callerToolsArg(input.actionArgs?.tools),
        ...(await this.roundMeta(
          { entityId: input.actionArgs?.entityId },
          input.actionArgs
        )),
      },
    });
    if (input.isStream) {
      return (async function* () {
        yield* runCustomStream(
          resolveProfile,
          await withSource(),
          pick,
          attachments
        );
      })();
    }
    return withSource().then((resolved) =>
      runCustomOnce(resolveProfile, resolved, pick, attachments)
    );
  }
}
