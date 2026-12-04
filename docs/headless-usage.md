# Headless Usage

Drive `core/services` engines without rendering `AIChatWidget`. Use
this when you want chat, summarization, OCR, or web-search routed
through the library's profile / assignment / thread machinery from
non-React code (a CLI bot, a server worker, an admin script).

For reference on what each engine does, read
[`core/services/README.md`](./core/services/README.md). For the
storage contract you must implement, read
[`adapters.md`](./adapters.md).

## When to go headless

| Scenario | Use |
| --- | --- |
| Drop-in chat sidebar | `AIChatWidget` |
| Custom shell with library pages | `AIChatWidget` providers + the page exports |
| Bot / cron / admin script | `core/services` engines directly |
| Embed only the settings page | The page export inside your own provider stack |

If you only need programmatic control while keeping the UI, prefer
the [imperative ref](./ui/providers/imperative.md) instead.

## Constructing engines

All ten engines take a `{ storage, … }` deps object. They hold no
per-call state — re-use is safe.

```ts
import {
  AIEngine,
  AssignmentsEngine,
  AttachmentsEngine,
  PreferencesEngine,
  ProfilesEngine,
  PromptsEngine,
  ThreadsEngine,
  ToolsEngine,
  WebSearchEngine,
} from "@onlyoffice/ai-chat/services";
import type { StorageAdapter } from "@onlyoffice/ai-chat/storage";

const storage: StorageAdapter = /* host-supplied */;

const assignments = new AssignmentsEngine({ storage });
// `pagination: true` makes the engine's own full-history reads walk
// storage in cursor pages of 100 (requires a storage that honors the
// count/cursor params on threads.readAll / messages.readByThread).
// Mirror the widget's `enablePagination` prop here.
const threads     = new ThreadsEngine({ storage /*, pagination: true */ });
const profiles    = new ProfilesEngine({ storage, assignments });
const tools       = new ToolsEngine({ storage });
const prompts     = new PromptsEngine({ storage });
const webSearch   = new WebSearchEngine({ storage });
const preferences = new PreferencesEngine({ storage });
const attachments = new AttachmentsEngine({ storage });

const ai = new AIEngine({
  storage,
  assignments,
  threads,
  // toolsAdapter: optional — pluggable runtime tool source
  // pagination: true — paged full-history reads, see ThreadsEngine above
});
```

Sub-services are optional. If you don't pass them, the parent
constructs its own:

```ts
const ai = new AIEngine({ storage });        // builds its own assignments + threads
const profiles = new ProfilesEngine({ storage }); // builds its own assignments
```

## Streaming a chat reply

`AIEngine.sendWithStream` returns an `AsyncGenerator<ChatEvent>`.
Drive it directly:

```ts
import type { ChatEvent } from "@onlyoffice/ai-chat/services";

await storage.init();

const stream = ai.sendWithStream({
  threadId: "thread-1",
  userMessage: {
    role: "user",
    content: [{ type: "text", text: "Summarize the attached doc." }],
  },
  actionArgs: { isReasoning: true /* signal, tools, … */ },
});

for await (const event of stream) {
  switch (event.type) {
    case "message-start":
    case "message-delta":
    case "message-end":
      // event.message is a ThreadMessageLike
      break;
    case "tool-call-pending":
      // event.autoAllow tells you whether the call skips approval: the
      // permission mode, the always-allow list and the tool's
      // requireApproval decide. In headless mode you typically dispatch the tool
      // yourself, then call ai.approveToolCall({ ..., result }).
      break;
    case "thread-title":
      console.log("Auto-titled:", event.title);
      break;
    case "context-compacted":
      // With `compaction.enabled` on the engine: the older turns were
      // folded into event.message, now stored in the thread.
      break;
  }
}
```

