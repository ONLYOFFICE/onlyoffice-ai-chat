import type { AppendMessage, ThreadMessageLike } from "@assistant-ui/react";
import type { ReadonlyJSONObject } from "assistant-stream/utils";
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  buildFileRefBlock,
  buildImageRefBlock,
} from "../../core/actions/attachment-resolution";
import { toChatError } from "../../core/services";
import {
  carryReplyVersions,
  findReplacedReply,
  hasReplyContent,
} from "../../core/services/ai/reply-versions";
import {
  compactionMetaOf,
  isCompactionMessage,
} from "../../core/actions/compaction/history";
import type { ChatErrorPayload, ChatEvent } from "../../core/services";
import type {
  ContextRoomRef,
  FolderContextRef,
  KnowledgeRoomRef,
} from "../../core/storage";
import {
  closeUnfinishedPrograms,
  isToolCallSettled,
} from "../../core/services/ai/stream";
import {
  normalizeToolResult,
  patchToolCallArgs,
  patchToolCallProgress,
  patchToolCallResult,
  readToolCall,
} from "../../core/services/ai/tool-call";
import {
  createProgressLog,
  type ProgressCallback,
} from "../../shared/tool-progress";
import { type HostCall, useWidgetConfig } from "../../widget-config";
import type { SystemPromptOverride } from "../../core/actions/types";
import { useStores } from "../store/context";
import { useToolsContext } from "../tools/context";
import { diffToolNames } from "../../shared/tools-added";
import useRoundContextEntityId from "./useRoundContextEntityId";
import logger from "../../shared/logger";
import type { TMCPItem } from "../../shared/mcp-item";
import {
  ASK_USER_TOOL,
  ASK_USER_TOOL_DEFINITION,
  askUserCallProblem,
  buildAskUserErrorResult,
  buildAskUserResult,
  isAskUserSkipped,
  isAskUserTool,
  isBuiltinAskUserTool,
  readAskUserQuestionsFromCall,
} from "../../shared/ask-user";
import type { AskUserAnswers } from "../../shared/ask-user";
import {
  messageViewOf,
  selectPendingQuestion,
} from "../store/pending-question";

type UseMessagesProps = {
  isReady: boolean;
};

// How often streamed deltas reach the message store. The stores are Zustand,
// read through `useSyncExternalStore`, so every `set` renders synchronously
// in a microtask. Applying each delta as it arrived chained the read loop and
// those renders into one microtask run that never yielded: with a long
// reasoning block on screen the editor stopped painting and answering input
// for as long as the model streamed. Deltas are coalesced and applied from a
// timer instead, so the event loop gets a turn between renders.
const STREAM_RENDER_INTERVAL_MS = 50;

// How many malformed `ask_user_question` calls in a row are answered with an
// error and resumed, so the model can ask again. Past it the error is stored
// and the round ends: a model that keeps sending a call the panel cannot
// show would otherwise run paid rounds without end.
const ASK_USER_MAX_RETRIES = 2;

/**
 * Hook that drives the chat lifecycle on the client side.
 *
 * The core {@link AIEngine} stays middleware-free and emits a stream
 * of {@link ChatEvent}s; this hook applies the user-supplied
 * {@link MiddlewareRunner} and {@link CallbacksManager} around that
 * stream:
 *
 * - `beforeSend` runs before `api.ai.sendWithStream`.
 * - `onStreamChunk` runs on every `message-start` / `message-delta`.
 * - `beforeToolCall` runs on `tool-call-pending`. The middleware can
 *   pre-approve, deny, or rewrite arguments; otherwise the dialog
 *   surfaces and the user decides.
 * - `afterToolResult` runs on `tool-call-executed`. The middleware
 *   can rewrite or skip the result, then we call
 *   `api.ai.continueAfterToolCall`.
 * - `beforeDisplay` runs before every `addMessage` / `updateLastMessage`.
 * - `onError` runs on `message-incomplete`.
 *
 * Callbacks (`onStreamStart`, `onStreamDelta`, `onStreamEnd`,
 * `onStreamError`, `onMessageSent`, `onToolCallResult`) are emitted
 * from this hook in lockstep with the events.
 */
/**
 * Pull a user-facing string out of `status.error`. Engine-side errors
 * arrive as {@link ChatErrorPayload}, but the helper stays defensive
 * against stale wire payloads (raw strings, plain Error-likes) so the
 * `onStreamError` callback never surfaces `[object Object]`.
 */
function extractErrorMessage(error: unknown): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const payload = error as Partial<ChatErrorPayload> & { message?: unknown };
    if (typeof payload.message === "string") return payload.message;
    if (typeof payload.code === "string") return payload.code;
  }
  return "";
}

/**
 * Pull the machine-readable {@link ChatErrorPayload.code} off an errored
 * status so `onStreamError` can carry it. Returns `undefined` for
 * un-normalized payloads (a bare string / an object with no `code`), so
 * the field stays absent rather than reporting a bogus `"unknown"`.
 */
function extractErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as Partial<ChatErrorPayload>).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Detect a non-{@link ChatEvent} error envelope on the stream. Server-mode
 * backends can stream `{ type: "error", message: "..." }` on a failed
 * resume/approve instead of a proper `message-incomplete` event. It's not
 * part of the `ChatEvent` union, so it must be recognized explicitly — left
 * unhandled it falls through to the message-chunk path, where `event.message`
 * (a plain string here) is pushed into the store and assistant-ui throws
 * "Unknown message role: undefined". Returns the error text when matched,
 * otherwise `null`.
 */
function readStreamErrorEnvelope(event: unknown): string | null {
  if (
    typeof event !== "object" ||
    event === null ||
    !("type" in event) ||
    event.type !== "error"
  ) {
    return null;
  }
  return "message" in event && typeof event.message === "string"
    ? event.message
    : "";
}

/**
 * The `addedTools` field of an approve: the tools listed after a call
 * that were not listed before it. Empty object when nothing appeared.
 */
function addedToolsOf(
  before: TMCPItem[] | undefined,
  after: TMCPItem[] | undefined
): { addedTools?: string[] } {
  const addedTools = diffToolNames(
    (before ?? []).map((tool) => tool.name),
    (after ?? []).map((tool) => tool.name)
  );
  return addedTools.length > 0 ? { addedTools } : {};
}

/**
 * Key under `metadata.custom` of a user message that is on screen only: its
 * round was stopped before anything was requested, so storage never got it.
 */
const UNSENT_KEY = "unsent";

/** Mark a user message as shown but never stored (see {@link UNSENT_KEY}). */
function markUnsent(message: ThreadMessageLike): ThreadMessageLike {
  return {
    ...message,
    metadata: {
      ...message.metadata,
      custom: { ...message.metadata?.custom, [UNSENT_KEY]: true },
    },
  };
}

/** How many of the shown messages storage holds too. */
function storedCount(messages: readonly ThreadMessageLike[]): number {
  return messages.filter((m) => m.metadata?.custom?.[UNSENT_KEY] !== true)
    .length;
}

/**
 * Content indexes of the `ask_user_question` calls in `message` that still
 * wait for an answer.
 */
function waitingAskUserCalls(message: ThreadMessageLike): number[] {
  if (!Array.isArray(message.content)) return [];
  const waiting: number[] = [];
  message.content.forEach((part, idx) => {
    const call = part as { type?: string; toolName?: string };
    if (
      call?.type === "tool-call" &&
      isAskUserTool(call.toolName) &&
      !isToolCallSettled(part)
    ) {
      waiting.push(idx);
    }
  });
  return waiting;
}

/**
 * The messages a stopped regenerate leaves once the engine's hand-off
 * settles. The engine deletes the replaced reply beside the stream once
 * the new reply has content, and deletes instead the new reply's empty
 * shell when the round stops before its first token (`retireReplacedReply`).
 * Read while a server still runs that delete, storage holds both rows; this
 * drops the one about to go, so the screen shows where storage ends up.
 *
 * An empty new row is read as that shell whether or not the server has
 * marked it cancelled yet. An errored one stays (the engine keeps it, so
 * Retry can throw it away), and so does a complete one: the engine hands
 * the thread over to a reply that ended, empty or not.
 *
 * @param messages - The thread as just read from storage.
 * @param replacedId - Storage id of the reply the round re-rolled.
 */
export function settleRegenerateHandOff(
  messages: ThreadMessageLike[],
  replacedId: string
): ThreadMessageLike[] {
  const at = messages.findIndex((m) => m.id === replacedId);
  if (at < 0) return messages;
  const next = messages.slice(at + 1).find((m) => !isCompactionMessage(m));
  if (!next || next.role !== "assistant") return messages;
  const status = next.status as { type?: string; reason?: string } | undefined;
  const isErrored = status?.type === "incomplete" && status.reason === "error";
  const isComplete = status?.type === "complete";
  const isStoppedShell = !isErrored && !isComplete && !hasReplyContent(next);
  const goingId = isStoppedShell ? next.id : replacedId;
  return messages.filter((m) => m.id !== goingId);
}

