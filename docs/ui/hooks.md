# Hooks

Seven React hooks exported from `@onlyoffice/ai-chat/hooks`. Four of
them drive the widget's runtime (lifecycle); three are utilities. All
hooks read state via `useStores()` and so must be rendered inside a
`StoresProvider` (plus `ToolsProvider` for `useServers`).

Inside `AIChatWidget` they are mounted automatically. Use them
directly only when building a custom shell — see
[`pages.md`](./pages.md) for the surrounding provider stack.

```ts
import {
  useMessages,
  useProfiles,
  useServers,
  useThread,
  useDirection,
  useDebouncedCallback,
  usePromptHistory,
} from "@onlyoffice/ai-chat/hooks";
```

## Lifecycle hooks

Each takes an `{ isReady }` flag. Pass `true` once `storage.init()`
has resolved (and any host-side migration has finished).

### `useThread({ isReady })`

Loads threads and prompt templates from `StorageAdapter` into
`useThreadsStore` / `usePromptsStore` once `isReady` flips to
`true`. Threads are scoped by
[`WidgetConfig.entityId`](../../src/widget-config.tsx) — when
the host has bound the widget to an entity, only that entity's
threads are loaded; otherwise the unscoped (global / passthrough)
list is loaded. Re-fires when `entityId` changes. Prompts are
not scoped.

- Returns: nothing (side-effect only)
- Required providers: `StoresProvider`, `WidgetConfigProvider`

### `useProfiles({ isReady })`

Loads profiles from `StorageAdapter` into `useProfilesStore` and
restores per-`ActionType` profile assignments via
`AssignmentsEngine`.

- Returns: nothing (side-effect only)
- Required providers: `StoresProvider`, `ApiProvider`

### `useServers({ isReady })`

Boots the MCP server runtime, syncs `hostToolGroups` from
`ToolsProvider` into the `HostToolSource`, polls `getTools()` every
five minutes, and rebuilds the tool list when the event bus fires
`"tools-changed"` (emitted by `CustomServers`, `WebSearch`, and
`ImageGeneration`).

- Returns: nothing (side-effect only)
- Required providers: `StoresProvider`, `ToolsProvider`

### `useMessages({ isReady })`

The core chat loop. Drives `AIEngine.sendStream`, renders streaming
chunks into `useMessageStore`, persists messages to
`StorageAdapter.messages`, orchestrates tool-call approval, and
emits every `ChatCallbacks` event. The current
[`WidgetConfig.entityId`](../../src/widget-config.tsx) is forwarded
on every `sendWithStream` / `approveToolCall` / `denyToolCall`
call, so a freshly created thread is bound to the entity and
the chat profile is resolved per-entity (if the host has set
one up).

```ts
const { onNew, regenerate, approveToolCall, denyToolCall, answerQuestion } =
  useMessages({ isReady });
```

| Returned | Description |
| --- | --- |
| `onNew(message)` | Submit a new user message (text + attachments). Same entry point the composer's "Send" uses. |
| `regenerate(parentIndex)` | Re-roll the assistant reply that follows `messages[parentIndex]` (a user message). Wired into the built-in `Reload` button under each assistant message — the host can also call it programmatically. No-ops if a stream is already running, the parent isn't a user message, or there's no active thread. |
| `approveToolCall(allowAlways?)` | Approve the pending tool call. Pass `true` to add it to the persistent allow list. |
| `denyToolCall()` | Deny the pending tool call and continue the conversation. |
| `answerQuestion(answers)` | Answer the `ask_user_question` call the open thread waits on: the one the round paused on in this session (`servers` store `pendingQuestion`), else the one restored from the thread's newest message after a reload or a thread switch. Read it with `selectPendingQuestion(useServersStore.getState(), messageViewOf(useMessageStore.getState()))`. `answers` holds one list per question, in the order asked; the round resumes with the tool result pairing each with its question (`{ answers: [{ question, answer }] }`). `null` closes the questions: the "skipped" result is stored on the call and **no round runs** — the model waits for the user's next message. Emits `onToolCallResult` either way. The built-in question panel, shown in place of the composer, calls it; a host rendering its own UI can too. |

