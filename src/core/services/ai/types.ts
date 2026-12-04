import type { ThreadMessageLike } from "@assistant-ui/react";
import type { ReadonlyJSONObject } from "assistant-stream/utils";
import type { ActionType } from "../../../shared/action-type";
import type { SendMessageResult } from "../../../shared/send-message-args";
import type { SourceResolver } from "../../../shared/source-meta";
import type { ToolPermissionMode } from "../../../shared/tool-permission-mode";
import type { ActionArgs } from "../../actions/types";
import type { StorageAdapter } from "../../storage";
import type { ToolsAdapter } from "../../tools-adapter";
import type { AssignmentsEngine } from "../assignments";
import type { ThreadsEngine } from "../threads";
import type { RouteSpec } from "../types";
import type { AIEngine } from "./engine";

/** Public method names exposed by {@link AIEngine}. */
export type AIEngineMethod = {
  [K in keyof AIEngine]: AIEngine[K] extends (...args: never[]) => unknown
    ? K
    : never;
}[keyof AIEngine];

/**
 * Default HTTP method + URL path for each {@link AIEngine} method.
 * Paths are relative to the host's API base URL (no leading slash).
 */
export const DEFAULT_AI_ROUTES: Record<AIEngineMethod, RouteSpec> = {
  send: { method: "POST", path: "ai/send" },
  sendCustom: { method: "POST", path: "ai/send-custom" },
  sendWithStream: { method: "POST", path: "ai/send-with-stream" },
  sendWithStreamOpenAI: {
    method: "POST",
    path: "ai/send-with-stream-openai",
  },
  regenerateStream: { method: "POST", path: "ai/regenerate-stream" },
  approveToolCall: { method: "POST", path: "ai/approve-tool-call" },
  denyToolCall: { method: "POST", path: "ai/deny-tool-call" },
};

/**
 * Dependencies injected into an {@link AIEngine} instance.
 *
 * The engine is **transport-agnostic and side-effect-free beyond
 * storage**: it never invokes user middleware or emits UI callbacks
 * directly. Both belong on the consumer side (the browser, even when
 * `AIEngine` itself runs on a server) — they wrap the
 * `AsyncGenerator<ChatEvent>` produced by the engine.
 *
 * `assignments` and `threads` are optional — the engine constructs
 * its own from `storage` when omitted.
 *
 * Tool execution itself lives entirely on the consumer side: the
 * engine surfaces `tool-call-pending` events, the consumer dispatches
 * the tool, then resumes the chat by calling {@link AIEngine.approveToolCall}
 * with the result (or {@link AIEngine.denyToolCall}). The only tools the
 * engine ever runs in-process are those served by {@link toolsAdapter}.
 */