const useMessages = ({ isReady }: UseMessagesProps) => {
  const {
    useMessageStore,
    useThreadsStore,
    useServersStore,
    useAttachmentsStore,
    useProfilesStore,
    useCloudsStore,
    api,
    callbacksManager,
    middlewareRunner,
    selectCurrentChatProfile,
  } = useStores();

  const setIsStreamRunning = useMessageStore((s) => s.setIsStreamRunning);
  const setIsRequestRunning = useMessageStore((s) => s.setIsRequestRunning);
  const setIsToolPending = useMessageStore((s) => s.setIsToolPending);
  const setAbortController = useMessageStore((s) => s.setAbortController);
  const addMessage = useMessageStore((s) => s.addMessage);
  const reconcileMessage = useMessageStore((s) => s.reconcileMessage);
  const updateLastMessage = useMessageStore((s) => s.updateLastMessage);
  const truncateMessagesAfter = useMessageStore((s) => s.truncateMessagesAfter);
  const openRound = useMessageStore((s) => s.openRound);
  const closeRound = useMessageStore((s) => s.closeRound);
  const reloadMessages = useMessageStore((s) => s.reloadMessages);
  const fetchPrevMessages = useMessageStore((s) => s.fetchPrevMessages);
  const claimThreadId = useMessageStore((s) => s.claimThreadId);
  const threadId = useThreadsStore((s) => s.threadId);
  const insertThread = useThreadsStore((s) => s.insertThread);
  const insertNewMessageToThread = useThreadsStore(
    (s) => s.insertNewMessageToThread
  );
  const setManageToolData = useServersStore((s) => s.setManageToolData);
  const setIsApprovingTool = useServersStore((s) => s.setIsApprovingTool);
  // Resume paths read the live aggregator, not the store's `tools`: that
  // snapshot is rebuilt through API round trips after a `list_changed`, so
  // the turn right after a call that changed the catalog would still be
  // built from the old list. The engine applies the disabled map itself.
  const currentTools = useCallback(async () => {
    const t = await useServersStore
      .getState()
      .getUserTools({ waitForServers: false });
    return t.length > 0 ? t : undefined;
  }, [useServersStore]);
  // Same reason as `currentTools`: an MCP server may have (re)connected
  // since the last render, and its notes belong to the round being resumed.
  const currentToolInstructions = useCallback(() => {
    const map = useServersStore.getState().getToolInstructions();
    return Object.keys(map).length > 0 ? map : undefined;
  }, [useServersStore]);
  // Signal for a resume that runs inside the original stream (a tool the
  // widget runs on its own, an error answer to a question it cannot show):
  // it reuses the round's live controller, so Stop aborts the continuation
  // too. Arms a fresh one when the store holds none.
  const ensureAbortSignal = useCallback((): AbortSignal => {
    const existing = useMessageStore.getState()._abortController;
    if (existing && !existing.signal.aborted) return existing.signal;
    const controller = new AbortController();
    setAbortController(controller);
    return controller.signal;
  }, [useMessageStore, setAbortController]);
  // Signal for a resume the user starts: the tool dialog's approve / deny
  // and an answer in the question panel. It always gets a controller of its
  // own. The round it continues may still be draining its tail (a new
  // thread's `thread-title`) with its controller in the store, and sharing
  // that controller let the tail's release clear it and the busy flags in
  // the middle of this round: Stop disappeared and the composer unlocked.
  const armRoundSignal = useCallback((): AbortSignal => {
    const controller = new AbortController();
    setAbortController(controller);
    return controller.signal;
  }, [setAbortController]);
  const attachmentFiles = useAttachmentsStore((s) => s.attachmentFiles);
  const clearAttachmentFiles = useAttachmentsStore(
    (s) => s.clearAttachmentFiles
  );
  const attachmentImages = useAttachmentsStore((s) => s.attachmentImages);
  const clearAttachmentImages = useAttachmentsStore(
    (s) => s.clearAttachmentImages
  );
  const currentProfile = useProfilesStore(selectCurrentChatProfile);
  const extendedThinking = useProfilesStore((s) => s.extendedThinking);
  const reasoningLevel = useProfilesStore((s) => s.reasoningLevel);
  const { servers } = useToolsContext();
  const {
    entityId,
    systemPrompt,
    onToolCallApproveResult,
    toolProgress,
    disableAskUserTool,
    interceptSend,
  } = useWidgetConfig();
  const setPendingQuestion = useServersStore((s) => s.setPendingQuestion);
  // A new round, typed or regenerated, supersedes an unanswered question of
  // its own thread: the engine drops the unresolved call from the history
  // it sends. A question another thread waits on stays.
  const dropPendingQuestion = useCallback(
    (roundThreadId: string) => {
      const pending = useServersStore.getState().pendingQuestion;
      if (pending && pending.threadId === roundThreadId) {
        setPendingQuestion(undefined);
      }
    },
    [useServersStore, setPendingQuestion]
  );
  // The clarifying-question tool rides along with the round's own tools: the
  // engine treats it as a caller-supplied tool and pauses on its call like
  // any other, so it works for every provider without engine support.
  const withAskUserTool = useCallback(
    (tools: TMCPItem[] | undefined): TMCPItem[] | undefined => {
      if (disableAskUserTool) return tools;
      const list = tools ?? [];
      if (list.some(isBuiltinAskUserTool)) return list;
      return [...list, ASK_USER_TOOL_DEFINITION];
    },
    [disableAskUserTool]
  );
  const selectedContextFolders = useCloudsStore(
    (s) => s.selectedContextFolders
  );
  const selectedKnowledgeFolders = useCloudsStore(
    (s) => s.selectedKnowledgeFolders
  );
  const selectedFolderContexts = useCloudsStore(
    (s) => s.selectedFolderContexts
  );
  const roomSkills = useCloudsStore((s) => s.roomSkills);
  const disabledSkillIds = useCloudsStore((s) => s.disabledSkillIds);
  // The round's context scope - a connected folder or room where the host
  // lets it scope rounds, otherwise the configured one (see the hook).
  const contextEntityId = useRoundContextEntityId();
  // The connected rooms, as the engine wants them: each reference plus the
  // skills the round may use from it — the lists the store read when the
  // rooms were picked, minus the switched-off ones. The engine builds the
  // merged index and the `read_skill` tool from this, with no read of its
  // own. `undefined` while no room is connected — the field then stays out
  // of `actionArgs`.
  const contextRooms = useMemo<ContextRoomRef[] | undefined>(
    () =>
      selectedContextFolders.length > 0
        ? selectedContextFolders.map((item) => ({
            cloud: item.cloud,
            id: item.room.id,
            skills: roomSkills
              .filter(
                (skill) =>
                  skill.cloud === item.cloud &&
                  skill.roomId === item.room.id &&
                  !disabledSkillIds.includes(skill.id)
              )
              .map(({ id, name, description }) => ({ id, name, description })),
          }))
        : undefined,
    [selectedContextFolders, roomSkills, disabledSkillIds]
  );
  // The connected knowledge bases, as the host wants them: references only.
  // `undefined` while none is connected — the field then stays out of
  // `actionArgs`.
  const knowledgeRooms = useMemo<KnowledgeRoomRef[] | undefined>(
    () =>
      selectedKnowledgeFolders.length > 0
        ? selectedKnowledgeFolders.map((item) => ({
            cloud: item.cloud,
            id: item.room.id,
          }))
        : undefined,
    [selectedKnowledgeFolders]
  );
  // The connected context folders, the same way: the references only. The
  // first also rides alone, for a host that reads a single folder.
  const folderContexts = useMemo<FolderContextRef[] | undefined>(
    () =>
      selectedFolderContexts.length > 0
        ? selectedFolderContexts.map((item) => ({
            cloud: item.cloud,
            id: item.room.id,
          }))
        : undefined,
    [selectedFolderContexts]
  );
  const folderContext = folderContexts?.[0];

  // Fields every request that *resumes the same thread* must carry — tool
  // approve/deny and the in-stream auto-continue paths alike. Critically this
  // includes `profileId`: without it the server falls back to the
  // default-model assignment and the user's model choice is silently lost
  // (the bug this centralisation prevents from recurring). Same `actionArgs`
  // the original `sendWithStream` sent, so the resumed round is identical.
  // `tools` comes from `currentTools()`, awaited by the caller before any
  // stop / orphan gate so no await sits between that gate and the resume.
  const resumeCommon = useCallback(
    // `signal` is set by a resume the user starts (`armRoundSignal`); the
    // in-stream resumes leave it out and share the round's controller.
    (tools: TMCPItem[] | undefined, signal?: AbortSignal) => ({
      entityId,
      contextEntityId,
      profileId: currentProfile?.id,
      actionArgs: {
        isReasoning: extendedThinking,
        reasoningLevel,
        tools: withAskUserTool(tools),
        toolInstructions: currentToolInstructions(),
        prompt: systemPrompt,
        contextRooms,
        knowledgeRooms,
        folderContext,
        folderContexts,
        signal: signal ?? ensureAbortSignal(),
      },
    }),
    [
      entityId,
      contextEntityId,
      currentProfile?.id,
      extendedThinking,
      reasoningLevel,
      withAskUserTool,
      currentToolInstructions,
      systemPrompt,
      contextRooms,
      knowledgeRooms,
      folderContext,
      folderContexts,
      ensureAbortSignal,
    ]
  );

  const threadIdRef = useRef(threadId);

  useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  useEffect(() => {
    if (!isReady) return;
    // Skip the reload when the message store has already been claimed for
    // this threadId by the streaming path — see `claimThreadId`. Otherwise
    // a thread freshly created by the engine would briefly load its just-
    // streamed messages from storage and race with the in-memory list.
    // The claim covers the empty "new chat" id too (`_currentThreadId`
    // starts as a `null` sentinel, so the first mount still fetches):
    // remounting the thread view with the same thread must not wipe
    // composer attachments the user just added.
    const claimedId = useMessageStore.getState()._currentThreadId;
    if (claimedId === threadId) return;
    fetchPrevMessages(threadId);
    clearAttachmentFiles();
    clearAttachmentImages();
  }, [
    threadId,
    isReady,
    fetchPrevMessages,
    clearAttachmentFiles,
    clearAttachmentImages,
    useMessageStore,
  ]);

  const applyMiddlewareDisplay = useCallback(
    async (
      message: ThreadMessageLike,
      isStreaming: boolean
    ): Promise<ThreadMessageLike | null> => {
      if (middlewareRunner.isEmpty) return message;
      const result = await middlewareRunner.runBeforeDisplay({
        message,
        threadId: threadIdRef.current,
        isStreaming,
      });
      if (result.action === "skip") return null;
      if (result.action === "continue" && result.message) return result.message;
      return message;
    },
    [middlewareRunner]
  );

  // Runs a call the widget handles itself, whatever runs it. With
  // `toolProgress` on, `run` gets a callback and the progress reported
  // through it is drawn on the call's pending card; off, it gets none.
  // A notification is dropped once the call has returned (a host tool may
  // still report afterwards, and the snapshot it would draw has no result)
  // and once the message is no longer the list's last one (the user
  // switched threads, or the round was orphaned); the result patch that
  // follows replaces the card and the progress with it.
  const runWithProgress = useCallback(
    async (
      run: (onprogress: ProgressCallback | undefined) => Promise<unknown>,
      message: ThreadMessageLike,
      idx: number,
      isStale?: () => boolean
    ): Promise<unknown> => {
      if (!toolProgress) return run(undefined);
      const log = createProgressLog();
      let settled = false;
      const onprogress: ProgressCallback = (progress) => {
        if (settled || !log.push(progress) || isStale?.()) return;
        const last = useMessageStore.getState().messages.at(-1);
        if (message.id !== undefined && last?.id !== message.id) return;
        updateLastMessage(patchToolCallProgress(message, idx, log.entries()));
      };
      try {
        return await run(onprogress);
      } finally {
        settled = true;
      }
    },
    [toolProgress, updateLastMessage, useMessageStore]
  );

  // Runs a tool of the host or of an MCP server. With progress off the
  // call goes out exactly as before, without options.
  const callToolWithProgress = useCallback(
    (
      serverType: string,
      bareName: string,
      toolArgs: Record<string, unknown>,
      message: ThreadMessageLike,
      idx: number,
      isStale?: () => boolean
    ): Promise<unknown> =>
      runWithProgress(
        (onprogress) =>
          onprogress
            ? servers.callTools(serverType, bareName, toolArgs, { onprogress })
            : servers.callTools(serverType, bareName, toolArgs),
        message,
        idx,
        isStale
      ),
    [servers, runWithProgress]
  );

  const processStream = useCallback(
    async (
      stream: AsyncGenerator<ChatEvent>,
      initialThreadId: string,
      options?: {
        hasAssistantPlaceholder?: boolean;
        /**
         * Watch a server-executed tool call (identified by its index in the
         * paused assistant message) for the result the engine streams back.
         * `cb` fires once, the first time that tool-call part carries a
         * defined `result`, and the stream loop awaits it before consuming
         * further events — letting the tool-confirmation dialog stay open
         * until the host's approve callback settles, then resume.
         */
        watchToolResult?: {
          idx: number;
          cb: (result: unknown) => void | Promise<void>;
        };
        /**
         * Id of a user message already rendered optimistically by `onNew`.
         * When set, the `user-message-stored` event reconciles that bubble
         * in place (keeping this client id) instead of appending a second
         * copy — so the user's turn shows instantly on submit while the
         * storage write (in-process or on a remote core) settles off the
         * critical path.
         */
        optimisticUserMessageId?: string;
        /**
         * Epoch inherited from the round this continuation belongs to.
         * Nested `processStream` calls (tool approve/deny resumes) MUST
         * pass the parent's epoch: capturing a fresh one after the store
         * was re-scoped would make an orphaned round's continuation think
         * it owns the list again and write into the new thread's view.
         */
        epoch?: number;
        /**
         * Malformed `ask_user_question` calls answered with an error right
         * before this continuation, in a row (see `ASK_USER_MAX_RETRIES`).
         * Only that resume passes it on, so any other step resets it.
         */
        askUserRetries?: number;
        /**
         * The call the host answered this round's message with (see
         * `WidgetConfig.interceptSend`): what runs when the engine pauses
         * on the call it was asked to open the reply with.
         */
        hostCall?: HostCall;
        /**
         * The signal of the controller this round armed. Without it the
         * round takes the controller the store holds when it starts, which
         * is another round's when a thread was opened and a message sent
         * there while this one was still being prepared.
         */
        signal?: AbortSignal;
      }
    ) => {
      const watch = options?.watchToolResult;
      let watchFired = false;
      const maybeFireWatch = async (message: ThreadMessageLike) => {
        if (!watch || watchFired) return;
        const content = message.content;
        if (!Array.isArray(content)) return;
        const part = content[watch.idx];
        if (
          part &&
          typeof part === "object" &&
          (part as { type?: string }).type === "tool-call" &&
          (part as { result?: unknown }).result !== undefined
        ) {
          watchFired = true;
          await watch.cb((part as { result?: unknown }).result);
        }
      };
      // `isStreamRunning` covers the whole round; `isRequestRunning` is true
      // only while a chunk is actively flowing. We start with the request
      // flag off so the "Analyzing" indicator surfaces immediately on submit
      // and stays visible until the first chunk lands. Each chunk flips it
      // back on and arms a 300ms idle timer — if no further chunk arrives
      // within that window the indicator may reappear until the next chunk
      // (the chat UI keeps it hidden while the reply's text is being
      // written, so it only fills the gaps between steps).
      // Note: during tool execution the chat UI gates "Analyzing" on
      // `isToolPending`, so we don't need any special handling here.
      //
      // A round handed an epoch the store has already left was orphaned
      // while it was being prepared (a thread opened during the reads of a
      // first send): the list and its busy flags belong to that thread now,
      // so the round arms nothing and is only drained.
      const startsOrphaned =
        options?.epoch !== undefined &&
        useMessageStore.getState()._streamEpoch !== options.epoch;
      if (!startsOrphaned) {
        setIsStreamRunning(true);
        setIsRequestRunning(false);
        // Open until the `finally` below: past Stop, the loop still drains
        // and stamps the stopped message.
        openRound();
      }

      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const markChunk = () => {
        setIsRequestRunning(true);
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idleTimer = null;
          setIsRequestRunning(false);
        }, 300);
      };
      // Hold the request flag without arming the idle timer — used while
      // a tool is executing so the "Analyzing" indicator stays hidden
      // until the model produces the next chunk.
      const holdBusy = () => {
        setIsRequestRunning(true);
        if (idleTimer !== null) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };
      // Release the round's busy state. Fired on the terminal event
      // (message-end / message-incomplete) — everything the engine may
      // still yield after it is out-of-band metadata (`thread-title` for
      // new threads), so the composer must unblock immediately instead of
      // holding the loader hostage to the title request. The loop keeps
      // consuming the stream tail. Guarded so the `finally` of THIS round
      // (which may run after the user already started a new round) never
      // clobbers the newer round's flags.
      let released = false;
      const releaseBusy = () => {
        if (released) return;
        released = true;
        if (idleTimer !== null) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        // The flags and the controller belong to whichever round armed the
        // controller in the store. Another one there means a newer round
        // took over while this one drained its tail — an answer to a
        // question or a dialog approve started meanwhile — and clearing
        // either would drop that round's Stop and unlock the composer
        // under it. No controller left means the round ended or was stopped.
        const current = useMessageStore.getState()._abortController;
        const ownsRound = !current || current.signal === abortSignal;
        // An orphaned round must not touch the busy flags either:
        // `orphanStreams` already reset them at the switch, and a newer
        // round may own them by now.
        if (ownsRound && !isOrphaned()) {
          setIsStreamRunning(false);
          setIsRequestRunning(false);
        }
        if (current && current.signal === abortSignal) {
          setAbortController(undefined);
        }
      };

      let assistantPlaceholderAdded = options?.hasAssistantPlaceholder ?? false;
      let lastDisplayedMessage: ThreadMessageLike | null = null;
      let resolvedThreadId = initialThreadId;
      const resolvedProfileId: string | undefined = currentProfile?.id;
      // The provider behind this round, reported with an error so the host
      // can tell its own billing (the DocSpace gateway) from a provider's.
      const resolvedProviderType = currentProfile?.providerType;
      // The signal driving THIS round, captured up front: `stopMessage()`
      // clears `_abortController` from the store right after aborting, so
      // reading it lazily inside the loop would miss the abort.
      const abortSignal =
        options?.signal ?? useMessageStore.getState()._abortController?.signal;
      // Epoch captured at round start (or inherited from the parent round
      // for continuations). `orphanStreams` (thread switch, host re-scope
      // via `onSwitchToNewThread`, `fetchPrevMessages`) bumps it, telling
      // this round the message list no longer belongs to it: keep
      // draining the stream — the engine must finish and persist the
      // round — but stop touching the display store, or the round's tail
      // would surface as an orphaned assistant message inside the newly
      // shown (e.g. empty) chat.
      const streamEpoch =
        options?.epoch ?? useMessageStore.getState()._streamEpoch;
      const isOrphaned = () =>
        useMessageStore.getState()._streamEpoch !== streamEpoch;

      // The newest `message-delta` not yet applied to the store. Only the
      // latest one matters — each carries the whole message so far.
      let pendingDisplay: ThreadMessageLike | null = null;
      let pendingTimer: ReturnType<typeof setTimeout> | null = null;
      const flushPendingDisplay = () => {
        if (pendingTimer !== null) {
          clearTimeout(pendingTimer);
          pendingTimer = null;
        }
        const pending = pendingDisplay;
        pendingDisplay = null;
        // An orphaned round must not touch the list it no longer owns.
        if (pending && !isOrphaned()) updateLastMessage(pending);
      };
      const queueDisplay = (message: ThreadMessageLike) => {
        pendingDisplay = message;
        pendingTimer ??= setTimeout(
          flushPendingDisplay,
          STREAM_RENDER_INTERVAL_MS
        );
      };

      try {
        for await (const event of stream) {
          // Anything but a plain delta may read or replace the last message,
          // so the queued delta lands first and ordering stays as streamed.
          if (event.type !== "message-delta") flushPendingDisplay();
          // Stop pressed. The transport is being torn down underneath us
          // (fetch abort in server-API mode, provider abort in engine
          // mode), but events already decoded may still be in flight —
          // drop them and finalize as "stopped" below instead of letting
          // the message keep growing.
          if (abortSignal?.aborted) break;
          // The active thread changed underneath this round (scope
          // switch, thread switch, explicit new chat). Release the busy
          // state early and keep consuming silently: every event —
          // display chunks, `thread-title` (its claim/insert would hijack
          // the new scope's thread list), `user-message-stored` — belongs
          // to a thread the user is no longer looking at.
          if (isOrphaned()) {
            releaseBusy();
            // The host's call is the one thing an orphaned round still
            // does: nothing else would ever run it, and its card would be
            // left as interrupted with no error. Its result is stored; the
            // closing reply is not asked for, as for a thread left while
            // the call ran.
            if (event.type === "tool-call-pending" && event.hostCall) {
              const toolCall = readToolCall(event.message, event.idx);
              if (toolCall) await runHostCall(event, toolCall);
            }
            continue;
          }
          // A malformed / out-of-contract event (e.g. a server `{ type:
          // "error", message }` envelope) must never reach the message-chunk
          // path below — otherwise its `message` (a plain string) is pushed
          // into the store as a message and assistant-ui throws
          // "Unknown message role: undefined". Surface it as a stream error
          // and drop the event.
          const streamError = readStreamErrorEnvelope(event);
          if (streamError !== null) {
            // Surface the failure with the same `incomplete` / `reason: "error"`
            // status a real `message-incomplete` event carries, so the UI
            // renders its error block instead of leaving a tool call spinning
            // forever.
            // Normalize through `toChatError` rather than hardcoding
            // `code: "unknown"`: this envelope is exactly the transport
            // that drops the HTTP status, so the message-based
            // classification is the only thing that can type it.
            // Wrapped in an `Error` on purpose: `toChatError` short-circuits
            // a bare string to `code: "unknown"`, while the `Error` path runs
            // the message-based classification this envelope depends on.
            const errorPayload = toChatError(new Error(streamError));
            const errorStatus = {
              type: "incomplete" as const,
              reason: "error" as const,
              // Explicit fields, not a spread: `ChatErrorPayload`'s open index
              // signature is not assignable to assistant-ui's
              // `ReadonlyJSONValue`.
              error: { code: errorPayload.code, message: errorPayload.message },
            };
            // Attach the error to the in-flight assistant turn — spread the
            // *stored* last message so its `id` / `createdAt` / content are
            // preserved and it stays in place. Building a bare
            // `{ role, content }` would drop those fields and assistant-ui
            // sorts the (createdAt-less) message to the top of the thread.
            const stored = useMessageStore.getState().messages;
            const lastStored = stored[stored.length - 1];
            let erroredMessage: ThreadMessageLike;
            if (assistantPlaceholderAdded && lastStored?.role === "assistant") {
              erroredMessage = { ...lastStored, status: errorStatus };
            } else {
              erroredMessage = {
                role: "assistant",
                content: [],
                createdAt: new Date(),
                status: errorStatus,
              };
            }
            const display = await applyMiddlewareDisplay(erroredMessage, false);
            if (display) {
              if (!assistantPlaceholderAdded) {
                addMessage(display);
                assistantPlaceholderAdded = true;
              } else {
                updateLastMessage(display);
              }
              lastDisplayedMessage = display;
            }
            callbacksManager.emit("onStreamError", {
              threadId: resolvedThreadId,
              messageUID: "",
              error: {
                reason: "error",
                message: streamError,
                code: errorPayload.code,
              },
              providerType: resolvedProviderType,
            });
            continue;
          }

          if (event.type === "thread-title") {
            if (event.threadId !== resolvedThreadId) {
              resolvedThreadId = event.threadId;
            }
            // Claim before insertThread sets `threadId`, so the useEffect
            // that reacts to threadId changes sees the claim and skips the
            // refetch — the in-memory messages already reflect this thread.
            claimThreadId(event.threadId);
            await insertThread(event.threadId, event.title, {
              profileId: event.profileId ?? resolvedProfileId,
            });
            continue;
          }

          if (event.type === "user-message-stored") {
            const optimisticId = options?.optimisticUserMessageId;
            if (optimisticId) {
              // The bubble is already on screen (added optimistically in
              // `onNew`). Merge the storage-authoritative fields but KEEP
              // the client id: assistant-ui keys its MessageRepository on
              // `id`, so swapping in the server id would orphan the
              // optimistic node and fork a phantom branch. The server
              // message id isn't needed downstream anyway — reads,
              // regenerate, and truncation all run off the runtime id /
              // array position, never the storage id. This also makes the
              // flow identical whether core is in-process or on a remote
              // Express host that assigns its own ids.
              reconcileMessage(optimisticId, {
                ...event.message,
                id: optimisticId,
              });
            } else {
              // No optimistic placeholder (e.g. resume paths) — append
              // with the storage-authoritative `id` and `createdAt`. Giving
              // it a real id keeps assistant-ui off the index-based
              // fallback that would otherwise produce phantom branches.
              addMessage(event.message);
            }
            continue;
          }

          if (event.type === "context-compacted") {
            // The summary is stored after the user message of the round, so
            // appending keeps the list in storage order; `UserMessage` draws
            // it as a divider.
            addMessage(event.message);
            callbacksManager.emit("onContextCompacted", {
              threadId: resolvedThreadId,
              messageUID: event.messageId,
              message: event.message,
            });
            continue;
          }

          if (event.type === "tool-call-pending") {
            setIsToolPending(true);
            holdBusy();
            await handleToolCallPending(event);
            // Don't return — the engine may still yield `thread-title`
            // for new threads after the stream pauses on a tool call.
            // Bailing out here loses the auto-generated title.
            continue;
          }

          if (event.type === "message-incomplete") {
            markChunk();
            if (!middlewareRunner.isEmpty) {
              const status = event.message.status as
                { reason?: string; error?: unknown; type?: string } | undefined;
              await middlewareRunner.runOnError({
                error: status?.error,
                type: "provider",
                threadId: resolvedThreadId,
                messageUID: "",
              });
            }
            const display = await applyMiddlewareDisplay(event.message, false);
            if (display) {
              if (!assistantPlaceholderAdded) {
                addMessage(display);
                assistantPlaceholderAdded = true;
              } else {
                updateLastMessage(display);
              }
              lastDisplayedMessage = display;
            }
            const status = event.message.status as
              { reason?: string; error?: unknown } | undefined;
            callbacksManager.emit("onStreamError", {
              threadId: resolvedThreadId,
              messageUID: "",
              error: {
                reason: status?.reason ?? "unknown",
                message: extractErrorMessage(status?.error),
                code: extractErrorCode(status?.error),
              },
              providerType: resolvedProviderType,
            });
            // Terminal for the round — unblock the composer; the loop
            // keeps draining the tail (`thread-title`) in the background.
            releaseBusy();
            continue;
          }

          // message-start | message-delta | message-end
          markChunk();
          const isTerminal = event.type === "message-end";

          let chunk = event.message;
          if (
            !middlewareRunner.isEmpty &&
            (event.type === "message-start" || event.type === "message-delta")
          ) {
            const result = await middlewareRunner.runOnStreamChunk({
              chunk,
              threadId: resolvedThreadId,
              messageUID: event.messageId,
              isFirst: event.type === "message-start",
            });
            if (result.action === "skip") continue;
            if (result.action === "continue" && result.chunk) {
              chunk = result.chunk;
            }
          }

          // Surface the server-executed tool result to the watcher as soon
          // as the engine streams it back, before the chunk is rendered.
          await maybeFireWatch(chunk);

          let display = await applyMiddlewareDisplay(chunk, !isTerminal);
          if (!display) continue;
          // Deltas arrive without a regenerated reply's earlier versions;
          // keep the ones already on screen so a Stop stamped on a delta
          // leaves the picker in place. A resume round's first event is a
          // delta, so the store's copy stands in until one is displayed.
          if (event.type === "message-delta") {
            const shownList = useMessageStore.getState().messages;
            display = carryReplyVersions(
              lastDisplayedMessage ?? shownList[shownList.length - 1],
              display
            );
          }
          lastDisplayedMessage = display;

          if (!assistantPlaceholderAdded) {
            addMessage(display);
            assistantPlaceholderAdded = true;
            callbacksManager.emit("onStreamStart", {
              threadId: resolvedThreadId,
              messageUID: event.messageId,
            });
          } else {
            if (event.type === "message-delta") {
              queueDisplay(display);
            } else {
              updateLastMessage(display);
            }
            callbacksManager.emit("onStreamDelta", {
              threadId: resolvedThreadId,
              messageUID: event.messageId,
              message: display,
            });
          }

          if (isTerminal) {
            callbacksManager.emit("onStreamEnd", {
              threadId: resolvedThreadId,
              messageUID: event.messageId,
              message: display,
            });
            // The reply is complete — release the busy state now. The
            // engine may still yield a trailing `thread-title` for new
            // threads; the loop below keeps reading it without keeping
            // the composer locked.
            releaseBusy();
          }
        }

        flushPendingDisplay();

        // Stream ended on a Stop press: in server-API mode the aborted
        // fetch ends the iteration without a terminal event (in engine
        // mode the provider usually yields `message-incomplete` /
        // `cancelled` first). Stamp the partial message as user-cancelled
        // — not an error — unless a terminal status already arrived.
        // Never on an orphaned round: the list holds another thread now,
        // and `updateLastMessage` on it would append a stray message.
        if (
          !isOrphaned() &&
          abortSignal?.aborted &&
          lastDisplayedMessage &&
          lastDisplayedMessage.status?.type !== "incomplete"
        ) {
          lastDisplayedMessage = closeUnfinishedPrograms({
            ...lastDisplayedMessage,
            status: { type: "incomplete", reason: "cancelled" },
          } as ThreadMessageLike);
          updateLastMessage(lastDisplayedMessage);
        }

        if (lastDisplayedMessage?.status?.type === "incomplete") {
          const status = lastDisplayedMessage.status as
            { reason?: string; error?: unknown } | undefined;
          callbacksManager.emit("onStreamError", {
            threadId: resolvedThreadId,
            messageUID: "",
            error: {
              reason: status?.reason ?? "unknown",
              message: extractErrorMessage(status?.error),
              code: extractErrorCode(status?.error),
            },
            providerType: resolvedProviderType,
          });
        }
      } finally {
        // Also covers a loop that threw: no delta is left queued.
        flushPendingDisplay();
        // No-op when the terminal event already released this round; the
        // guard also keeps a late-finishing tail (title still generating
        // while the user started a new round) from clobbering the newer
        // round's flags.
        releaseBusy();
        if (!startsOrphaned) closeRound(streamEpoch);
      }

      // ---- nested helpers ----

      async function handleToolCallPending(
        event: Extract<ChatEvent, { type: "tool-call-pending" }>
      ) {
        const display = await applyMiddlewareDisplay(event.message, false);
        if (display) {
          if (!assistantPlaceholderAdded) {
            addMessage(display);
            assistantPlaceholderAdded = true;
          } else {
            updateLastMessage(display);
          }
        }

        const toolCall = readToolCall(event.message, event.idx);
        if (!toolCall) return;

        // The host's own call: no tool list names it, so there is no
        // server to resolve, no tool middleware and nothing to approve.
        if (event.hostCall) {
          await runHostCall(event, toolCall);
          return;
        }

        // A clarifying question is not a tool to run: no middleware, no
        // approval dialog, no auto-allow — the round stays paused until the
        // user answers the question panel (`answerQuestion`). An orphaned
        // round's thread is off screen; it stays paused in storage, and
        // `selectPendingQuestion` finds it there when the thread is opened.
        if (isAskUserTool(toolCall.toolName)) {
          // Nothing runs while the question waits, and the composer unlocks once
          // the paused stream drains — keeping the flag set would hide
          // "Analyzing" on whatever round the user starts next.
          setIsToolPending(false);
          const questions = readAskUserQuestionsFromCall(
            toolCall.args,
            toolCall.argsText
          );
          const problem = askUserCallProblem(questions);
          if (problem || !questions) {
            await rejectAskUserCall(
              event,
              problem ?? "The call carried no question."
            );
            return;
          }
          if (isOrphaned()) return;
          setPendingQuestion({
            threadId: event.threadId,
            message: event.message,
            idx: event.idx,
            messageId: event.messageId,
            toolCallId:
              toolCall.toolCallId ?? `${event.messageId}:${event.idx}`,
            questions,
          });
          return;
        }

        // System tools run on the server: the consumer only approves /
        // denies, never executes locally (no MCP connection in the browser).
        const isServerExecuted = Boolean(event.serverExecuted);

        let toolArgs = (toolCall.args ?? {}) as Record<string, unknown>;
        // Set only when the middleware rewrote the arguments; sent back with
        // the approve so the engine runs and stores the call with them.
        let rewrittenArgs: ReadonlyJSONObject | undefined;

        if (!middlewareRunner.isEmpty) {
          const mw = await middlewareRunner.runBeforeToolCall({
            toolName: toolCall.toolName,
            toolArgs,
            toolSource: servers.getServerType(toolCall.toolName),
            threadId: event.threadId,
            messageUID: event.messageId,
          });
          if (mw.action === "approve") {
            if (isServerExecuted) await approveServerExecuted(event);
            else await dispatchAndApprove(event, toolCall.toolName, toolArgs);
            return;
          }
          if (mw.action === "deny") {
            setIsToolPending(false);
            const tools = await currentTools();
            const next = api.ai.denyToolCall({
              threadId: event.threadId,
              messageId: event.messageId,
              idx: event.idx,
              ...resumeCommon(tools),
            });
            await processStream(next, resolvedThreadId, {
              hasAssistantPlaceholder: true,
              epoch: streamEpoch,
            });
            return;
          }
          if (mw.action === "continue" && mw.args) {
            toolArgs = mw.args;
            rewrittenArgs = mw.args as ReadonlyJSONObject;
          }
        }

        const dialogMessage = rewrittenArgs
          ? patchToolCallArgs(event.message, event.idx, rewrittenArgs)
          : event.message;

        if (event.autoAllow) {
          if (isServerExecuted) {
            await approveServerExecuted(event, rewrittenArgs);
          } else {
            await dispatchAndApprove(
              event,
              toolCall.toolName,
              toolArgs,
              rewrittenArgs
            );
          }
          return;
        }

        // Surface the dialog to the user. Approve / deny will arrive
        // via `approveToolCall` / `denyToolCall` below. Not for a round
        // that got orphaned while middleware ran — its thread is no
        // longer on screen; the round stays paused in storage instead.
        if (isOrphaned()) return;
        setManageToolData({
          threadId: event.threadId,
          message: dialogMessage,
          idx: event.idx,
          messageId: event.messageId,
          ...(isServerExecuted ? { serverExecuted: true } : {}),
          ...(rewrittenArgs ? { args: rewrittenArgs } : {}),
        });
      }

      // Run the call the host answered the message with, then ask the
      // model for the closing reply in a bare round. A call that threw ends
      // the round with an error, a stopped one with its result stored;
      // neither asks the model.
      async function runHostCall(
        event: Extract<ChatEvent, { type: "tool-call-pending" }>,
        toolCall: NonNullable<ReturnType<typeof readToolCall>>
      ) {
        const call = options?.hostCall;
        const args = (toolCall.args ?? {}) as Record<string, unknown>;
        const signal = abortSignal ?? ensureAbortSignal();
        // The snapshot of the reply before the call: whatever ends the
        // round from here on shows the call's result, not that snapshot.
        lastDisplayedMessage = null;
        // Whether the list still ends with this call's message. A call
        // that outlives Stop may return under a newer round of the same
        // thread, whose message is the last one by then.
        const showsCall = () => {
          if (isOrphaned()) return false;
          const last = useMessageStore.getState().messages.at(-1);
          return (
            last?.id === undefined ||
            event.message.id === undefined ||
            last.id === event.message.id
          );
        };

        let result: unknown;
        let hasRun = false;
        let failure: string | undefined;
        let prompt: SystemPromptOverride | undefined;
        try {
          if (!call) throw new Error("The call has nothing to run it.");
          result = await runWithProgress(
            (onprogress) =>
              call.run(args, {
                signal,
                onProgress: onprogress ?? (() => undefined),
                servers,
                api,
              }),
            event.message,
            event.idx,
            isOrphaned
          );
          hasRun = true;
          if (!signal.aborted) prompt = call.summarize(result);
        } catch (err) {
          if (signal.aborted) {
            if (!hasRun) result = { cancelled: true };
          } else {
            failure = err instanceof Error ? err.message : String(err);
            logger.error("[interceptSend] the host call failed:", err);
            if (!hasRun) result = { error: failure };
          }
        }

        callbacksManager.emit("onToolCallResult", {
          threadId: event.threadId,
          toolName: toolCall.toolName,
          result,
        });
        // An orphaned round owns no flag: another round may hold this one.
        if (!isOrphaned()) setTimeout(() => setIsToolPending(false), 300);

        const isStopped =
          !useMessageStore.getState().isStreamRunning || isOrphaned();
        if (failure !== undefined || isStopped || !prompt) {
          // Nothing resumes the round, so the result is stored here, as
          // the string `resumeChat` would have stored.
          const settled = patchToolCallResult(
            event.message,
            event.idx,
            normalizeToolResult(result)
          );
          const error =
            failure !== undefined && !isStopped
              ? toChatError(new Error(failure))
              : undefined;
          const final: ThreadMessageLike = error
            ? {
                ...settled,
                status: {
                  type: "incomplete",
                  reason: "error",
                  error: { code: error.code, message: error.message },
                },
              }
            : signal.aborted
              ? // Stored as stopped too, so a reload shows what the
                // screen showed.
                {
                  ...settled,
                  status: { type: "incomplete", reason: "cancelled" },
                }
              : settled;
          if (showsCall()) {
            updateLastMessage(final);
            // Picked up after the loop: a failed round reports
            // `onStreamError`, a stopped one is stamped as stopped.
            lastDisplayedMessage = final;
          }
          try {
            await api.threads.updateMessage(event.messageId, final);
          } catch (err) {
            logger.error("Failed to persist a host call result:", err);
          }
          if (error) releaseBusy();
          return;
        }

        if (showsCall()) {
          updateLastMessage(
            patchToolCallResult(event.message, event.idx, result)
          );
        }
        const next = api.ai.approveToolCall({
          threadId: event.threadId,
          messageId: event.messageId,
          idx: event.idx,
          result,
          bare: true,
          entityId,
          contextEntityId,
          profileId: currentProfile?.id,
          actionArgs: { prompt, signal },
        });
        await processStream(next, event.threadId, {
          hasAssistantPlaceholder: true,
          epoch: streamEpoch,
        });
      }

      // Close the programs of a round that ends here with nothing left to
      // resume it. A program left without a result would be stored as
      // running: sent back as running on a later turn, and spinning in
      // its card after a reload. A message without one is left alone.
      async function closeProgramsOf(
        message: ThreadMessageLike,
        messageId: string
      ) {
        const closed = closeUnfinishedPrograms(message);
        if (closed === message) return;
        if (!isOrphaned()) updateLastMessage(closed);
        try {
          await api.threads.updateMessage(messageId, closed);
        } catch (err) {
          logger.error("Failed to persist a closed program:", err);
        }
      }

      // Answer an `ask_user_question` call the panel cannot show with an
      // error result and resume, so the model can correct the call instead
      // of leaving the round paused on something the user never sees.
      async function rejectAskUserCall(
        event: Extract<ChatEvent, { type: "tool-call-pending" }>,
        problem: string
      ) {
        const result = buildAskUserErrorResult(problem);
        const patched = patchToolCallResult(event.message, event.idx, result);
        if (!isOrphaned()) updateLastMessage(patched);
        const retries = (options?.askUserRetries ?? 0) + 1;
        // Read before the stop gate, as the other in-stream resumes do.
        const tools = await currentTools();
        // After Stop, once the round is orphaned, or once the model has had
        // its retries, nothing resumes. The result is still stored so the
        // call does not wait forever, as the string `resumeChat` would have
        // stored.
        if (
          !useMessageStore.getState().isStreamRunning ||
          isOrphaned() ||
          retries > ASK_USER_MAX_RETRIES
        ) {
          if (!isOrphaned()) {
            updateLastMessage(closeUnfinishedPrograms(patched));
          }
          try {
            await api.threads.updateMessage(
              event.messageId,
              closeUnfinishedPrograms(
                patchToolCallResult(
                  event.message,
                  event.idx,
                  normalizeToolResult(result)
                )
              )
            );
          } catch (err) {
            logger.error("Failed to persist ask_user_question error:", err);
          }
          return;
        }
        const next = api.ai.approveToolCall({
          threadId: event.threadId,
          messageId: event.messageId,
          idx: event.idx,
          result,
          ...resumeCommon(tools),
        });
        await processStream(next, event.threadId, {
          hasAssistantPlaceholder: true,
          epoch: streamEpoch,
          askUserRetries: retries,
        });
      }

      // Approve a server-executed (system) tool: no local dispatch — just
      // resume; the engine runs the tool in-process and streams the result.
      // `rewrittenArgs` are the middleware's arguments for the call — the
      // engine reads the call from storage, so they must travel with it.
      async function approveServerExecuted(
        event: Extract<ChatEvent, { type: "tool-call-pending" }>,
        rewrittenArgs?: ReadonlyJSONObject
      ) {
        setIsToolPending(false);
        const tools = await currentTools();
        // No resume after Stop — or after the round was orphaned (the
        // flags were reset by `orphanStreams`, but a newer round may have
        // set them again, so the flag alone can't be trusted).
        if (!useMessageStore.getState().isStreamRunning || isOrphaned()) {
          await closeProgramsOf(event.message, event.messageId);
          return;
        }
        const next = api.ai.approveToolCall({
          threadId: event.threadId,
          messageId: event.messageId,
          idx: event.idx,
          result: undefined,
          ...(rewrittenArgs ? { args: rewrittenArgs } : {}),
          ...resumeCommon(tools),
        });
        await processStream(next, event.threadId, {
          hasAssistantPlaceholder: true,
          epoch: streamEpoch,
        });
      }

      async function dispatchAndApprove(
        event: Extract<ChatEvent, { type: "tool-call-pending" }>,
        toolName: string,
        toolArgs: Record<string, unknown>,
        rewrittenArgs?: ReadonlyJSONObject
      ) {
        const serverType = servers.getServerType(toolName);
        const bareName = servers.toBareName(serverType, toolName);
        // The call as it runs: with the middleware's arguments, so the card
        // and the stored result show what actually ran.
        const message = rewrittenArgs
          ? patchToolCallArgs(event.message, event.idx, rewrittenArgs)
          : event.message;
        // What is listed before the call: a server may list more once
        // it returns, and the round after it is told which ones.
        const listedBefore = await currentTools();
        let result: unknown = await callToolWithProgress(
          serverType,
          bareName,
          toolArgs,
          message,
          event.idx,
          isOrphaned
        );

        if (!middlewareRunner.isEmpty) {
          const mw = await middlewareRunner.runAfterToolResult({
            toolName,
            toolArgs,
            result,
            threadId: event.threadId,
          });
          if (mw.action === "skip") {
            setIsStreamRunning(false);
            setIsRequestRunning(false);
            setIsToolPending(false);
            await closeProgramsOf(message, event.messageId);
            return;
          }
          if (mw.action === "continue" && mw.result !== undefined) {
            result = mw.result;
          }
        }

        callbacksManager.emit("onToolCallResult", {
          threadId: event.threadId,
          toolName,
          result,
        });

        // Patch the result onto the local assistant message so the UI
        // shows the tool-call as completed immediately. The engine
        // mirrors this write to storage inside `resumeChat`. Skipped when
        // the active thread changed while the tool ran — the list no
        // longer ends with this round's message.
        const patched = patchToolCallResult(message, event.idx, result);
        if (!isOrphaned()) updateLastMessage(patched);

        // Tool finished — give the UI a 300ms grace window before we
        // allow the "Analyzing" indicator to surface, so the indicator
        // doesn't flash between the tool spinner and the model's next
        // chunk.
        setTimeout(() => setIsToolPending(false), 300);

        // Read before the stop gate below; `callTools` already waited out
        // the catalog refresh this call may have triggered.
        const tools = await currentTools();

        // If the user pressed stop while the client-side tool was running,
        // don't resume — the original stream was already torn down. Unlike
        // engine-side tools (which execute inside the signalled request and
        // short-circuit on abort), this resume is a separate stream, so it
        // must be gated explicitly. We still persist the resolved result
        // (e.g. a host-supplied `{ cancelled: true }`) onto the message —
        // `resumeChat` (which normally mirrors it to storage) never runs on
        // this path, so without this the tool-call stays result-less in
        // storage and shows as "running" when the thread is reopened.
        // Orphaned rounds pause the same way (the flag alone can't be
        // trusted: a newer round may have set it again). The result is
        // stored as the string `resumeChat` would have stored: an object
        // would be replayed to the provider as is (Bug 82862), and an
        // empty one would read as still running. A program the call
        // belongs to is over too: nothing resumes it, and left without a
        // result it would be stored as running, be sent back as running
        // on every later turn and spin in its card after a reload.
        if (!useMessageStore.getState().isStreamRunning || isOrphaned()) {
          if (!isOrphaned()) {
            updateLastMessage(closeUnfinishedPrograms(patched));
          }
          try {
            await api.threads.updateMessage(
              event.messageId,
              closeUnfinishedPrograms(
                patchToolCallResult(
                  message,
                  event.idx,
                  normalizeToolResult(result)
                )
              )
            );
          } catch (err) {
            logger.error("Failed to persist cancelled tool result:", err);
          }
          return;
        }

        const next = api.ai.approveToolCall({
          threadId: event.threadId,
          messageId: event.messageId,
          idx: event.idx,
          result,
          ...(rewrittenArgs ? { args: rewrittenArgs } : {}),
          ...addedToolsOf(listedBefore, tools),
          ...resumeCommon(tools),
        });
        await processStream(next, event.threadId, {
          hasAssistantPlaceholder: true,
          epoch: streamEpoch,
        });
      }
    },
    [
      addMessage,
      reconcileMessage,
      updateLastMessage,
      applyMiddlewareDisplay,
      callbacksManager,
      claimThreadId,
      currentProfile,
      insertThread,
      middlewareRunner,
      api,
      servers,
      setIsStreamRunning,
      setIsRequestRunning,
      setIsToolPending,
      setAbortController,
      setManageToolData,
      setPendingQuestion,
      useMessageStore,
      currentTools,
      resumeCommon,
      callToolWithProgress,
      runWithProgress,
      ensureAbortSignal,
      entityId,
      contextEntityId,
      openRound,
      closeRound,
    ]
  );

  const onNew = async (message: AppendMessage) => {
    if (!currentProfile) return;
    // Attachment-only sends carry no text block at all (assistant-ui emits
    // `content: []` rather than a `{type: "text", text: ""}` placeholder) —
    // only reject a genuinely non-text first block, not an empty one.
    const firstBlock = message.content[0];
    if (firstBlock && firstBlock.type !== "text") return;
    dropPendingQuestion(threadId);

    let text = firstBlock?.type === "text" ? firstBlock.text : "";
    const originalFiles = [...attachmentFiles];
    const originalImages = [...attachmentImages];
    let files = originalFiles.length > 0 ? [...originalFiles] : undefined;
    let images = originalImages.length > 0 ? [...originalImages] : undefined;

    if (!middlewareRunner.isEmpty) {
      const result = await middlewareRunner.runBeforeSend({
        text,
        files: files ?? [],
        images: images ?? [],
        threadId,
        profile: currentProfile,
        // Read lazily at send time instead of subscribing to the whole
        // `messages` array (which would re-render this hook's host on every
        // streamed token) — mirrors AssistantActionBar.onDownload.
        existingMessages: useMessageStore.getState().messages,
        resolveAttachment: async (id) => {
          const rec = await api.attachments.get(id);
          if (!rec) return null;
          return {
            title: rec.title,
            kind: rec.kind,
            content: rec.content,
            base64: rec.base64,
            path: rec.path,
            type: rec.type,
          };
        },
      });
      // Block path: leave the draft refs in place (both in zustand and
      // in storage) so the user can edit and retry. Deleting them here
      // would silently lose the upload.
      if (result.action === "block") return;
      if (result.action === "continue") {
        if (result.text !== undefined) text = result.text;
        if (result.files !== undefined)
          files = result.files.length > 0 ? result.files : undefined;
        if (result.images !== undefined)
          images = result.images.length > 0 ? result.images : undefined;
      }
    }

    // Middleware approved — clear the draft store without cascading
    // storage deletes (the refs going into the message will be linked
    // by `AIEngine.sendWithStream` right after persistence). Refs that
    // middleware FILTERED OUT need an explicit storage purge below,
    // since `linkAttachments` only touches what's actually in the
    // message.
    useAttachmentsStore.setState({
      attachmentFiles: [],
      attachmentImages: [],
    });

    const finalIds = new Set<string>();
    files?.forEach((f) => finalIds.add(f.id));
    images?.forEach((i) => finalIds.add(i.id));
    const excludedIds: string[] = [];
    for (const f of originalFiles) {
      if (!finalIds.has(f.id)) excludedIds.push(f.id);
    }
    for (const i of originalImages) {
      if (!finalIds.has(i.id)) excludedIds.push(i.id);
    }
    if (excludedIds.length > 0) {
      // Best-effort — orphaned excluded drafts get reclaimed by future
      // GC if this fails.
      api.attachments.deleteMany(excludedIds).catch(() => undefined);
    }

    // Stable client id so the optimistic bubble and its storage-backed
    // reconciliation (`user-message-stored`) share one runtime identity.
    // `crypto.randomUUID` is unavailable in non-secure contexts, so fall
    // back to a random string — mirrors the attachment store's placeholder
    // id pattern.
    const optimisticUserMessageId =
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const userMessage: ThreadMessageLike = {
      id: optimisticUserMessageId,
      createdAt: new Date(),
      role: "user",
      content: [
        ...(files?.map((f) =>
          buildFileRefBlock({
            id: f.id,
            title: f.title,
            path: f.path,
            type: f.type,
          })
        ) ?? []),
        ...(images?.map((i) =>
          buildImageRefBlock({ id: i.id, title: i.title })
        ) ?? []),
        { type: "text" as const, text },
      ],
    };

    // Render the user's turn immediately — an optimistic bubble carrying a
    // stable client id. Everything that follows (tool refresh, profile
    // resolution, the storage write, a possibly-remote core) happens off
    // this critical path; the matching `user-message-stored` event later
    // reconciles this same message in place via `optimisticUserMessageId`.
    //
    // The round belongs to the list this bubble lands in, so its epoch is
    // read here, before the first await below: the servers, the thinking
    // depth and the tools are read over the network on a first send, and a
    // thread opened meanwhile must find this round orphaned instead of
    // taking its reply.
    const streamEpoch = useMessageStore.getState()._streamEpoch;
    // What the host's `interceptSend` is shown as the conversation so far.
    const history = useMessageStore.getState().messages;
    addMessage(userMessage);

    callbacksManager.emit("onMessageSent", {
      threadId,
      message: userMessage,
      attachments: { files, images },
    });

    // Armed here, before the first await, so Stop already works while the
    // host decides whether it takes the message.
    const controller = new AbortController();
    setAbortController(controller);
    if (interceptSend) {
      // The round is busy from here on: the composer shows Stop.
      setIsStreamRunning(true);
      setIsRequestRunning(false);
    }
    // A step that fails before the round's stream opens would leave that
    // busy state behind with nothing to end it: release it, if it is still
    // this round's, and let the failure through.
    const failBeforeStream = (err: unknown): never => {
      const current = useMessageStore.getState();
      if (interceptSend && current._abortController === controller) {
        setIsStreamRunning(false);
        setIsRequestRunning(false);
        setAbortController(undefined);
      }
      throw err;
    };

    // The round was stopped before anything was requested: the user's
    // bubble stays on screen and is never stored. Marked so, for the
    // positions Regenerate hands the engine count stored messages only.
    const leaveUnsent = () => {
      if (useMessageStore.getState()._streamEpoch !== streamEpoch) return;
      reconcileMessage(optimisticUserMessageId, markUnsent(userMessage));
    };

    // The active thread id is "" for a new chat and set only once a thread
    // exists (created by a round, or opened from the history or through
    // `switchThread`). The history list is read lazily, so presence in
    // `threads` would turn a follow-up into a fork of a new thread.
    const threadExists = threadId !== "";
    const inputThreadId = threadExists ? threadId : undefined;
    if (threadExists) {
      await insertNewMessageToThread({ profileId: currentProfile.id }).catch(
        failBeforeStream
      );
    }

    // The host may answer the message itself. Asked before the servers and
    // the tools are read: a round it takes needs neither.
    if (interceptSend) {
      let intercepted: Awaited<ReturnType<typeof interceptSend>> = null;
      try {
        intercepted = await interceptSend({
          threadId,
          text,
          files: files ?? [],
          images: images ?? [],
          history,
          profileId: currentProfile.id,
          signal: controller.signal,
        });
      } catch (err) {
        // The agent takes the message, as if the host had passed on it.
        if (!controller.signal.aborted) {
          logger.error("[interceptSend] failed, the agent takes over:", err);
        }
      }
      // Stopped while the host was deciding: the round is over (Stop has
      // released the busy state) and nothing is requested.
      if (controller.signal.aborted) {
        leaveUnsent();
        return;
      }

      const roundInput = {
        threadId: inputThreadId,
        userMessage,
        entityId,
        contextEntityId,
        profileId: currentProfile.id,
        bare: true,
      };
      // A host in plain JavaScript may answer with anything.
      const answer =
        intercepted && typeof intercepted === "object" ? intercepted : null;
      const call = answer && "call" in answer ? answer.call : undefined;
      const reply = answer && "reply" in answer ? answer.reply : undefined;
      if (call) {
        // Only what the card shows travels to the engine; the functions
        // stay here and run when the engine pauses on the call.
        const stream = api.ai.sendWithStream({
          ...roundInput,
          seedCall: { title: call.title, args: call.args },
          actionArgs: { signal: controller.signal },
        });
        await processStream(stream, threadId, {
          optimisticUserMessageId,
          epoch: streamEpoch,
          hostCall: call,
          signal: controller.signal,
        });
        return;
      }
      if (reply) {
        const stream = api.ai.sendWithStream({
          ...roundInput,
          actionArgs: { prompt: reply, signal: controller.signal },
        });
        await processStream(stream, threadId, {
          optimisticUserMessageId,
          epoch: streamEpoch,
          signal: controller.signal,
        });
        return;
      }
    }

    // The chat starts on the assignments read alone, so the servers, the
    // disabled map and the thinking depth are read here, once, before the
    // first round (later rounds find them loaded). Then the tool list is
    // built locally: the render-time `tools` snapshot can be stale (an MCP
    // server that connected since the last commit), and `getUserTools()`
    // reads the live aggregator, waits out any still-connecting MCP server,
    // and leaves the disabled filtering to the engine.
    await Promise.all([
      useServersStore.getState().ensureServers(),
      useProfilesStore.getState().ensureReasoningLevel(),
      // A reply version picked just before this send must reach storage
      // before the engine reads the history the new turn answers.
      useMessageStore.getState().settleReplyVersionWrites(),
    ]).catch(failBeforeStream);
    const freshTools = await useServersStore
      .getState()
      .getUserTools()
      .catch(failBeforeStream);
    const { extendedThinking: isReasoning, reasoningLevel: depth } =
      useProfilesStore.getState();
    // With the hook set, Stop is shown from the moment the message is
    // sent: pressed while the servers and the tools were read, it ends the
    // round here, as it does while the host decides.
    if (interceptSend && controller.signal.aborted) {
      leaveUnsent();
      return;
    }

    const stream = api.ai.sendWithStream({
      threadId: inputThreadId,
      userMessage,
      entityId,
      contextEntityId,
      profileId: currentProfile.id,
      actionArgs: {
        isReasoning,
        reasoningLevel: depth,
        signal: controller.signal,
        tools: withAskUserTool(freshTools.length > 0 ? freshTools : undefined),
        // Read after `getUserTools()`, which waits out the still-connecting
        // servers — before it, a server's notes may not have arrived yet.
        toolInstructions: currentToolInstructions(),
        prompt: systemPrompt,
        contextRooms,
        knowledgeRooms,
        folderContext,
        folderContexts,
      },
    });

    await processStream(stream, threadId, {
      optimisticUserMessageId,
      epoch: streamEpoch,
      signal: controller.signal,
    });
  };

  const approveToolCall = useCallback(
    async (allowAlways: boolean) => {
      const data = useServersStore.getState().manageToolData;

      // When the host wires `onToolCallApproveResult`, the dialog must NOT
      // close on click: it stays open in a pending state until the tool
      // result resolves (from the core stream for server-executed tools, or
      // from the local dispatch otherwise), the callback settles, and only
      // then the dialog dismisses while the stream keeps flowing. Without the
      // callback we preserve the original behavior of closing immediately.
      const waitForResult = Boolean(onToolCallApproveResult);
      // Only dismiss the dialog if it still belongs to the call being
      // approved. While the continuation stream runs, the model may request
      // another tool that needs approval — `handleToolCallPending` puts its
      // dialog into the store, and an unconditional clear here (the tail
      // safety net or a late watch callback) would wipe that pending dialog
      // and leave the second tool stuck with no stream running.
      const closeDialog = () => {
        setIsApprovingTool(false);
        const current = useServersStore.getState().manageToolData;
        if (
          !current ||
          !data ||
          (current.messageId === data.messageId && current.idx === data.idx)
        ) {
          setManageToolData(undefined);
        }
      };

      if (waitForResult) setIsApprovingTool(true);
      else setManageToolData(undefined);

      if (!data) {
        closeDialog();
        return;
      }

      const toolCall = readToolCall(data.message, data.idx);
      if (!toolCall) {
        closeDialog();
        return;
      }

      // System tools: resume without local execution — the engine runs it
      // and streams the result back, which the watcher hands to the callback.
      if (data.serverExecuted) {
        setIsToolPending(false);
        const tools = await currentTools();
        const stream = api.ai.approveToolCall({
          threadId: data.threadId,
          messageId: data.messageId,
          idx: data.idx,
          result: undefined,
          allowAlways,
          ...(data.args ? { args: data.args } : {}),
          ...resumeCommon(tools, armRoundSignal()),
        });
        await processStream(stream, data.threadId, {
          hasAssistantPlaceholder: true,
          ...(waitForResult
            ? {
                watchToolResult: {
                  idx: data.idx,
                  cb: async (result) => {
                    try {
                      await onToolCallApproveResult?.(result, {
                        toolName: toolCall.toolName,
                        toolArgs: (toolCall.args ?? {}) as Record<
                          string,
                          unknown
                        >,
                        callId: toolCall.toolCallId,
                        threadId: data.threadId,
                      });
                    } finally {
                      closeDialog();
                    }
                  },
                },
              }
            : {}),
        });
        // Safety net: if the stream ended without ever surfacing the result
        // (error/abort before the tool ran), make sure the dialog dismisses.
        if (waitForResult) closeDialog();
        return;
      }

      const serverType = servers.getServerType(toolCall.toolName);
      const bareName = servers.toBareName(serverType, toolCall.toolName);
      const toolArgs = (toolCall.args ?? {}) as Record<string, unknown>;

      const listedBefore = await currentTools();
      let result: unknown = await callToolWithProgress(
        serverType,
        bareName,
        toolArgs,
        data.message,
        data.idx
      );

      if (!middlewareRunner.isEmpty) {
        const mw = await middlewareRunner.runAfterToolResult({
          toolName: toolCall.toolName,
          toolArgs,
          result,
          threadId: data.threadId,
        });
        if (mw.action === "skip") {
          setIsStreamRunning(false);
          setIsRequestRunning(false);
          if (waitForResult) closeDialog();
          return;
        }
        if (mw.action === "continue" && mw.result !== undefined) {
          result = mw.result;
        }
      }

      callbacksManager.emit("onToolCallResult", {
        threadId: data.threadId,
        toolName: toolCall.toolName,
        result,
      });

      // Hand the resolved result to the host, then close the dialog — before
      // resuming the stream so the rest of the answer streams in after.
      if (waitForResult) {
        try {
          await onToolCallApproveResult?.(result, {
            toolName: toolCall.toolName,
            toolArgs,
            callId: toolCall.toolCallId,
            threadId: data.threadId,
          });
        } finally {
          closeDialog();
        }
      }

      const patched = patchToolCallResult(data.message, data.idx, result);
      updateLastMessage(patched);

      setTimeout(() => setIsToolPending(false), 300);

      const tools = await currentTools();
      const stream = api.ai.approveToolCall({
        threadId: data.threadId,
        messageId: data.messageId,
        idx: data.idx,
        result,
        allowAlways,
        ...(data.args ? { args: data.args } : {}),
        ...addedToolsOf(listedBefore, tools),
        ...resumeCommon(tools, armRoundSignal()),
      });
      await processStream(stream, data.threadId, {
        hasAssistantPlaceholder: true,
      });
    },
    [
      api,
      armRoundSignal,
      callbacksManager,
      middlewareRunner,
      onToolCallApproveResult,
      processStream,
      servers,
      setIsApprovingTool,
      setIsRequestRunning,
      setIsStreamRunning,
      setIsToolPending,
      setManageToolData,
      updateLastMessage,
      useServersStore,
      currentTools,
      resumeCommon,
      callToolWithProgress,
    ]
  );

  const denyToolCall = useCallback(async () => {
    const data = useServersStore.getState().manageToolData;
    setManageToolData(undefined);
    if (!data) return;

    setIsToolPending(false);

    const tools = await currentTools();
    const stream = api.ai.denyToolCall({
      threadId: data.threadId,
      messageId: data.messageId,
      idx: data.idx,
      ...resumeCommon(tools, armRoundSignal()),
    });
    await processStream(stream, data.threadId, {
      hasAssistantPlaceholder: true,
    });
  }, [
    api,
    processStream,
    setIsToolPending,
    setManageToolData,
    useServersStore,
    currentTools,
    resumeCommon,
    armRoundSignal,
  ]);

  /**
   * Answer the `ask_user_question` call the open thread waits on.
   *
   * With answers, the round resumes with them as the tool result — one
   * list per question, in the order asked. With `null` (or nothing
   * usable) the "closed without answering" result is written onto the
   * call and stored, and the round does **not** resume: the model gets no
   * extra turn, and the user's next message continues the thread with the
   * call settled.
   */
  const answerQuestion = useCallback(
    async (answers: AskUserAnswers | null) => {
      const data = selectPendingQuestion(
        useServersStore.getState(),
        messageViewOf(useMessageStore.getState())
      );
      setPendingQuestion(undefined);
      if (!data) return;

      // The questions come from the call itself (read when the round
      // paused), so the result names each one next to its answer no matter
      // what the caller passed.
      const result = buildAskUserResult(data.questions, answers);
      const patched = patchToolCallResult(data.message, data.idx, result);
      // Record the result on the call right away. On resume, the engine
      // stores the same result inside `resumeChat`.
      updateLastMessage(patched);
      setIsToolPending(false);
      callbacksManager.emit("onToolCallResult", {
        threadId: data.threadId,
        toolName: ASK_USER_TOOL,
        result,
      });

      // Closed without an answer: nothing resumes, so the result is stored
      // here, as the string `resumeChat` stores on the answered path. It
      // closes every question call of the turn, not only the one shown: a
      // model that asked twice in one turn would otherwise put the second
      // panel up the moment the user closed the first.
      if (isAskUserSkipped(result)) {
        const calls = [
          data.idx,
          ...waitingAskUserCalls(data.message).filter((i) => i !== data.idx),
        ];
        let shown = data.message;
        let stored = data.message;
        for (const idx of calls) {
          shown = patchToolCallResult(shown, idx, result);
          stored = patchToolCallResult(
            stored,
            idx,
            normalizeToolResult(result)
          );
        }
        updateLastMessage(shown);
        try {
          await api.threads.updateMessage(data.messageId, stored);
        } catch (err) {
          logger.error("Failed to store the closed questions:", err);
        }
        return;
      }

      const tools = await currentTools();
      const stream = api.ai.approveToolCall({
        threadId: data.threadId,
        messageId: data.messageId,
        idx: data.idx,
        result,
        ...resumeCommon(tools, armRoundSignal()),
      });
      await processStream(stream, data.threadId, {
        hasAssistantPlaceholder: true,
      });
    },
    [
      api,
      callbacksManager,
      processStream,
      setIsToolPending,
      setPendingQuestion,
      updateLastMessage,
      useMessageStore,
      useServersStore,
      currentTools,
      resumeCommon,
      armRoundSignal,
    ]
  );

  const regenerate = useCallback(
    async (parentId: string) => {
      if (!currentProfile) return;
      if (!threadId) return;

      const state = useMessageStore.getState();
      if (state.isStreamRunning) return;
      dropPendingQuestion(threadId);

      const msgs = state.messages;
      // `parentId` is the message id (a uuid) of the user turn to
      // regenerate from — not an array index. Resolve it to a position
      // so `truncateMessagesAfter` can drop the trailing assistant reply.
      const parentIndex = msgs.findIndex((m) => m.id === parentId);
      const parent = parentIndex >= 0 ? msgs[parentIndex] : undefined;
      if (!parent || parent.role !== "user") return;

      // The reply being replaced — the same row the engine picks.
      const replaced = findReplacedReply(msgs, parentIndex);
      // Read before the awaits below, as on the send path: a thread opened
      // while the servers and the depth are read orphans this round.
      const streamEpoch = state._streamEpoch;

      // What leaves the screen now, and what stays: the engine drops every
      // message after the turn except the summaries that cover only the
      // turns before it, which go on reaching the model. A summary that
      // ends on the re-rolled question itself goes too. The list mirrors
      // that, so no summary vanishes from the screen while still sent.
      const tail = msgs.slice(parentIndex + 1);
      const keptIds = new Set(msgs.slice(0, parentIndex).map((m) => m.id));
      const keptSummaries = tail.filter((m) => {
        const meta = compactionMetaOf(m);
        return !!meta && keptIds.has(meta.coversUntil);
      });

      // Whether the list still belongs to this round and shows no reply to
      // the turn yet — the only state the helpers below may rewrite.
      const isUnanswered = () => {
        const after = useMessageStore.getState();
        if (after._streamEpoch !== streamEpoch) return false;
        const at = after.messages.findIndex((m) => m.id === parentId);
        return (
          at >= 0 &&
          !after.messages.slice(at + 1).some((m) => m.role === "assistant")
        );
      };

      // The round never reached the engine (Stop or a failure while the
      // tool list loaded): storage is untouched, so the screen goes back to
      // exactly what it showed, the later turns included.
      const restoreTail = () => {
        if (!isUnanswered()) return;
        truncateMessagesAfter(parentIndex);
        for (const m of tail) addMessage(m);
      };

      // The round reached the engine but no reply reached the screen. What
      // storage holds then depends on how far the engine got before Stop,
      // which the list cannot tell: the old reply (stopped before the first
      // token), or a new partial reply that already replaced it (the first
      // token was out, the event dropped at Stop). Show what storage holds.
      // With the engine in-process it has settled by now; on a server it
      // may still be finishing, so a hand-off in flight is read as done.
      const reconcileWithStorage = async () => {
        if (!isUnanswered()) return;
        const applied = await reloadMessages(threadId, (stored) =>
          replaced?.id ? settleRegenerateHandOff(stored, replaced.id) : stored
        );
        // Storage could not be read: the old reply is the best guess.
        if (!applied && replaced && isUnanswered()) addMessage(replaced);
      };

      truncateMessagesAfter(parentIndex);
      for (const m of keptSummaries) addMessage(m);
      // Open until the list is final, past Stop too (see `_openRounds`).
      openRound();

      const controller = new AbortController();
      setAbortController(controller);
      // The reply is gone from the screen this instant, while the round
      // itself starts only after the tool list is ready below — which can
      // wait out a still-connecting MCP server. Mark the round busy now so
      // "Analyzing" fills that gap instead of an empty space under the
      // question, and a second click cannot start a parallel re-roll.
      setIsStreamRunning(true);
      setIsRequestRunning(false);

      // Leave the busy state only if it is still this round's — Stop may
      // have cleared it already, and a newer round may own it by now.
      const releaseIfOwned = () => {
        const current = useMessageStore.getState();
        if (current._abortController?.signal !== controller.signal) return;
        setIsStreamRunning(false);
        setIsRequestRunning(false);
        setAbortController(undefined);
      };

      // Local build, no API round trip — see the send path above.
      const prepare = async () => {
        await Promise.all([
          useServersStore.getState().ensureServers(),
          useProfilesStore.getState().ensureReasoningLevel(),
          // The engine versions the reply it reads from storage, so a
          // version picked just before must be stored first.
          useMessageStore.getState().settleReplyVersionWrites(),
        ]);
        const tools = await useServersStore.getState().getUserTools();
        const { extendedThinking, reasoningLevel } =
          useProfilesStore.getState();
        return { tools, extendedThinking, reasoningLevel };
      };
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try {
        prepared = await prepare();
      } catch (error) {
        releaseIfOwned();
        restoreTail();
        closeRound(streamEpoch);
        throw error;
      }
      // Stop pressed while the tool list was loading: the round never
      // starts, and the screen goes back to what it showed.
      if (controller.signal.aborted) {
        releaseIfOwned();
        restoreTail();
        closeRound(streamEpoch);
        return;
      }
      const {
        tools: freshTools,
        extendedThinking: isReasoning,
        reasoningLevel: depth,
      } = prepared;

      const stream = api.ai.regenerateStream({
        threadId,
        // Tells the engine which turn to re-roll. Without it the engine
        // falls back to the thread's last user message, so regenerating
        // an older reply would re-roll the newest one instead.
        //
        // The id is the runtime one, which for a message sent in this
        // session is the optimistic client id storage never saw — hence
        // the positional fallback. It is only meaningful when the loaded
        // window is the whole thread; with older pages still unloaded the
        // store index is not the thread index.
        messageId: parentId,
        keepCount: state.hasMoreOlderMessages
          ? undefined
          : storedCount(msgs.slice(0, parentIndex + 1)),
        // The thread length this index was computed against, so the
        // engine can reject the index if storage has moved on since
        // (another tab, another device) instead of rewinding to whatever
        // now sits at that position.
        expectedLength: state.hasMoreOlderMessages
          ? undefined
          : storedCount(msgs),
        entityId,
        contextEntityId,
        profileId: currentProfile.id,
        actionArgs: {
          isReasoning,
          reasoningLevel: depth,
          signal: controller.signal,
          tools: withAskUserTool(
            freshTools.length > 0 ? freshTools : undefined
          ),
          toolInstructions: currentToolInstructions(),
          prompt: systemPrompt,
          contextRooms,
          knowledgeRooms,
          folderContext,
          folderContexts,
        },
      });

      try {
        await processStream(stream, threadId, { epoch: streamEpoch });
      } finally {
        try {
          await reconcileWithStorage();
        } finally {
          closeRound(streamEpoch);
        }
      }
    },
    [
      addMessage,
      api,
      closeRound,
      openRound,
      reloadMessages,
      currentProfile,
      currentToolInstructions,
      entityId,
      contextEntityId,
      processStream,
      setAbortController,
      setIsRequestRunning,
      setIsStreamRunning,
      systemPrompt,
      contextRooms,
      knowledgeRooms,
      folderContext,
      folderContexts,
      threadId,
      truncateMessagesAfter,
      useMessageStore,
      useProfilesStore,
      useServersStore,
      dropPendingQuestion,
      withAskUserTool,
    ]
  );

  return {
    onNew,
    regenerate,
    approveToolCall,
    denyToolCall,
    answerQuestion,
  };
};

export default useMessages;
