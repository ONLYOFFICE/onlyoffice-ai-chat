# `AIEngine`

> Source: [`src/core/services/ai/`](../../../src/core/services/ai)

`AIEngine` is the single entry point for *running* an AI call. It
binds the [`actions/`](../../../src/core/actions) layer (which knows
how to talk to a provider) to a
[`StorageAdapter`](../../../src/core/storage/adapter.ts) (which
knows how to persist threads, messages and profile assignments), so
that callers don't have to wire those pieces together themselves.

It exposes five call shapes:

| Method                | Streams? | Touches storage? | Profile slot           | Action     |
| --------------------- | -------- | ---------------- | ---------------------- | ---------- |
| [`sendWithStream`](#sendwithstream) | ✅ stream | ✅ thread + messages | `Chat` → `Default`     | `chat`     |
| [`regenerateStream`](#regeneratestream) | ✅ stream | ✅ delete + messages | `Chat` → `Default`     | `chat`     |
| [`approveToolCall`](#approvetoolcall) | ✅ stream | ✅ messages | `Chat` → `Default` | resumes `chat` |
| [`denyToolCall`](#denytoolcall) | ✅ stream | ✅ messages | `Chat` → `Default` | resumes `chat` |
| [`send`](#send)               | one-shot | ❌ no writes        | `<actionType>` → `Default` | any registered action |
| [`sendCustom`](#sendcustom)         | both     | ❌ no writes        | `Default`              | `custom`   |

---

## Construction

```ts
import { AIEngine } from "@/core/services";

const engine = new AIEngine({ storage });
```

```ts
type AIEngineDeps = {
  storage: StorageAdapter;
  assignments?: AssignmentsEngine;
  threads?: ThreadsEngine;

  /**
   * Optional pluggable tool source. Tools it returns are auto-executed
   * in-engine when the model picks one — no UI approval round-trip.
   * See {@link ToolsAdapter}.
   */
  toolsAdapter?: ToolsAdapter;

  /**
   * Server-type keys whose adapter tools must be approved in the UI
   * before the engine executes them server-side — vs. the silent
   * auto-exec of every other adapter tool. Use for `SystemToolsSource`:
   * `() => systemToolsSource.getServerTypes()`.
   */
  systemServerTypes?: string[] | (() => string[]);

  /**
   * The tool permission mode assumed while the user has persisted none.
   * Pass the same value as `PreferenceDefaults.toolPermissionMode` when
   * the host overrides that default. Defaults to `"auto"`.
   */
  defaultToolPermissionMode?: ToolPermissionMode;

  /**
   * Names the entry a round is billed to — a `SourceMeta`
   * (`{ id, type?, title? }`). Called once per entry point with the
   * round's context scope and thread; the answer reaches every provider
   * request of the round (chat, tool-call resume rounds, title
   * generation, the built-in image tool) and the built-in web-search
   * requests as the `metadata` object (`source_id` / `source_type` /
   * `source_title`) on the ONLYOFFICE provider. When wired, a
   * caller-supplied `actionArgs.source` is ignored.
   */
  resolveSource?: SourceResolver; // (scope: { entityId?, threadId? }) => SourceMeta | undefined

  /**
   * Automatic history compaction — see "Automatic compaction" below.
   * Off unless `enabled` is true. Static or lazy.
   */
  compaction?: CompactionOptions | (() => CompactionOptions);

  /**
   * Let the model call several tools in one turn — see "Parallel tool
   * calls" in the headless guide. Static or lazy; off by default.
   */
  parallelToolCalls?: boolean | (() => boolean);

  /**
   * Let the model write a program that calls the round's tools — see
   * "Programmatic tool calling" in the headless guide. Static or lazy;
   * off by default.
   */
  programmaticToolCalling?: boolean | (() => boolean);

  /**
   * MCP servers whose starting tools stay loaded where every other MCP
   * tool waits behind the provider's tool search — see "Deferred tools"
   * in the built-in providers guide. Static or lazy; none by default.
   */
  baseToolServers?: string[] | (() => string[]);

  /**
   * Switch the built-in `ask_user_question` tool off for every client:
   * the engine drops it from `actionArgs.tools` on every path (streamed,
   * one-shot `send`, `sendCustom`, regenerate, tool-call resume), so the
   * model is neither offered it nor told about it. Only the built-in
   * definition goes; an MCP server's own tool of the same name, which
   * carries a `serverType`, stays. Static or lazy; off by default.
   */
  disableAskUserTool?: boolean | (() => boolean);
};

type CompactionOptions = {
  enabled?: boolean;              // default true; false turns it off
  threshold?: number;             // share of the window, default 0.8
  keepRecent?: number;            // newest messages kept verbatim, default 4
  defaultContextWindow?: number;  // for a model nobody knows, default 128000
  profileId?: string;             // who writes the summary, default the thread's profile
};
```

Without `resolveSource`, the engine forwards whatever `actionArgs.source`
the caller sent. A server-side host should wire the hook and resolve the
entry itself, so a client can only *name* an entry, never describe one it
cannot see.

The engine is stateless across calls — share one instance per
`AppContext`. All persistence flows through `deps.storage`; swap
that out and the engine works identically against any backend.
Sub-engines (`assignments`, `threads`) default to fresh instances
built from `storage` when omitted.

---

## `sendWithStream`

The full **streaming chat** lifecycle: resolve the `Chat` profile,
open or create the thread, persist the user message, build the
tool list (adapter + built-in web-search / image-generation +
caller-supplied), dispatch the `chat` action, and stream every
event to the caller. The terminal event additionally writes the
assistant's response to storage.

### Signature

```ts
async *sendWithStream(input: SendStreamInput): AsyncGenerator<ChatEvent>;
```

```ts
type SendStreamInput = {
  /** Target thread. Omit to create a new thread with an auto-generated title. */
  threadId?: string;
  userMessage: ThreadMessageLike;
  /** Forwarded to the underlying action. `profile` and `messages` are owned by the engine. */
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;
  /**
   * Opaque scope token (see `WidgetConfig.entityId`). Forwarded to
   * `AssignmentsEngine.resolveForAction` (so storage can return an
   * entity-specific Chat profile) and persisted on a freshly created
   * thread. The engine never inspects the value.
   */
  entityId?: string;
};

type ChatEvent =
  | { type: "message-start"; message: ThreadMessageLike; messageId: string }
  | { type: "message-delta"; message: ThreadMessageLike; messageId: string }
  | { type: "message-end";   message: ThreadMessageLike; messageId: string }
  | { type: "message-incomplete"; message: ThreadMessageLike }
  | {
      type: "tool-call-pending";
      message: ThreadMessageLike;
      idx: number;
      messageId: string;
      threadId: string;
      /** True when `toolName` is in `storage.toolPrefs.allowAlways` — caller skips dialog. */
      autoAllow: boolean;
    }
  | {
      type: "thread-title";
      threadId: string;
      title: string;
      profileId?: string;
    }
  | {
      /** The thread was compacted before this round; `message` is the stored summary. */
      type: "context-compacted";
      threadId: string;
      message: ThreadMessageLike;
      messageId: string;
    };
```

The stream is **transport-agnostic and middleware-free** — every
observable side effect is encoded as a `ChatEvent`. User
middleware (`beforeSend`, `onStreamChunk`, `beforeToolCall`,
`afterToolResult`, `beforeDisplay`, `onError`) runs on the
consumer side, around this generator.

### What it does, step by step

1. **Resolve profile.** Look up
   `storage.assignments.readByType("Chat")`; if nothing is
   assigned, fall back to `Default`. Throw if neither slot is set
   or the resolved ID is missing from `storage.profiles`.
2. **Bootstrap thread.**
   - With `threadId`: read `storage.messages.readByThread(threadId)`
     for prior history, cut at the newest compaction summary if there
     is one (`splitAtCompaction`); persist the new user message; then,
     unless `compaction.enabled` is `false`, measure the history and compact it
     when it is past the threshold — see "Automatic compaction".
   - Without: create a placeholder thread `"New chat"` with a
     fresh id, persist the user message, **yield**
     `thread-title` immediately so the UI can show the placeholder,
     then run [`generateTitle`](../../../src/core/actions/title/index.ts)
     in parallel with the chat stream.
3. **Build tool context.** [`buildToolContext`](../../../src/core/services/ai/tools.ts)
   resolves four sources in parallel:
   - `toolsAdapter?.getTools()` — pluggable adapter (grouped by `serverType`),
   - [`getWebSearchTools(storage)`](../../../src/core/services/web-search/source.ts) — built-in,
   - [`getImageGenerationTools(storage)`](../../../src/core/services/ai/sources/image-generation.ts) — built-in,
   - `storage.toolPrefs.readDisabled()` — user-disabled filter.

   Output: merged tool list (caller-supplied wins on `name`
   collision) and lookup sets used to classify tool calls later.
4. **Dispatch `chat` action.** Build `ActionArgs` from
   `input.actionArgs` plus the resolved `profile`, full message
   history, and merged `tools`.
5. **Drive the provider stream** via [`processStream`](../../../src/core/services/ai/stream.ts):
   - first delta → `storage.messages.create(...)` + emit `message-start`,
   - subsequent deltas → `storage.messages.update(...)` + emit `message-delta`,
   - terminal `isEnd` → emit `message-end` (or `message-incomplete`),
   - unresolved tool call in the terminal message → emit
     `tool-call-pending` with `autoAllow` derived from the tool
     permission mode (`storage.preferences.readToolPermissionMode()`,
     default `"auto"`), `storage.toolPrefs.readAllowAlways()` and the
     tool's `requireApproval` and MCP `annotations` — see `resolveAutoAllow` in
     [`auto-allow.ts`](../../../src/core/services/tools/auto-allow.ts).
   - several calls in one answer → each runs in turn, and the model is
     asked again only after the last one has its result. Equal arguments
     alone never make a call a duplicate (read, switch the document, read
     again are three operations); a call the provider sent twice (same id,
     tool and arguments) runs once, and the calls after the first
     `MAX_TOOL_CALLS_PER_ANSWER` (10) are answered without running —
     `settleExtraToolCalls` in `stream.ts`.
   - a resumed reply that opens by repeating the calls it was just
     answered for (same ids, tools and arguments, in order) keeps their
     saved results instead of running them again; an equal call that
     comes after other calls ran is new work and runs, even under a
     provider that restarts its call ids — `dropReplayedToolCalls`.
6. **Wrap in [`runChatStream`](../../../src/core/services/ai/engine.ts).**
   For every `tool-call-pending`:
   - If the tool came from `toolsAdapter` / built-in source **and is
     not a system tool** → execute server-side via
     [`executeAdapterTool`](../../../src/core/services/ai/tools.ts),
     persist the result, resume the chat with the augmented
     history, and recursively re-enter `runChatStream` so further
     adapter tool calls keep auto-executing.
   - If the tool is a **system tool** (its server type is in
     `deps.systemServerTypes`) and not always-allowed → pass the
     event through flagged `serverExecuted: true`. The consumer shows
     the approval dialog and resumes via `approveToolCall` **with no
     result** — the engine executes it server-side on approve. (When
     always-allowed, it auto-executes like any adapter tool.)
   - Otherwise (user tools from `actionArgs.tools`) — pass the event
     through to the consumer; control returns to await an
     `approveToolCall` / `denyToolCall` follow-up call.
7. **Final title yield** (new threads only): once the inner
   stream exits, await `titlePromise`, persist via
   `storage.threads.update`, and emit a second `thread-title` with
   the real title.

### Errors

`sendWithStream` throws synchronously if profile resolution fails —
no thread is created, no message is persisted. Provider-side
errors surface as `message-incomplete` events; the message is not
written to storage.

#### Error event payload

When `status.reason === "error"`, `status.error` is always a
`ChatErrorPayload` — never a raw `Error`. `Error` instances are
non-serializable (`message` / `stack` / `name` are non-enumerable);
the engine runs every error through `toChatError(err)` before
yielding the event so hosts can pipe the NDJSON stream through
stock `JSON.stringify` and the UI can render `error.message`
without falling back to `[object Object]`.

```ts
type ChatErrorPayload = {
  code: string;     // stable machine-readable kind
  message: string;  // end-user-safe text
  cause?: ChatErrorPayload;
};
```

Canonical `code` values:

| Code | Origin |
|---|---|
| `auth` | HTTP 401/403, `invalid_api_key`, `authentication_error` |
| `model_not_found` | HTTP 404 referring to a model, or `not_found_error` with "model" in the message |
| `rate_limit` | HTTP 429, `rate_limit_error` |
| `timeout` | HTTP 408, or any error whose message mentions "timeout" |
| `network` | `TypeError: fetch failed` / network-class failures |
| `bad_request` | HTTP 400 |
| `context_length_exceeded` | `context_length_exceeded` code, or a provider's "request exceeds the context window" text, whatever the status |
| `server` | HTTP ≥ 500 |
| `not_found` | HTTP 404 (non-model) |
| `aborted` | `AbortError` (caller-supplied signal) |
| `unknown` | everything else |

Stack traces are intentionally stripped from the payload —
keep them in server logs. `toChatError` is exported from
`@onlyoffice/ai-chat` for custom providers / middleware that want
to surface the same shape.

### Example

```ts
const engine = new AIEngine({ storage, toolsAdapter });

for await (const event of engine.sendWithStream({
  userMessage: { role: "user", content: [{ type: "text", text: "Hi!" }] },
  actionArgs: { isReasoning: true, signal: ac.signal },
})) {
  switch (event.type) {
    case "message-delta":
      renderDelta(event.message);
      break;
    case "tool-call-pending":
      // event.autoAllow tells you whether to skip the approval dialog.
      // Execute the tool yourself, then call engine.approveToolCall(...).
      break;
    case "thread-title":
      console.log("title:", event.title);
      break;
  }
}
```

---

## Tool-call lifecycle

Tool calls fall into two paths depending on where the tool came
from:

**Adapter / built-in tools** (web-search, image-generation, anything
contributed by `toolsAdapter`):

```
sendWithStream
  → tool-call-pending (intercepted by runChatStream)
  → executeAdapterTool (callTool + persist result)
  → resumeChat → new processStream
  → runChatStream recurses
```

The consumer never sees `tool-call-pending` for these — execution
is fully server-side.

**User tools** (anything in `actionArgs.tools` not also in the
adapter / built-in lists):

```
sendWithStream → tool-call-pending → consumer
                                       │
                                       ├─ executes the tool
                                       │
                                       ├─ approveToolCall(result)  → resumeChat → stream
                                       │
                                       └─ denyToolCall()           → resumeChat → stream
                                            (result = "User deny tool call")
```

The consumer is responsible for the actual dispatch and for any
`beforeToolCall` / `afterToolResult` middleware. The engine just
persists the supplied result and resumes.

---

## `regenerateStream`

```ts
async *regenerateStream(input: RegenerateStreamInput): AsyncGenerator<ChatEvent>;
```

```ts
type RegenerateStreamInput = {
  threadId: string;                          // must already exist
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;
  entityId?: string;
};
```

Re-rolls the latest assistant reply in an existing thread. Reads
the persisted history via `storage.messages.readByThread`, finds
the last `user` message, deletes every trailing message
(`storage.messages.delete` per id — covers later turns and extra
hops), and streams a fresh reply through the same
`processStream` + `runChatStream` pipeline as `sendWithStream`.

### Reply versions

The replaced reply is not thrown away. The new reply carries it — and
any versions it carried itself — in `metadata.custom.replyVersions`
(`{ index, others }`, see
[`reply-versions.ts`](../../../src/core/services/ai/reply-versions.ts)):
the message's own content is always the version shown and sent as
history, `others` holds the rest oldest first with a gap at `index`.
The UI draws them as `‹ 1/2 ›` under the reply while it is the thread's
last message; switching rewrites the message through
`threads.updateMessage`, so the next round answers the chosen version.
A headless host reads and switches versions with `getReplyVersions`,
`getReplyVersionPosition` and `selectReplyVersion`, exported from
`./services`.

- An errored reply, an empty one, and one paused on an unresolved tool
  call are dropped rather than kept — every version is checked, so an
  errored regeneration the user switched away from goes on the next
  Regenerate as well.
- The old reply's row stays until the new reply has content (the first
  event whose message shows any text, reasoning, tool call or file) or
  the round ends. An empty opening chunk — Anthropic's `message_start`,
  a role-only first delta — is not enough. The attachments the kept versions
  reference (generated images) move to the new message
  (`attachments.updateManyByIds`) and the row is deleted; a dropped
  version's attachments go with the row. The hand-off runs beside the
  stream, and a failed delete is logged rather than ending the round.
- A round that stores nothing leaves the old reply in place. One stopped
  before its first token stores an empty shell — the provider's
  `cancelled` message, or just the opening chunk when the consumer stops
  reading or the stream throws: the engine deletes that shell and does
  not yield a cancelled shell's `message-incomplete`, so the thread keeps
  the old reply.
- Only the turn's single reply is versioned. A turn stored as several
  rows (tool hops as separate messages, as older threads keep them) is
  re-rolled without versions, and regenerating an older turn still
  deletes the turns after it.
- `message-delta` events carry the message without
  `replyVersions` — every chunk would otherwise resend them. Storage
  writes, `message-start` and the terminal events keep them; the UI
  carries them over onto the deltas it shows.

Skips the title-generation / placeholder-thread branch of
`sendWithStream` — `regenerateStream` only operates on a thread
that already exists. Returns silently (no events) when the thread
has no `user` message.

The user message itself is **not** deleted or re-created — its
storage row, attachments, and id are left intact, so the regenerated
reply lands against the same prompt with no extra writes.

### Example

```ts
for await (const event of engine.regenerateStream({
  threadId: "t-42",
  actionArgs: { isReasoning: true },
})) {
  if (event.type === "message-end") {
    console.log("fresh reply:", event.message);
  }
}
```

The UI ships this wired into `ActionBarPrimitive.Reload` under
each assistant message, with a programmatic
[`useMessages().regenerate(parentIndex)`](../../ui/hooks.md#usemessagesisready)
on top for hosts that need to trigger it from elsewhere.

---

## `approveToolCall`

```ts
async *approveToolCall(input: ApproveToolCallInput): AsyncGenerator<ChatEvent>;
```

```ts
type ApproveToolCallInput = ToolCallData & {
  result: unknown;
  /** Persist `toolName` to `storage.toolPrefs.allowAlways`. */
  allowAlways?: boolean;
  /** Args rewritten by `beforeToolCall` middleware; omit when unchanged. */
  args?: ReadonlyJSONObject;
};
// `ToolCallData` carries the original `actionArgs` and `entityId` —
// when `allowAlways: true` is combined with a non-empty `entityId`,
// the auto-approve token is written to the entity-scoped allow list,
// not the global one.
```

Persists `result` onto the assistant message that issued the call
and resumes the chat. Wrapped in `runChatStream` so any further
adapter tool calls in the resumed round still auto-execute.

The call is read from storage, not from the request. When the
consumer's `beforeToolCall` middleware rewrote the arguments, send
them as `args`: the engine puts them on the stored call first, so a
server-executed (system) tool runs with them and the history shows
what actually ran.

When `allowAlways: true`, the engine appends the prefixed tool
name to `storage.toolPrefs.allowAlways`; subsequent rounds surface
`tool-call-pending` with `autoAllow: true` and the consumer skips
the dialog — in every permission mode, `"ask"` included.

## `denyToolCall`

```ts
async *denyToolCall(input: DenyToolCallInput): AsyncGenerator<ChatEvent>;
```

```ts
type DenyToolCallInput = ToolCallData;
```

Same as `approveToolCall` but the persisted result is the literal
string `"User deny tool call"` — no consumer-supplied value, no
allow-list write.

---

## `send`

Run **any registered action** against a single user message, no
thread, no history, no persistence. Useful for one-off calls like
"summarize this selection", "translate this paragraph", "describe
this image".

### Signature

```ts
async send(input: SendInput): Promise<ThreadMessageLike>;
```

```ts
type SendInput = {
  /** Determines both the assignment slot and the action function invoked. */
  actionType: ActionType;
  userMessage: ThreadMessageLike;
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;
  /**
   * Opaque scope token forwarded to
   * `AssignmentsEngine.resolveForAction`. Storage decides whether to
   * apply it (typically only for `ActionType.Chat`).
   */
  entityId?: string;
};
```

### Action support matrix

`send` dispatches to the right action by `actionType`:

| `ActionType`      | Action function   | Module                                      |
| ----------------- | ----------------- | ------------------------------------------- |
| `Chat`            | `chat` (drained)  | [`chat/`](../../../src/core/actions/chat) — streams to terminal, returns the final message |
| `Summarization`   | `summarize`       | [`summarization/`](../../../src/core/actions/summarization) |
| `Translation`     | `translate`       | [`translation/`](../../../src/core/actions/translation)     |
| `TextAnalyze`     | `analyzeText`     | [`text-analyze/`](../../../src/core/actions/text-analyze)   |
| `ImageGeneration` | `generateImage`   | [`image-generation/`](../../../src/core/actions/image-generation) |
| `OCR`             | `recognizeText`   | [`ocr/`](../../../src/core/actions/ocr)     |
| `Vision`          | `describeImage`   | [`vision/`](../../../src/core/actions/vision) |

`Default` is **not** a destination action — it's a fallback profile
slot. Calling `send({ actionType: "Default", … })` throws.

`Chat` is special: there's no sync `chat` function, so `send`
drains the streaming action through
[`drainToFinal`](../../../src/core/services/ai/actions.ts) and
returns the terminal `responseMessage`. If the stream ends without
an `isEnd` event, `drainToFinal` throws
`"Streaming action produced no terminal result"`.

### What it does

1. **Resolve profile.** Look up
   `storage.assignments.readByType(actionType)` with `Default`
   fallback. Throws on missing assignment or missing profile.
2. **Build args.** `messages: [userMessage]` — single-turn, no
   thread history.
3. **Dispatch.**
   - `Chat` → `drainToFinal(chat(args))`.
   - any other registered type → `runSync(actionType, args)`.
4. **Return the message.** No write to `storage.messages`,
   `storage.threads`, or anywhere else.

### Errors

- `"No profile assigned to ActionType.<X> and no usable default set"` —
  neither the specific slot nor `Default` is set.
- `"Assigned profile not found: <id>"` — the assignment row
  references a profile that has been deleted out of band.
- `"No action registered for ActionType.<X>"` — `actionType` is
  outside the table above (e.g. `Default`).
- `"Streaming action produced no terminal result"` — only for
  `Chat`, when the stream closes without an `isEnd` event.

### Example

```ts
const engine = new AIEngine({ storage });

// Summarize, no thread state changes
const summary = await engine.send({
  actionType: "Summarization",
  userMessage: { role: "user", content: [{ type: "text", text: longArticle }] },
});

// One-shot chat (uses the streaming action under the hood, drained for you)
const reply = await engine.send({
  actionType: "Chat",
  userMessage: { role: "user", content: [{ type: "text", text: "Hello" }] },
  actionArgs: { signal: ac.signal },
});
```

---

## `sendCustom`

A **free-form, one-turn** call against the `Default` profile with a
caller-supplied system prompt. Mode is chosen at call time via
`isStream`. Unlike `send`, the prompt isn't baked-in; unlike
`sendWithStream`, there's no thread.

### Signature

```ts
sendCustom(
  input: SendCustomInput
): AsyncGenerator<SendMessageResult> | Promise<ThreadMessageLike>;
```

```ts
type SendCustomInput = {
  isStream: boolean;
  systemPrompt: string;
  userMessage: ThreadMessageLike;
  actionArgs?: Omit<ActionArgs, "profile" | "messages">;
};
```

The return type is a runtime union — TypeScript can't infer it
from a value-level boolean. Either narrow with a literal-type
helper, or branch on `isStream` and assert the branch you took:

```ts
const result = engine.sendCustom({
  isStream: false,
  systemPrompt: "Be concise.",
  userMessage: { role: "user", content: [{ type: "text", text: "..." }] },
}) as Promise<ThreadMessageLike>;
```

### What it does

1. **Resolve `Default` profile.** Skips per-action assignment
   slots and goes straight to `storage.assignments.readByType("Default")`.
2. **Build args.** `messages: [userMessage]`, plus `systemPrompt`.
3. **Dispatch the `custom` action.**
   - `isStream: true` → returns the action's `AsyncGenerator<SendMessageResult>`.
   - `isStream: false` → `customSync` returns a single
     `{ role: "assistant", content: [{ type: "text", text }] }`.

No persistence in either mode.

### When to use it

- Quick, prompt-driven utility calls that don't fit one of the
  named `ActionType`s (e.g. "rewrite in formal tone", "extract
  questions only").
- Power-user features that take an end-user prompt and run it
  against the same profile the rest of the app is using.

For task-specific, app-owned prompts (summarize, translate, …),
prefer `send` — the prompt lives in the action module and stays
consistent across callers.

---

## System-prompt overrides on baked-in actions

Every action with a baked-in system prompt accepts an optional
override through `actionArgs.prompt`:

```ts
type SystemPromptOverride =
  | { mode: "replace"; text: string }
  | { mode: "append"; text: string };
```

| Mode      | Effect                                                     |
| --------- | ---------------------------------------------------------- |
| omitted   | Use the action's baked-in prompt verbatim                  |
| `replace` | Drop the default, use `text` instead                       |
| `append`  | Keep the default, append `text` after a blank line         |

The override is wired into `chat`, `summarize`, `translate`,
`analyzeText`, `generateImage`, `recognizeText`, `describeImage`
and `generateTitle`. The `custom` action ignores it — it already
takes a raw `systemPrompt: string`.

```ts
// Replace the default summary prompt
await engine.send({
  actionType: "Summarization",
  userMessage,
  actionArgs: { prompt: { mode: "replace", text: "Summarise in Russian." } },
});

// Append a constraint to the default chat prompt
for await (const ev of engine.sendWithStream({
  userMessage,
  actionArgs: { prompt: { mode: "append", text: "Always respond in formal Polish." } },
})) {
  /* … */
}
```

The exact resolution logic lives in
[`actions/system-prompt.ts`](../../../src/core/actions/system-prompt.ts):

```ts
function resolveSystemPrompt(defaultPrompt, override) {
  if (!override) return defaultPrompt;
  if (override.mode === "replace") return override.text;
  return `${defaultPrompt}\n\n${override.text}`;
}
```

---

## Automatic compaction

A long thread eventually fills the model's context window. The engine
(unless `compaction.enabled` is `false`) folds the older part of the thread
into a summary before the round that would overflow, and keeps sending
the summary in place of what it covers.

**Measure.** The size of the request about to be sent is the usage the
provider reported for the last round (`metadata.steps[].usage` on the
newest assistant message, prompt plus completion) plus a length-based
estimate of what came after it; without a reported usage — a local
server, a backend that sends none — it is a pure estimate (about four
characters per token, a flat figure per attachment). A usage reported
before the summary in front of it was made is not trusted: it measured
the history the summary has since replaced.

**Window.** `profile.contextWindow`, which the profile editor copies
from the catalogue (OpenRouter and the ONLYOFFICE route report
`context_length`); else the id-based table
([`core/providers/context-window.ts`](../../../src/core/providers/context-window.ts),
`getContextWindow(type, model)`); else `defaultContextWindow`.

**Fold.** Past `threshold × window`, everything but the newest
`keepRecent` messages — extended back to the nearest user turn where
there is one, so a tool round stays with the question that started it —
is sent to the
profile's model (or `profileId`'s) in one `sendMessageSync` call with
the [compaction prompt](../../../src/core/actions/compaction/prompt.ts),
as text: tool rounds the way the fallback tool protocol writes them,
attachments as a placeholder. The round's own user message is never
folded. An earlier summary at the front of the history is folded into
the new one.

**Store.** The recap is persisted as an ordinary message of the thread —
user role, text content, and the marker in `metadata.custom.compaction`
(`coversUntil`: the id of the last covered message; `coveredCount`,
`estimatedTokens`, `contextWindow`, `compactedAt`). It lands after the
user message of the round, so a host's storage needs no new column: the
message is the record. The engine yields `context-compacted` with the
stored message, then streams the reply. The UI appends the message and
draws it as a divider ("Earlier messages were compacted", with the recap
behind a toggle).

**Send.** From then on every full-history read — `sendWithStream`,
`regenerateStream`, a tool-call resume — sends the newest summary first
and then the messages after `coversUntil`, older summaries left out. A
regenerate deletes the tail after the re-rolled user message as before,
except a summary that covers only turns before it, which survives; a
rewind past a summary's covered stretch drops it. A summary that ends on
the re-rolled user message itself is dropped too: kept, it would fold the
question away and leave the request with no user turn to answer. Both `sendWithStream`
and `regenerateStream` run the measure, so a thread that outgrew its
summary is compacted again.

**Failure.** A summary request that fails, or a storage write that
errors, is logged and the round goes ahead on the full history — the
outcome without compaction. The prompt cache of the provider misses once
after a compaction, since the prefix changed.

It is on by default. `<AIChatWidget compaction={false} />` switches it off
for the widget's in-process engine (`compaction={{ threshold: 0.7 }}` for
the knobs).

A headless host that keeps its own history (no `AIEngine`) can run the
same decision through
[`compactHistory`](../actions/actions.md#compacthistory) from
`core/actions`, which is storage-free.

---

## Internal helpers

The engine's three public methods are intentionally short — most of
the work lives in collaborators in the same folder. You shouldn't
need to call them directly, but knowing where the logic is helps
when reading or extending the engine.

| File                                                                           | Exports                                | Role |
| ------------------------------------------------------------------------------ | -------------------------------------- | ---- |
| [`engine.ts`](../../../src/core/services/ai/engine.ts)                          | `AIEngine`                             | Public class — `sendWithStream` / `approveToolCall` / `denyToolCall` / `send` / `sendCustom`, plus the private `runChatStream` interceptor for adapter tool calls. |
| [`types.ts`](../../../src/core/services/ai/types.ts)                            | `AIEngineDeps`, `SendStreamInput`, `SendInput`, `SendCustomInput`, `SendResult`, `ApproveToolCallInput`, `DenyToolCallInput`, `ToolCallData`, `ChatEvent` | Type definitions for every public input / output |
| [`stream.ts`](../../../src/core/services/ai/stream.ts)                          | `processStream`, `persistTerminal`     | Drive a `SendMessageResult` stream end-to-end into `ChatEvent`s. Persist deltas + terminal message; emit `tool-call-pending` with `autoAllow` set from the permission mode, `storage.toolPrefs` and the tool's `requireApproval`. |
| [`tool-call.ts`](../../../src/core/services/ai/tool-call.ts)                    | `ToolCallPart`, `readToolCall`, `readToolCallArgs`, `replaceContentPart`, `patchToolCallArgs`, `patchToolCallResult`, `resumeChat` | Tool-call message-part helpers + `resumeChat` (persists result, resumes a fresh `processStream` merged into the same assistant bubble). |
| [`tools.ts`](../../../src/core/services/ai/tools.ts)                            | `ToolContext`, `buildToolContext`, `executeAdapterTool`, `resolveToolSource`, `mergeToolsByName` | Tool-list aggregation and adapter-tool dispatch. Used by `sendWithStream` / `approveToolCall` / `denyToolCall`. |
| [`compaction.ts`](../../../src/core/services/ai/compaction.ts)                  | `DEFAULT_COMPACTION`, `resolveCompactionOptions`, `resolveContextWindow`, `compactThread` | The compaction decision of one round: resolve the options and the window, run `compactHistory`, persist the summary, build the `context-compacted` event. |
| [`base-tools.ts`](../../../src/core/services/ai/base-tools.ts) | `readBaseTools`, `withBaseTools`, `pinBaseTools` | The base tools of a thread (`metadata.custom.baseTools`): the tools a server named in `baseToolServers` listed by the thread's first round, kept loaded while the rest of its tools are deferred. |
| [`reply-versions.ts`](../../../src/core/services/ai/reply-versions.ts)          | `getReplyVersions`, `getReplyVersionPosition`, `selectReplyVersion`, `findReplacedReply`, `versionsForRegenerate`, `stampReplyVersions` | The versions Regenerate keeps of a reply (`metadata.custom.replyVersions`): which row is replaced, what is kept, how a version is switched, and the delta-transport strip / carry helpers. |
| [`sources/image-generation.ts`](../../../src/core/services/ai/sources/image-generation.ts) | `getImageGenerationTools`, `callImageGenerationTool`, `IMAGE_GENERATION_TYPE` | Built-in image-generation source — `getTools` gated by an explicit `ActionType.ImageGeneration` assignment; `callTool` resolves the profile + provider at call time. |
| [`actions.ts`](../../../src/core/services/ai/actions.ts)                        | `runSync`, `drainToFinal`, `SYNC_ACTIONS` | Sync-action registry keyed by `ActionType`; helper that drains a stream to its terminal message. |
| [`custom.ts`](../../../src/core/services/ai/custom.ts)                          | `runCustomStream`, `runCustomOnce`     | Build `CustomArgs` against the `Default` profile (resolved via `AssignmentsEngine`) and dispatch `custom` / `customSync`. |
| [`index.ts`](../../../src/core/services/ai/index.ts)                            | barrel                                 | Re-exports `AIEngine` and the public types |

Built-in web-search lives in
[`core/services/web-search/source.ts`](../../../src/core/services/web-search/source.ts) —
in the same folder as `WebSearchEngine` (config persistence) so
both pieces of the feature stay together.

Profile resolution and thread bootstrap are delegated to
[`AssignmentsEngine`](./assignments-engine.md) and
[`ThreadsEngine`](./threads-engine.md). `AIEngine` constructs them
from `storage` by default; pass your own through `AIEngineDeps`
to share instances.

---

## Persistence semantics — at a glance

| Trigger                                                  | Storage write                                                |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `sendWithStream`, new thread                             | `threads.create("New chat", profileId)`, `messages.create` (user) |
| `sendWithStream`, existing thread                        | `threads.appendUserMessage` (touches thread + persists user) |
| `sendWithStream` / `regenerateStream`, compaction        | `messages.create` (the summary, after the user message)      |
| `sendWithStream`, first delta                            | `messages.create` (assistant placeholder)                    |
| `sendWithStream`, subsequent deltas / terminal           | `messages.update` (assistant)                                |
| `sendWithStream`, new thread, after stream ends          | `threads.update(threadId, generatedTitle)`                   |
| `approveToolCall`, `allowAlways: true`                   | `toolPrefs.upsertAllowAlways([...prev, toolName])`           |
| `approveToolCall` / `denyToolCall`, resume               | `messages.update` (writes `result` onto the tool-call part)  |
| Adapter / built-in tool intercepted by `runChatStream`   | Same as above (executes server-side, then resumes)           |
| Provider-side error → `message-incomplete`               | *no write*                                                   |
| `send`                                                   | *no write*                                                   |
| `sendCustom`                                             | *no write*                                                   |

---

## Designing on top of `AIEngine`

- **Thread-aware UI flows** (chat composer, retry, edit-and-resend)
  → `sendWithStream`. Pass a `signal` from an `AbortController`
  if you want stop-streaming UX.
- **Quick actions** that operate on a selection or document and
  return a single answer → `send` with the matching `ActionType`.
- **Power-user prompt boxes** that let the end-user supply a
  system prompt → `sendCustom`.
- **App-wide prompt customizations** (tone, language, domain
  constraints) → bake-in override via `actionArgs.prompt` of mode
  `append` so the action's default logic stays in effect.

When you find yourself writing a fourth code path, prefer adding a
new action (in `actions/`) and a new `ActionType` over expanding
the engine's API — the engine is meant to stay thin.