export type AIEngineDeps = {
  storage: StorageAdapter;
  assignments?: AssignmentsEngine;
  threads?: ThreadsEngine;

  /**
   * Optional pluggable source of tools merged with caller-supplied
   * `actionArgs.tools` before each request. Adapter-served tools are
   * executed in-engine and the chat is resumed automatically; user-served
   * tools always pause on `tool-call-pending` and wait for `approveToolCall`
   * / `denyToolCall`.
   */
  toolsAdapter?: ToolsAdapter;

  /**
   * Server-type keys (the `getTools` grouping keys) that belong to a
   * server-side "system" tool source. Their tools are adapter-served
   * (executed in-engine) but, unlike other adapter tools, they pause on
   * `tool-call-pending` for UI approval instead of running silently —
   * the engine still executes them server-side once approved. Tools in
   * the persisted "always-allow" list skip the prompt. Pass a function
   * to resolve lazily (e.g. `() => systemSource.getServerTypes()`).
   */
  systemServerTypes?: string[] | (() => string[]);

  /**
   * Server types (MCP server names) whose base tools stay loaded on a
   * profile with tool search, where the tools of every other MCP server
   * wait behind the search. The base tools of a thread are the ones such
   * a server listed by the first round of the thread that saw it; the
   * engine stores their names on that round's user message
   * (`metadata.custom.baseTools`) and keeps exactly them in the cached
   * head of every later request, so a server that lists more tools as
   * the conversation goes does not invalidate it: the new ones are
   * deferred. For a server whose starting tools are needed on nearly
   * every round. Pass a function to resolve lazily; none by default.
   */
  baseToolServers?: string[] | (() => string[]);

  /**
   * Custom fetch used in place of the global one whenever the resolved
   * profile has `useProxy: true`. The engine wires this into every
   * provider request (chat / title / regenerate / resume) for that
   * profile. Typically the host's `PlatformAdapter.fetchProxy`.
   */
  fetchProxy?: import("../../../shared/provider-credentials").ProviderFetch;

  /**
   * Global override that routes EVERY non-`"external"` provider request
   * through {@link fetchProxy}, regardless of each profile's
   * {@link Profile.useProxy} flag. Intended for server-side deployments
   * that must funnel all upstream traffic through the document-server
   * proxy. Has no effect when {@link fetchProxy} is not supplied; the
   * `"external"` provider still uses {@link externalFetch}. Pass a
   * function to resolve lazily at request time.
   */
  forceProxy?: boolean | (() => boolean);

  /**
   * Transport hook for the `"external"` provider. Required for any
   * profile with `providerType: "external"`; the engine wires it into
   * every provider request for such profiles, independent of
   * `useProxy`. Typically the host's `PlatformAdapter.externalFetch`.
   */
  externalFetch?: import("../../../shared/provider-credentials").ProviderFetch;

  /**
   * Transport override for the built-in `web_search` / `web_crawling`
   * tools. When omitted the engine keeps its historical behavior and
   * routes them through {@link fetchProxy}. Hosts whose web-search
   * provider lives behind their own bridge (e.g. the editor plugin's
   * `externalFetch` connector transport) pass that fetch here — web
   * search is not profile-scoped, so it never goes through the
   * per-profile `pickFetch` selection.
   */
  webSearchFetch?: import("../../../shared/provider-credentials").ProviderFetch;

  /**
   * Host opt-out for the built-in `generate_image` chat tool. When true,
   * the tool is never exposed to the model, so a host that ships its own
   * image-generation tool isn't forced to surface two same-purpose tools.
   * Default false (the tool is offered whenever an `ImageGeneration`
   * profile is assigned). Gates ONLY the chat tool — the one-shot
   * {@link ActionType.ImageGeneration} action is unaffected. Pass a
   * function to resolve lazily at request time.
   */
  disableBuiltinImageTool?: boolean | (() => boolean);

  /**
   * Host opt-out for the built-in `ask_user_question` clarifying-question
   * tool. The chat UI sends that tool with every round as a caller-supplied
   * tool; when this is true the engine drops it from `actionArgs.tools`
   * before the round, so the model is never offered it (nor told about it
   * in the system prompt), whichever client sent the request. Default false.
   * Pass a function to resolve lazily at request time.
   */
  disableAskUserTool?: boolean | (() => boolean);

  /**
   * Live progress of tools the engine runs itself (adapter and system
   * tools), in the shape of MCP progress. When on, `ToolsAdapter.callTool`
   * gets an `onprogress` callback (system MCP servers get a
   * `progressToken`, and their `notifications/progress` are passed on),
   * and every notification is streamed as a `message-delta` whose pending
   * tool-call part carries the progress so far in `artifact.progress`. The
   * tool card draws it until the result arrives; it never reaches the
   * model or storage. Default false. Pass a function to resolve lazily at
   * request time.
   */
  toolProgress?: boolean | (() => boolean);

  /**
   * Let the model call several tools in one turn (default false). Off,
   * every provider with a switch is asked for one call per turn. On, the
   * switch is released and the engine settles the whole turn before the
   * next provider round: adapter-served tools (and unavailable names) run
   * together, and the calls that need the consumer — host tools, system
   * tools awaiting approval — surface one `tool-call-pending` at a time,
   * each answered through `approveToolCall` / `denyToolCall` as before;
   * the provider is called again only once every call has a result.
   * Gemini has no switch and always allows parallel calls. Pass a
   * function to resolve lazily.
   */
  parallelToolCalls?: boolean | (() => boolean);

  /**
   * Let the model write a program that calls the round's tools (default
   * false): the provider runs the code in its own sandbox, the engine
   * answers the calls it makes, and only the program's output reaches the
   * model's context. Applies to a profile whose provider runs programs
   * (Anthropic, OpenAI through the Responses API) and to the tools that
   * run without an approval dialog under the user's permission mode;
   * elsewhere it changes nothing. Off by default because the model's code
   * and the tool results it handles are processed on the provider's
   * side. Pass a function to resolve lazily.
   */
  programmaticToolCalling?: boolean | (() => boolean);

  /**
   * Global cursor-pagination switch. When enabled, every full-history
   * read the engine performs (`sendWithStream` / `regenerateStream` /
   * tool-call resume) fetches `storage.messages.readByThread` in pages
   * of {@link PAGE_SIZE} instead of one unbounded call. The model still
   * receives the complete history — only the size of each storage
   * request is capped. Default false (unbounded reads, the
   * pre-pagination behavior). Pass a function to resolve lazily at
   * request time.
   */
  pagination?: boolean | (() => boolean);

  /**
   * How often a streaming assistant message is flushed to storage, in
   * milliseconds. See `ProcessStreamContext.persistIntervalMs`. Defaults
   * to 150 (`DEFAULT_PERSIST_INTERVAL_MS`), which suits a local adapter;
   * a host whose adapter is a remote HTTP hop should raise it to a few
   * seconds.
   */
  persistIntervalMs?: number;

  /**
   * The tool permission mode assumed while the user has persisted none —
   * pass the same value as `PreferenceDefaults.toolPermissionMode` when
   * the host overrides that default, so the approval flow and the
   * composer's "Permissions" row agree. Defaults to `"auto"`.
   */
  defaultToolPermissionMode?: ToolPermissionMode;

  /**
   * Names the entry a round is billed to — see {@link SourceResolver}.
   * Called once per entry point with the round's context scope and thread;
   * the answer travels into every provider request of the round (chat,
   * tool-call resume rounds, title generation, the built-in image tool) and
   * into the built-in web-search requests as the `metadata` object. When
   * wired, a caller-supplied `actionArgs.source` is ignored. Forwarded to
   * the engine's own {@link ThreadsEngine} unless one is injected.
   */
  resolveSource?: SourceResolver;

  /**
   * Automatic history compaction. On unless `enabled` is `false`: before a
   * chat round the engine measures the request it is about to send
   * against the model's context window and, past the threshold, folds the
   * older part of the thread into a summary message (see
   * {@link CompactionOptions}). Pass a function to resolve lazily.
   */
  compaction?: CompactionOptions | (() => CompactionOptions);
};