- Required providers: `StoresProvider`, `EventsProvider`, `ApiProvider`

## Utility hooks

### `useDebouncedCallback(callback, delay)`

Returns a stable debounced function with a `.cancel()` method that
is auto-cancelled on unmount.

```tsx
const onSearch = useDebouncedCallback(
  (q: string) => performSearch(q),
  300
);
<input onChange={(e) => onSearch(e.target.value)} />;
```

### `usePromptHistory()`

Terminal-style ↑ / ↓ recall for a composer, read straight from the
open thread's own user messages — there is no separate record of
what was sent. A prompt becomes walkable the moment its message is
in `useMessageStore`, so the first send of a brand-new chat is
included, switching threads switches the history, and a new chat
starts empty.

```tsx
const history = usePromptHistory();
// in onKeyDown, once the caret rule says the arrow is ours:
e.preventDefault();
const step = await history.previous(textarea.value);
if (step) composerRuntime.setText(step.text);
```

| Returned | Description |
| --- | --- |
| `previous(currentText)` | Walk one entry towards the past. Resolves `null` at the beginning of the thread. Async because a thread is paginated: a walk that reaches the top of the loaded window pulls the page before it via `loadOlderMessages()` and continues there. |
| `next()` | Walk one entry towards the present. Stepping past the newest entry resolves with the draft that was in the box when the walk began; `null` when not browsing, so the caller leaves ↓ to the textarea. |
| `isBrowsing` | `true` while the box holds a history entry rather than the user's own draft. |
| `reset()` | Abandon the walk — call it when the user edits the draft. |

Attachment-only sends carry no text and are not entries. The
built-in composer claims the arrow only when it isn't stealing caret
movement the user meant: the box is empty, or the caret already sits
at the edge it would move towards with nothing selected.

- Required providers: `StoresProvider`

### `useDirection()`

Returns `{ isRTL, direction }` derived from the active locale.

> Deprecated. `useI18n()` already exposes `isRTL` and `direction`
> alongside the full translation API. See
> [`providers/locales.md`](./providers/locales.md).

### `useSaveImage()`

Returns `(src: string, fileName?: string) => Promise<void>`, which
saves a chat picture the way the widget's own download buttons do:
through `PlatformFileOperations.saveImage(src, defaultName)` when the
host provides it, else through a browser download (see
[adapters.md](../adapters.md)). The name is `fileName` (the viewer
passes an attachment's), else `image-<date>-<time>.<ext>`, the
extension taken from the `data:` URL.
The promise never rejects — a failed save is logged. Exported from the
main entry, for a host that shows pictures in its own viewer
(`WidgetConfig.onOpenImage`, see [README.md](./README.md)).

- Required providers: `PlatformProvider` (throws outside it)

## Context accessor hooks

These are not exported from `@onlyoffice/ai-chat/hooks` but are
exposed on the providers themselves. They are the supported way to
pull a context value from consumer code.

| Hook | Returns | Provided by |
| --- | --- | --- |
| `useStores()` | Full store bundle + selectors | `StoresProvider` |
| `usePlatform()` | `PlatformAdapter` | `PlatformProvider` |
| `useToolsContext()` | `{ servers, hostToolGroups, eventBus }` | `ToolsProvider` |
| `useI18n()` | `{ t, locale, isRTL, direction, changeLocale, … }` | `I18nProvider` |
| `useTheme()` | `{ themeId, themeType, setTheme, … }` | `ThemeProvider` |
| `useComponents()` | Resolved `ComponentOverrides` | `ComponentsProvider` |
| `useImages()` | `{ getImageSrc, getIconComponent, … }` | `ImagesProvider` |
| `useCallbacksManager()` | `CallbacksManager` | `EventsProvider` |
| `useWidgetConfig()` | `WidgetConfig` (UI runtime flags) | `WidgetConfigProvider` |
| `useApi()` | `ServerAPI` | `ApiProvider` |