A long thread fills the model's context window eventually. `AIEngine`
(unless given `compaction: { enabled: false }`) folds the older
turns into a summary message before the round that would overflow — see
[Automatic compaction](./core/services/ai-engine.md#automatic-compaction).
A host that keeps its own history and calls `chat()` directly runs the
same decision through
[`compactHistory`](./core/actions/actions.md#compacthistory).

See [`core/services/ai-engine.md`](./core/services/ai-engine.md)
for the full input/output schema.

## One-shot actions

For non-conversational calls (summarize, translate, OCR, vision,
analyze, image generation, custom prompt) bypass thread machinery
and call the action directly via `AIEngine.send`:

```ts
import { ActionType } from "@onlyoffice/ai-chat";

const result = await ai.send({
  action: ActionType.Summarization,
  text: "...long article...",
  profileId: profile.id,
});
console.log(result.message);
```

The engine resolves the action's `CapabilitiesUI` mask, picks the
assigned profile (falling back to `Default`), runs the action, and
returns the terminal message.

## Tool calls (optional)

Pass a `toolsAdapter` to `AIEngine` if your bot should expose
tools to the model. The engine resolves `getTools()` server-side
alongside built-in web-search / image-generation, then dispatches
`callTool(...)` automatically when the model picks one — no UI
round-trip. See [`adapters.md`](./adapters.md#toolsadapter) for
the contract.

```ts
import type { ToolsAdapter } from "@onlyoffice/ai-chat";

const adapter: ToolsAdapter = {
  async getTools() {
    return {
      "my-tools": [
        {
          name: "echo",
          description: "Echo input back.",
          inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
          },
        },
      ],
    };
  },
  async callTool(name, args) {
    if (name === "echo") return JSON.stringify({ data: args });
    return JSON.stringify({ error: `Unknown: ${name}` });
  },
};

const ai = new AIEngine({ storage, toolsAdapter: adapter });
```

For tools you'd rather pause and approve manually (e.g. file
writes), pass them through `actionArgs.tools` — those surface as
`tool-call-pending` events for you to handle, and resume via
`ai.approveToolCall({ ..., result })` / `ai.denyToolCall(...)`.

The chat UI uses this to ask clarifying questions. It sends the
built-in `ask_user_question` tool (`ASK_USER_TOOL_DEFINITION`) with every
round. Instead of running anything, it shows up to 4 multiple-choice
questions in a panel in place of the composer and resumes with
`ai.approveToolCall({ ..., result: { answers: [...] } })`. Once answered,
the call is drawn in the thread as a short "question → answer" summary.
While the tool is in the round, the chat action also appends a short rule
to the system prompt (`ASK_USER_PROMPT_SECTION` in
`src/core/actions/chat/ask-user-prompt.ts`) telling the model to ask
through the tool rather than in its reply — even under a host `replace`
prompt.

A headless consumer can offer the same tool with the helpers exported
from `./services` and `./core`, which load no React and run in Node (the
package root exports them too, along with the widget):

```ts
import {
  ASK_USER_TOOL_DEFINITION,
  askUserCallProblem,
  buildAskUserErrorResult,
  buildAskUserResult,
  isAskUserSkipped,
  isAskUserTool,
  readAskUserQuestionsFromCall,
} from "@onlyoffice/ai-chat/services";

// Send it with the round's tools…
const actionArgs = { tools: [...myTools, ASK_USER_TOOL_DEFINITION] };

// …and on `tool-call-pending` for it, ask your user and resume.
if (event.type === "tool-call-pending") {
  const content = Array.isArray(event.message.content) ? event.message.content : [];
  const part = content[event.idx];
  if (part?.type === "tool-call" && isAskUserTool(part.toolName)) {
    const call = {
      threadId: event.threadId,
      messageId: event.messageId,
      idx: event.idx,
      actionArgs,
    };
    const questions = readAskUserQuestionsFromCall(part.args, part.argsText);
    const problem = askUserCallProblem(questions);
    if (problem || !questions) {
      // Nothing to show: let the model correct the call.
      const resumed = ai.approveToolCall({
        ...call,
        result: buildAskUserErrorResult(problem ?? "No question."),
      });
      // …consume `resumed` like the first stream.
    } else {
      const answers = await askMyUser(questions); // string[] per question, or null
      const result = buildAskUserResult(questions, answers);
      if (isAskUserSkipped(result)) {
        // Closed without answering: store the result, start no round. Store
        // it as a string, as the engine stores every result it resumes with:
        // the stored call is replayed to the provider on later rounds.
        const parts = [...content];
        parts[event.idx] = { ...part, result: JSON.stringify(result) };
        await threads.updateMessage(event.messageId, { ...event.message, content: parts });
      } else {
        const resumed = ai.approveToolCall({ ...call, result });
        // …consume `resumed` like the first stream.
      }
    }
  }
}
```

A call is shown only when `askUserCallProblem` finds nothing wrong: at
least one question, at most `ASK_USER_MAX_QUESTIONS` (4) of them, at most
`ASK_USER_MAX_OPTIONS` (4) options each. Otherwise it is answered with an
error result and the round resumes, so the model asks again with a call
that fits. `buildAskUserResult(questions, null)` builds the "closed
without answering" result. Its note tells the model not to guess and to
wait for the user's next message. Like Claude Code's question panel, the
widget only stores that result and does not resume, so closing the
questions costs no model round. The user's next message continues the
thread with the call settled.

Because the tool travels as a caller-supplied tool, it works with every
provider — natively, or through the text tool protocol for profiles with
`canUseTool: false`. On such a profile, though, the chat action drops it
when it is the round's only tool, so a plain chat round is not switched
onto the text protocol for it. The engine pauses on the tool like on any
other caller tool. The widget does not run `beforeToolCall` /
`afterToolResult` middleware for it, since there is nothing to run, but it
does emit `onToolCallResult` with the result. A headless consumer that
does not render the questions just doesn't send the tool; the widget
drops it with `disableAskUserTool`.
The host that owns the engine can switch it off for every client with
`AIEngineDeps.disableAskUserTool` (a boolean or a lazy function): the
engine strips `ask_user_question` from `actionArgs.tools` before the
round, so the model neither sees the tool nor gets the prompt rule — useful
for a server-side engine whose clients would otherwise send it:

```ts
const ai = new AIEngine({ storage, toolsAdapter, disableAskUserTool: true });
```

### Parallel tool calls

By default every provider that has a switch is asked for one tool call
per turn. `parallelToolCalls` releases it, so a model can call several
tools at once (a sub-agent fanning out over a few lookups, say):

```ts
const ai = new AIEngine({ storage, toolsAdapter, parallelToolCalls: true });

// The widget's in-process engine takes the same switch as a prop.
<AIChatWidget parallelToolCalls /* … */ />
```

The engine settles the whole turn before the next provider round.
Adapter-served tools that need no approval run side by side and are
written back together; the calls that need you — tools from
`actionArgs.tools`, system tools awaiting approval — surface as
`tool-call-pending` one at a time, in the order the model emitted them,
and each `approveToolCall` / `denyToolCall` either surfaces the next one
or, once every call has a result, resumes the model. Nothing changes in
how you handle the events. OpenAI (both APIs), Anthropic and Mistral
honour the switch; Gemini always allows parallel calls.

### Programmatic tool calling

Off by default. `programmaticToolCalling` lets the model write a program
that calls the round's tools itself — a loop over many lookups, a few
calls joined and filtered — instead of making every call a round of its
own. The provider runs the code in its sandbox, and only the program's
output reaches the model's context:

```ts
const ai = new AIEngine({
  storage,
  toolsAdapter,
  programmaticToolCalling: true,
});

<AIChatWidget programmaticToolCalling /* … */ />
```

Nothing changes in how you handle the events: the calls a program makes
arrive like any other, run where they always ran, and their results go
back to the program. What to know before switching it on:

- It applies to Anthropic (Opus 4.5, the 4.6 models and newer) and to
  OpenAI over the Responses API from gpt-5.6 on
  (`supportsProgrammaticTools`). On every other profile the switch
  changes nothing.
- A program can only call the tools that run without the approval dialog
  under the user's permission mode: under "auto" the always-allowed ones,
  host tools with `requireApproval: false` and read-only or
  non-destructive MCP tools; under "allow" every tool; under "ask" none,
  so no program is offered. `ask_user_question` and image generation are
  always called directly.
- The model's code and the tool results it handles are processed on the
  provider's side. That is why the switch is the host's to turn. On
  Anthropic the feature is not eligible for zero data retention, and the
  container keeps its data for up to 30 days.
- On Anthropic a program waits about 4 minutes for the result of a call
  and then fails with a timeout, a tool opened to programs goes out
  without `strict` (the API refuses the pair), a program gets the text
  of a tool result but not its pictures, and parallel tool calls are
  allowed for the round
  whatever `parallelToolCalls` says: the API refuses the combination
  otherwise.
- The reply stores the program as a `tool-call` part named `run_program`
  (`RUN_PROGRAM_TOOL`): the code in `args.code`, the output in `result`.
  The calls it made follow it as ordinary parts. A program that ended
  without an output is stored as failed, one whose tool call the user
  stopped included.
- What the provider needs to resume or replay a program lives on the
  part's `artifact` (`artifact.program`, and `artifact.caller` on the
  calls it made). A `StorageAdapter` has to return `artifact` the way it
  was written: without it the engine reads the program back as an
  ordinary call nobody answered.
- The widget draws a program as one row: the last call's label while it
  runs, the number of calls once it is done. Opened, it lists the calls
  as their usual cards (`toolResultRenderers` included), then the code
  and the output. A headless UI can group them the same way: a call's
  `artifact.caller` is the `toolCallId` of its program.

### System (server-side) MCP tools

`SystemToolsSource` is a built-in `ToolsAdapter` that connects to
host-configured MCP servers (HTTP transport) entirely server-side:
it enumerates and executes their tools in-engine, so credentials in
`headers` never reach the browser. Unlike other adapter tools, system
tools **pause for UI approval** before running (unless the permission
mode lets them through — see `resolveAutoAllow`)
— the engine still executes them on the server once approved.

```ts
import {
  AIEngine,
  ToolsEngine,
  SystemToolsSource,
  composeToolsAdapters,
} from "@onlyoffice/ai-chat";

// One shared instance — wired into both engines.
const systemTools = new SystemToolsSource({
  servers: {
    weather: {
      url: "https://mcp.example.com/weather",
      headers: { Authorization: "Bearer <secret>" },
    },
  },
  // fetch: customFetch, // optional — defaults to global fetch
});

const ai = new AIEngine({
  storage,
  // Merge with your own adapter (host tools, etc.); each source keeps
  // its own server-type keys.
  toolsAdapter: composeToolsAdapters(systemTools, myHostAdapter),
  // Marks these server types as "approve in the UI, execute on server".
  systemServerTypes: () => systemTools.getServerTypes(),
});

// Expose the already-enumerated list to the widget in a single fetch
// so it can render permission cards. Reuses the same source instance.
const tools = new ToolsEngine({ storage, systemToolsSource: systemTools });
```

The widget fetches the list via `ToolsEngine.listSystemTools` (route
`tools/list-system-tools`) — system servers never touch
`storage.mcpServers`, so they stay out of the JSON config editor and
can't be deleted from the UI. Per-tool enable/disable works through
the normal `setDisabled` flow.

> Transport is HTTP-only. `listSystemTools` is a new entry in
> `DEFAULT_TOOLS_ROUTES`: if your route layer binds every entry to a
> controller handler, add a `listSystemTools` handler or startup will
> fail on the missing route.

### MCP protocol

Both MCP clients, the server-side one behind `SystemToolsSource` and the
widget's own for custom servers, follow the
[2025-06-18 revision](https://modelcontextprotocol.io/specification/2025-06-18):

- `initialize` asks for `2025-06-18` with no optional client
  capabilities. A server may answer with `2025-03-26` or `2024-11-05`; a
  server that refuses `initialize` or answers with any other revision is
  dropped. `notifications/initialized` follows every successful
  `initialize`.
- Over Streamable HTTP every POST sends
  `Accept: application/json, text/event-stream`, and every request after
  `initialize` carries `MCP-Protocol-Version` with the negotiated
  revision and, for a stateful server, `Mcp-Session-Id`. Responses are
  read as JSON or as an SSE stream.
- Request ids are unique within a session.

### Live progress of a running tool

A tool that works for a while (a sub-agent, a long MCP job) can report
its progress, and the chat shows it under the tool card until the
result arrives. Progress follows
[MCP progress](https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/progress)
end to end, with the names the MCP TypeScript SDK uses. It is off by
default; switch it on where tools run:

```ts
// Tools the engine runs: adapter and system (server-side MCP) tools.
const ai = new AIEngine({ storage, toolsAdapter, toolProgress: true });

// Tools the widget runs itself: host tools and custom MCP servers. The
// prop also switches the in-process engine on.
<AIChatWidget toolProgress /* … */ />
```

While it is on, every call gets an `onprogress` callback (the SDK's
`ProgressCallback`), which takes a `Progress`: the params of
`notifications/progress` without the token.

```ts
interface Progress {
  progress: number; // increases with each notification, may be fractional
  total?: number; // when known
  message?: string; // human-readable description of the current step
}
```

Each source reports through it:

- a `ToolsAdapter` reads `options.onprogress` in
  `callTool(name, args, entityId, options)`;
- a host tool reads it in `handler(args, options)`;
- an MCP server (system or custom, HTTP or stdio) gets the request id as
  `_meta.progressToken` with `tools/call` (ids are unique per call), and
  its `notifications/progress` for that token are passed on as they
  arrive; an HTTP response is read as a stream for that.

```ts
const adapter: ToolsAdapter = {
  getTools: async () => ({ jobs: [reportTool] }),
  async callTool(name, args, entityId, options) {
    options?.onprogress?.({ progress: 1, total: 2, message: "Collecting the data" });
    const data = await collect(args);
    options?.onprogress?.({ progress: 2, total: 2, message: "Building the report" });
    return build(data);
  },
};
```

A stdio call follows the MCP timeout rules: the 30-second wait restarts
on each progress notification but never runs past 10 minutes in total,
and a call that times out is cancelled with `notifications/cancelled`.
A caller that knows its job takes longer moves the total with
`maxTimeoutMs` (below); the 30-second wait stays, so such a tool has to
keep reporting progress.

The notifications travel on the pending tool-call part as
`artifact: { progress: Progress[] }`, one entry per distinct `message`
(a notification that repeats the last message, or has none, updates the
numbers of the last entry), the newest 40 kept. The engine streams them
as `message-delta` events, coalescing a burst into one; the widget
patches its own message. A host that streams the events itself can set
the same field. The card draws one step per entry and, when the tool
gives a `total`, the share done on the current one. The progress is only
for display: it never reaches the model, is not persisted, and is gone
once the call has a `result`.

### Answering a message in the host (`interceptSend`)

A host that knows what a message asks for, such as a "Translate PDF"
card whose tool is known in advance, can answer it without the agent:
no tool list, no agent prompt, no round spent on picking the tool.
`WidgetConfig.interceptSend` (also an `<AIChatWidget>` prop) is asked
once per message the user sends, after the `beforeSend` middleware and
after the user's bubble is on screen, before the servers and the tools
are read. Stop works while it runs.

```ts
<AIChatWidget
  toolProgress
  interceptSend={async ({ text, files, history, signal }) => {
    if (!isTranslateCard(history, text)) return null; // the agent, as usual
    const target = languageIn(text);
    if (!target) {
      return { reply: { mode: "replace", text: "Ask which language to translate into. One sentence." } };
    }
    return {
      call: {
        title: "Translate PDF",
        args: { file: files[0]?.title, to: target },
        run: (args, { signal, onProgress, servers }) =>
          servers.callTools("docbuilder-tools", "pdf_translate", args, {
            signal,
            onprogress: onProgress,
            unlisted: true,
            meta: { scenario: true },
            maxTimeoutMs: 60 * 60 * 1000, // a long PDF takes more than 10 minutes
          }),
        summarize: (result) => ({
          mode: "replace",
          text: `The translation finished with: ${String(result)}. Tell the user in one sentence.`,
        }),
      },
    };
  }}
/>
```

| The host answers | The library |
| --- | --- |
| `null`, or throws (logged) | sends the message to the agent, with the same request as without the hook |
| `{ reply }` | makes one bare request with this system prompt |
| `{ call }` | shows a tool card named `title` without asking the model, runs `run`, then makes one bare request with the prompt `summarize(result)` returns |

A **bare** request (`bare: true` on `sendWithStream` / `approveToolCall`
for a headless caller) carries the system prompt of `actionArgs.prompt`
(no ask-user section, server notes, skills index or `prompt.context`),
no tools, no thread id, and one message: the user message of the round,
its attachments by name, not by content. The thread's history is not
read and nothing is compacted. The thread, the stored messages and the
title of a new thread are as in any round.

The call is stored as a `tool-call` part named `host_call`
(`HOST_CALL_TOOL_NAME`) with its title in
`metadata.custom.hostCall`; `sendWithStream({ seedCall: { title, args } })`
is what stores it and pauses on a `tool-call-pending` event flagged
`hostCall`. It runs without the approval dialog and without the
`beforeToolCall` / `afterToolResult` middleware; `onToolCallResult` is
still fired. `onProgress` draws steps under the card while
`toolProgress` is on.

- `run` throws: the call's result is `{ error }`, the round ends with an
  error, and neither `summarize` nor the model is called.
- Stop during `run`: the result `run` settles with is stored (or
  `{ cancelled: true }` when it rejects) and the model is not asked. Pass
  `signal` on to whatever `run` awaits.
- The page is reloaded during `run`: the call stays without a result in
  storage and is shown as interrupted, not as running. A host that draws
  its own list from storage passes each message through
  `closeInterruptedHostCalls` for the same effect (exported from the
  package root with `HOST_CALL_TOOL_NAME`, `readHostCall` and
  `isHostCallPart`).
- Another thread is opened while the host decides or while `run` runs:
  the call still runs and its result is stored, the closing reply is not
  asked for.
- Stop while the host decides, or while the tools are read after it
  passed: nothing is requested and the message is not stored.
- Regenerating a reply made this way asks the agent, not the hook.

Nothing of this reaches the agent's cached request head: the call is in
no tool list and the prompts are in no agent prompt. When a later
message goes to the agent, a finished host call is sent as a line of
text, `[Tool "<title>" ran. Arguments: … Result: …]`, the result cut at
4000 characters. The reply of a bare request is marked
(`metadata.custom.bareRound`, or the host call it holds), and compaction
does not take its token usage for the size of the thread.

`servers.callTools` takes four options for such a call next to
`onprogress` (`ToolCallOptions`; host tool groups ignore them):

| Option | Effect on an MCP `tools/call` |
| --- | --- |
| `meta` | merged into `params._meta` next to the `progressToken` |
| `unlisted` | calls a tool the server did not list |
| `signal` | cancels the call: stdio sends `notifications/cancelled`, HTTP aborts the request; the call rejects with an `AbortError` instead of returning an `{ error }` string |
| `maxTimeoutMs` | stdio only: how long the call may run in total, instead of 10 minutes. Progress still has to arrive within every 30 seconds |

## Middleware

Construct a `MiddlewareRunner` and pass it to whichever surface
respects it. In headless mode, you call middleware hooks yourself
around the engine call (or wrap `AIEngine` in your own facade).

```ts
import { MiddlewareRunner, type ChatMiddleware } from "@onlyoffice/ai-chat/middleware";

const logger: ChatMiddleware = {
  beforeSend: async (ctx) => {
    console.log("send:", ctx.text.slice(0, 80));
    return { action: "continue" };
  },
};

const runner = new MiddlewareRunner([logger]);
```

See [`core/middleware/README.md`](./core/middleware/README.md) for
the six hooks and their result shapes.

## Mounting the React shell with custom layout

If you need React UI but not the default `AIChatWidget` shell —
e.g. settings on a dedicated route — pages are exported and can be
mounted inside the same provider stack the widget uses internally.
Build the same `AppContext`, pass it to `createStores`, then render
the page inside the providers chain.

The full provider chain is:

```
EventsProvider
  PlatformProvider
    I18nProvider
      ComponentsProvider
        WidgetConfigProvider
          ApiProvider
            StoresProvider
              ThemeProvider
                ImagesProvider
                  ToolsProvider
                    <Page />
```

See [`ui/pages.md`](./ui/pages.md) for a runnable example and
[`ui/providers/README.md`](./ui/providers/README.md) for what each
provider injects.