/**
 * How {@link AIEngine} compacts a thread that is about to fill its
 * model's context window.
 *
 * The request size is the provider's reported usage of the last round
 * plus an estimate of what came after it (or a pure estimate when the
 * provider reports no usage). The window is the profile's
 * `contextWindow`, else the id-based table (`getContextWindow`), else
 * {@link CompactionOptions.defaultContextWindow}. Past
 * `threshold × window` the engine asks the model for a recap of
 * everything but the newest `keepRecent` messages, stores it as a
 * user-role message carrying `metadata.custom.compaction`, yields
 * `context-compacted`, and sends the recap in place of what it covers —
 * on that round and on every later one, until the next compaction.
 *
 * The summary is produced by the thread's own profile unless
 * `profileId` names another one. A failed summary request is logged and
 * the round goes ahead on the full history.
 */
export type CompactionOptions = {
  /** Master switch. Default `true`; `false` turns compaction off. */
  enabled?: boolean;
  /**
   * Share of the window at which to compact, `0..1`. Default `0.8`.
   */
  threshold?: number;
  /**
   * Newest messages kept verbatim behind the summary, extended back to
   * the nearest user turn. Default `4`.
   */
  keepRecent?: number;
  /**
   * The window assumed for a model that neither the profile nor the
   * table knows, in tokens. Default `128000`.
   */
  defaultContextWindow?: number;
  /**
   * Profile that writes the summary. Default: the thread's own profile.
   */
  profileId?: string;
};

/**
 * Payload for {@link AIEngine.sendWithStream}. No `actionType` — the
 * streaming path always uses the `Chat` action; the profile is resolved
 * via the `Chat` assignment slot (with fallback to `Default`).
 */
export type SendStreamInput = {
  /**
   * Target thread. If omitted, the engine creates a new thread with an
   * auto-generated title.
   */
  threadId?: string;

  userMessage: ThreadMessageLike;

  /** Forwarded to the underlying action. `profile` and `messages` are owned by the engine. */
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;

  /**
   * Opaque scope token forwarded to
   * {@link AssignmentsEngine.resolveForAction} (so the storage layer
   * can return an entity-specific Chat profile) and persisted on a
   * freshly created thread. The engine never inspects the value.
   */
  entityId?: string;

  /**
   * Optional secondary scope for the round's *context*, used when the
   * conversation itself lives elsewhere: the tool list / execution scope,
   * the allow-always tool preferences, and the assignment fallback resolve
   * against this value, while the thread stays placed under `entityId`.
   * Hosts use it to talk to an agent (its tools, workspace and model
   * fallback) from a conversation stored outside the agent — e.g. the
   * global history. Falls back to `entityId` when omitted.
   */
  contextEntityId?: string;

  /**
   * Session-level profile override. When set, the engine uses this
   * profile for the current request without mutating the persisted
   * `Chat` assignment — used by the UI to honor an ad-hoc model pick
   * from the chat composer. Falls back to the assignment if the id no
   * longer exists in storage.
   */
  profileId?: string;

  /**
   * Run the round bare: a short request beside the conversation, for a
   * host that answers a message itself (see `WidgetConfig.interceptSend`).
   * The request carries the system prompt of `actionArgs.prompt` alone
   * (no ask-user section, server notes, skills index or `prompt.context`),
   * no tools, no thread id (so the provider pins no session to it) and one
   * message: the user message of the round, its attachments by name. The
   * thread's history is neither read nor compacted. Everything else
   * (thread creation, the stored user message, the title) is as usual.
   */
  bare?: boolean;

  /**
   * Open the reply with a call the host runs itself instead of asking the
   * model: the engine stores an assistant message holding one `tool-call`
   * part (`HOST_CALL_TOOL_NAME`, the title in `metadata.custom.hostCall`)
   * and pauses on `tool-call-pending` flagged `hostCall`. No provider
   * request is made; the round is bare whether or not {@link bare} is set.
   * The consumer runs the call and resumes through
   * {@link AIEngine.approveToolCall}.
   */
  seedCall?: SeedCall;
};

/** The host call a round opens with, see {@link SendStreamInput.seedCall}. */
export type SeedCall = {
  /** The name on the call's card. */
  title: string;
  /** The arguments the card shows and the host's function receives. */
  args: Record<string, unknown>;
};

/**
 * Payload for {@link AIEngine.regenerateStream}. The engine drops every
 * trailing message after the user message being re-rolled (the previous
 * assistant reply plus any tool-call hops) and streams a fresh reply
 * against that unchanged user prompt. The thread must already exist —
 * regenerate only operates on persisted history.
 */
export type RegenerateStreamInput = {
  /** Target thread (must exist). */
  threadId: string;

  /**
   * The user message to re-roll from. Everything stored after it is
   * dropped, so regenerating an older turn rewinds the thread to that
   * point instead of re-rolling the newest reply. Omitted (or no longer
   * present in the thread) → the last user message, the pre-existing
   * behavior.
   *
   * Callers that render optimistically may hold a client-side id the
   * storage layer never saw; {@link keepCount} covers that case.
   */
  messageId?: string;

  /**
   * How many messages from the start of the thread to keep, used when
   * `messageId` cannot be resolved against storage. The message at
   * `keepCount - 1` must be the user turn to re-roll; everything after
   * it is dropped. Ignored when it does not land on a user message, so
   * a stale count degrades to the last-user-message fallback rather
   * than re-rolling from the wrong turn.
   *
   * A bare index is only meaningful against the thread the caller was
   * looking at. Pass {@link expectedLength} alongside it so the engine
   * can tell a still-valid index from one that storage has since moved
   * out from under — see that field.
   */
  keepCount?: number;

  /**
   * The caller's view of the thread length when it computed
   * {@link keepCount}, used to validate that index before trusting it.
   *
   * `keepCount` is a position, not an identity: if storage gained or
   * lost messages between render and click (another tab, another
   * device, an in-flight delete), the same index now names a different
   * turn. The role check on `keepCount - 1` catches the common
   * off-by-one, because a one-message shift lands on the assistant half
   * of an alternating thread — but a shift that preserves user/assistant
   * alignment (an even-sized edit, or a whole user+assistant pair
   * removed) slips through and would silently re-roll the wrong turn,
   * hard-deleting every message after it.
   *
   * When this is supplied and disagrees with what storage holds, the
   * engine discards `keepCount` and falls back to the last user message
   * rather than acting on an index it can no longer trust. Omitted →
   * the index is used unvalidated, preserving the previous behavior for
   * callers that cannot supply a length.
   */
  expectedLength?: number;

  /** Forwarded to the underlying action. `profile` and `messages` are owned by the engine. */
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;

  /**
   * Opaque scope token forwarded to
   * {@link AssignmentsEngine.resolveForAction} (so the storage layer
   * can return an entity-specific Chat profile).
   */
  entityId?: string;

  /** Secondary context scope — see {@link SendStreamInput.contextEntityId}. */
  contextEntityId?: string;

  /**
   * Session-level profile override — see {@link SendStreamInput.profileId}.
   */
  profileId?: string;
};

/**
 * Payload for {@link AIEngine.send}. No thread involved — the engine
 * resolves the profile for the given action type and dispatches the
 * action with a single-message history. No storage writes, no title
 * generation, no persistence.
 */
export type SendInput = {
  /**
   * Which AI action to run. Determines both the assignment slot the
   * engine looks up (`storage.assignments.readByType(actionType)`) and
   * the underlying action function that gets invoked.
   */
  actionType: ActionType;

  userMessage: ThreadMessageLike;

  /** Forwarded to the underlying action. `profile` and `messages` are owned by the engine. */
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;

  /**
   * Opaque scope token forwarded to
   * {@link AssignmentsEngine.resolveForAction}. Storage decides whether
   * to apply it (typically only for `ActionType.Chat`).
   */
  entityId?: string;

  /** Secondary context scope — see {@link SendStreamInput.contextEntityId}. */
  contextEntityId?: string;
};

/**
 * Payload for {@link AIEngine.sendCustom}. Free-form one-turn call with
 * a caller-supplied system prompt. No thread, no history, no
 * persistence.
 *
 * The profile is chosen the same way as a chat round: when `profileId`
 * is supplied and live it wins, otherwise the request falls back to the
 * `Default` assignment slot.
 *
 * `isStream` toggles between streaming and one-shot modes; method
 * overloads narrow the return type accordingly.
 */
export type SendCustomInput = {
  isStream: boolean;
  systemPrompt: string;
  userMessage: ThreadMessageLike;
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;

  /**
   * Explicit profile to run this call against. Mirrors
   * {@link SendStreamInput.profileId}: when set and resolvable it is
   * loaded directly from storage and wins over the `Default` slot for
   * this request only. Falls back to `Default` when omitted or when the
   * id is not found.
   */
  profileId?: string;
};

/**
 * Identifies a pending tool call inside an assistant message and
 * carries the same `actionArgs` envelope as {@link SendStreamInput} so
 * the resume round (after approve / deny) sees the same prompts,
 * abort signal, `isReasoning` flag, and tool list as the original
 * `sendWithStream` request.
 */
export type ToolCallData = Pick<
  SendStreamInput,
  "actionArgs" | "entityId" | "contextEntityId" | "profileId"
> & {
  /** Thread the assistant message belongs to. */
  threadId: string;

  /** Storage id of the assistant message holding the tool call. */
  messageId: string;

  /**
   * Index of the tool-call content part inside `message.content`.
   * Mirrors the position the model emitted.
   */
  idx: number;

  /**
   * Snapshot of the assistant message at the time the tool call surfaced.
   *
   * Optional and ignored by the engine: an approve / deny resumes from
   * the stored message (`messageId`), never from this copy. Sending it
   * only inflated the request — a `tool-call-pending` message carries the
   * full tool arguments, so a large document in them pushed the body past
   * the host's request-size limit (DocSpace bug 84608). Older UIs may
   * still send it; new ones leave it out.
   */
  message?: ThreadMessageLike;
};

/**
 * A {@link ToolCallData} whose message was read back from storage — what
 * the engine resumes from once {@link AIEngine.approveToolCall} /
 * {@link AIEngine.denyToolCall} have verified the call is still pending.
 */
export type PendingToolCallData = ToolCallData & {
  message: ThreadMessageLike;
};

/**
 * Payload for {@link AIEngine.approveToolCall}.
 *
 * The consumer (UI) is responsible for executing the tool — the engine
 * just persists the supplied `result` onto the assistant message and
 * resumes the chat. When the user opts into "always allow" in the
 * approval dialog, set `allowAlways: true` and the engine appends the
 * tool's name to `storage.toolPrefs.allowAlways` — subsequent rounds
 * surface `tool-call-pending` with `autoAllow: true` and the consumer
 * skips the dialog.
 */
export type ApproveToolCallInput = ToolCallData & {
  /** Final result of the tool call, as the model should see it. */
  result: unknown;

  /** Persist auto-approve for this tool's name. */
  allowAlways?: boolean;

  /**
   * Arguments the call runs with, when the consumer's `beforeToolCall`
   * middleware rewrote the ones the model sent. The engine puts them on
   * the stored message before resuming, so a server-executed (system)
   * tool runs with them and the history shows what actually ran. Leave it
   * out when the arguments are unchanged: sending them back would inflate
   * the request (DocSpace bug 84608).
   */
  args?: ReadonlyJSONObject;

  /**
   * Names of the tools that appeared while the call ran: its MCP server
   * listed them after the call and not before. The engine keeps them on
   * the stored call, and a provider that loads a deferred tool by
   * reference (Anthropic) sends them back with the result, so the model
   * can call them without a search. Leave it out when nothing appeared.
   */
  addedTools?: string[];

  /**
   * Resume with a bare round, see {@link SendStreamInput.bare}: the system
   * prompt of `actionArgs.prompt` alone, no tools, no thread id, and the
   * round's user message as the only message. The reply is still written
   * into the message that holds the call. Used after a host call, whose
   * result the host puts into the prompt itself.
   */
  bare?: boolean;
};

/**
 * Payload for {@link AIEngine.denyToolCall}.
 *
 * The tool result is replaced with `"User deny tool call"` and the chat
 * resumes immediately.
 */
export type DenyToolCallInput = ToolCallData;

/**
 * Discriminated event emitted by the streaming methods of
 * {@link AIEngine}. The engine never invokes user-supplied middleware
 * or callbacks directly — every observable side-effect is encoded as
 * a {@link ChatEvent} so the same stream can be replayed over SSE,
 * WebSocket, or in-process.
 *
 * Pause point: `tool-call-pending` is the only stop. The UI must
 * execute the tool itself (consulting `autoAllow` to decide between
 * the silent path and the approve dialog) and resume via
 * {@link AIEngine.approveToolCall} or {@link AIEngine.denyToolCall}.
 *
 * Other variants are pure data:
 *
 * - `message-start` / `message-delta` / `message-end` — assistant
 *   reply lifecycle.
 * - `message-incomplete` — the provider returned an error or
 *   incomplete status.
 * - `thread-title` — auto-generated title ready for a new thread.
 */
export type ChatEvent =
  | {
      /**
       * Emitted once per `sendWithStream` call, immediately after the
       * user message has been persisted by storage and before the
       * assistant stream starts. Carries the storage-assigned `id` and
       * `createdAt`. The UI uses it to render the user bubble — no
       * client-side optimistic placeholder is needed, which keeps the
       * runtime tree free of phantom nodes from index-fallback ids.
       */
      type: "user-message-stored";
      message: ThreadMessageLike;
      messageId: string;
    }
  | {
      type: "message-start";
      message: ThreadMessageLike;
      messageId: string;
    }
  | {
      type: "message-delta";
      message: ThreadMessageLike;
      messageId: string;
    }
  | {
      type: "message-end";
      message: ThreadMessageLike;
      messageId: string;
    }
  | {
      /**
       * The terminal message carries `status: { type: "incomplete",
       * reason, error?: ChatErrorPayload }`. When `reason === "error"`,
       * `error` is always a serializable {@link ChatErrorPayload} —
       * raw `Error` instances are normalized by the engine before the
       * event is yielded so the wire JSON-stringifies cleanly.
       */
      type: "message-incomplete";
      message: ThreadMessageLike;
    }
  | {
      type: "tool-call-pending";
      message: ThreadMessageLike;
      idx: number;
      messageId: string;
      threadId: string;
      /**
       * The consumer should execute the tool without prompting the user.
       * Decided by the tool permission mode (`resolveAutoAllow`): under
       * "ask" never; under "auto" a tool in the persisted "always-allow"
       * list or one that opts in via `TMCPItem.requireApproval === false`
       * (host tools default to this); under "allow" every tool.
       * For a client-side tool with a server-side
       * engine, this lets the engine return the pending call already
       * flagged auto-allow so the client runs it and streams the result
       * back without a dialog round-trip.
       */
      autoAllow: boolean;
      /**
       * Set when the tool is served by a server-side system source: the
       * consumer must NOT execute it locally — only show the approval UI
       * (unless `autoAllow`) and resume via `approveToolCall` (no
       * `result` needed) / `denyToolCall`. The engine runs it in-engine.
       */
      serverExecuted?: boolean;
      /**
       * Set for the call a round was opened with through
       * {@link SendStreamInput.seedCall}: no tool list names it, so the
       * consumer runs the host's own function for it, without an approval
       * dialog or tool middleware.
       */
      hostCall?: boolean;
    }
  | {
      type: "thread-title";
      threadId: string;
      title: string;
      profileId?: string;
    }
  | {
      /**
       * Emitted once per round that compacted the thread, after the
       * summary message has been persisted and before the assistant
       * stream starts. `message` is the stored summary (user role, the
       * compaction marker in `metadata.custom.compaction`); the UI
       * appends it to the thread and draws it as a divider.
       */
      type: "context-compacted";
      threadId: string;
      message: ThreadMessageLike;
      messageId: string;
    };

/**
 * Legacy event shape preserved for the `sendWithStream` HTTP route —
 * carries the resolved `threadId` and `title` alongside the raw
 * `SendMessageResult`. New consumers should switch to {@link ChatEvent}.
 *
 * @deprecated kept only for source-compat with the previous AIEngine
 *   API. Internally `sendWithStream` now yields {@link ChatEvent}.
 */
export type SendResult = {
  threadId: string;
  title: string;
  result: SendMessageResult;
};
