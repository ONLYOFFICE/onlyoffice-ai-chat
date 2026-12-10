# Built-in providers — per-provider reference

> Sources: [`src/core/providers/<name>/`](../../../src/core/providers)

The library ships with 18 built-in provider implementations,
registered import-time in
[`registry.ts`](../../../src/core/providers/registry.ts). All
satisfy the [contract](./providers.md#the-contract) defined in
[`base.ts`](../../../src/core/providers/base.ts).

## Summary table

| Type                | Display name      | Base URL                                              | Parent class           | Streams chat | One-shot text | Image gen | Tools |
| ------------------- | ----------------- | ----------------------------------------------------- | ---------------------- | :----------: | :-----------: | :-------: | :---: |
| `anthropic`         | Anthropic         | `https://api.anthropic.com`                            | `AbstractBaseProvider` | ✅           | ✅            |           | ✅    |
| `openai`            | OpenAI            | `https://api.openai.com/v1`                            | `AbstractBaseProvider` | ✅           | ✅            | ✅        | ✅    |
| `genai`             | Google AI         | `https://generativelanguage.googleapis.com`            | `AbstractBaseProvider` | ✅           | ✅            | ✅        | ✅    |
| `mistral`           | Mistral           | `https://api.mistral.ai`                               | `AbstractBaseProvider` | ✅           | ✅            |           | ✅    |
| `stabilityai`       | Stability AI      | `https://api.stability.ai`                             | `AbstractBaseProvider` |             |               | ✅        |       |
| `onlyoffice`        | ONLYOFFICE AI     | host-supplied (transformed)                            | `OpenAIProvider`       | ✅ (custom SSE) | ✅          | ✅        | ✅    |
| `deepseek`          | DeepSeek          | `https://api.deepseek.com`                              | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `gpt4all`           | GPT4All           | `http://localhost:4891/v1`                             | `OpenAIProvider`       | ✅ (one non-streaming request) | ✅ | ✅        |       |
| `perplexity`        | Perplexity        | `https://api.perplexity.ai/v1`                         | `OpenAIProvider`       | ✅ (Responses API) | ✅      |           | ✅    |
| `groq`              | Groq              | `https://api.groq.com/openai/v1`                       | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `lm-studio`         | LM Studio         | `http://localhost:1234/v1`                             | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `ollama`            | Ollama            | `http://localhost:11434/v1`                            | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `openaicompatible`  | OpenAI Compatible | host-supplied                                          | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `openrouter`        | OpenRouter        | `https://openrouter.ai/api/v1`                          | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `together`          | TogetherAI        | `https://api.together.xyz/v1`                          | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `xai`               | xAI               | `https://api.x.ai/v1`                                   | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `zhipu`             | Zhipu             | `https://open.bigmodel.cn/api/paas/v4`                  | `OpenAIProvider`       | ✅           | ✅            | ✅        | ✅    |
| `external`          | External          | host-supplied (via `PlatformAdapter.externalFetch`)     | delegated via `basedOn` | depends on `basedOn` | depends on `basedOn` | depends on `basedOn` | depends on `basedOn` |

> **Image generation** in this table refers to the optional
> `imageGeneration(args)` method. Most OpenAI-compatible providers
> inherit it from `OpenAIProvider`, which routes to
> `images.generate` on the underlying SDK client. Whether the
> provider's *backend* actually serves that endpoint is a
> different question — only the provider authors know which
> models exist on the other side.

> **Tools** means the provider implements the streaming
> tool-call protocol (i.e. surfaces `tool_use` / `tool_result`
> events from `sendMessage`). Stability AI is image-only and has
> no chat surface at all.

> **GPT4All** serves a narrow slice of Chat Completions and answers
> 400 to `stream: true`, `tools`, any field it does not know and any
> message other than a plain `{ role, content: string }`. Each chat
> round is therefore one non-streaming request without tools, with
> the history reduced to text (tool results become user turns,
> pictures and reasoning are left out) and `max_tokens` set, as the
> server's default cuts a reply off after a few words. The reply is
> replayed through the usual stream handling, so the caller still
> sees `sendMessage` yield. Its models are listed as Chat only, and a
> stored GPT4All profile loses Tools and Vision when the profiles
> store loads it.

> **Perplexity** speaks only its Agent API (`POST /v1/responses`, an
> alias of `/v1/agent`) — Sonar Chat Completions was retired on
> 2026-09-27. The provider answers the Responses probe with `true`
> without a request and forces `useResponsesApi` on every round, so a
> stored profile never falls back to `/chat/completions`; its
> `responsesOnly()` makes the capability probe skip the chat-completions
> attempt, which would only repeat the same request. Model ids are
> `vendor/model`: the routed vendors (`openai/…`, `anthropic/…`,
> `google/…`, `xai/…`) and the open models Perplexity hosts, some as
> `perplexity/…` and some under their maker's prefix
> (`moonshotai/kimi-k3`). The hosted models' reasoning, Vision and
> context-window rules match by family, whatever the prefix; their
> larger windows are served for Perplexity profiles only
> (`perplexity/context-window.ts`, through the registry's
> `getContextWindow`). The docs declare no authentication on
> `GET /v1/models`, so the key check sends an empty
> `POST /v1/responses` instead (401 / 403 = bad key, a validation error
> = good key, nothing billed). Its CORS
> allow-list is a fixed set of headers without the OpenAI SDK's
> `X-Stainless-*` telemetry, so the client drops them
> (`perplexity/client.ts`); otherwise a browser refuses the preflight
> and every call ends in "Connection error.".

---

## Anthropic

> Source: [`anthropic/`](../../../src/core/providers/anthropic)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `anthropic` |
| SDK                    | `@anthropic-ai/sdk` |
| Parent class           | `AbstractBaseProvider` |
| Streaming              | ✅ via `client.messages.create({ stream: true })` |
| Reasoning              | ✅ — adaptive thinking + `output_config.effort` on 4.6+, a per-level `budget_tokens` before; see [Extended thinking depth](#extended-thinking-depth) |
| Max tokens             | `32000` with reasoning, `30000` without |
| Tools                  | ✅ — `tool_choice: { disable_parallel_tool_use: true, type: "auto" }` |
| `imageGeneration`      | — |
| `checkProvider` strategy | `client.models.list()` round-trip; HTTP `401` → invalidKey, `404` / `cause` set → invalidUrl |

The streaming pipeline lives in
[`anthropic/stream.ts`](../../../src/core/providers/anthropic/stream.ts);
message conversion (assistant-ui shape ↔ Anthropic content
blocks) in [`messages.ts`](../../../src/core/providers/anthropic/messages.ts);
tool conversion in [`tools.ts`](../../../src/core/providers/anthropic/tools.ts).

`info.ts` lists `thinkingModels` so the model picker can highlight
which models support extended thinking.

---

## OpenAI

> Source: [`openai/`](../../../src/core/providers/openai)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `openai` |
| SDK                    | `openai` |
| Parent class           | `AbstractBaseProvider` |
| Streaming              | ✅ via `chat.completions.create({ stream: true })` |
| Reasoning              | ✅ — `reasoning_effort` from the level (`none` … `xhigh`); see [Extended thinking depth](#extended-thinking-depth) |
| Tools                  | ✅ |
| `imageGeneration`      | ✅ — `images.generate({ size, response_format: "b64_json" })`, returns base64 |
| `checkProvider` strategy | `client.models.list()`; OpenAI error code `invalid_api_key` → invalidKey, `404` → invalidUrl |

The streaming step is encapsulated in `getStream(params)` so
subclasses can override transport (the ONLYOFFICE provider does
exactly that). `convertMessages` lives in
[`openai/messages.ts`](../../../src/core/providers/openai/messages.ts);
tools in [`tools.ts`](../../../src/core/providers/openai/tools.ts).
The system prompt is prepended to `messages` rather than passed
as a separate `system` field — that's the OpenAI chat-completions
shape.

`imageGeneration` accepts `width` / `height` and maps to
OpenAI's allow-list of sizes (`256x256`, `512x512`, `1024x1024`,
`1792x1024`, `1024x1792`); falls back to `1024x1024` if either
dimension is omitted.

---

## Google AI (`genai`)

> Source: [`genai/`](../../../src/core/providers/genai)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `genai` |
| SDK                    | `@google/genai` |
| Parent class           | `AbstractBaseProvider` |
| Reasoning              | ✅ — `thinkingLevel` from the level on every thinking model (2.5 and 3.x); off is `thinkingBudget: 0` on 2.5 Flash, the only Gemini with an off switch; see [Extended thinking depth](#extended-thinking-depth) |
| Tools                  | ✅ |
| `imageGeneration`      | ✅ — two routes, see below; returns base64 |

Folder layout matches Anthropic / OpenAI: `client.ts` builds the
SDK client, `messages.ts` / `tools.ts` translate shapes, `stream.ts`
emits `SendMessageResult` events, `models.ts` lists models and
runs the credential check. `image.ts` holds image generation.

Google splits image generation across two incompatible APIs, and
`image.ts` routes on the model id:

- **Imagen** (`imagen-*`) → `models.generateImages`, which accepts an
  `aspectRatio` string. `width` / `height` are mapped to the nearest
  of `1:1`, `3:4`, `4:3`, `9:16`, `16:9`.
- **Gemini-native image models** (`gemini-*-image-*`, marketed as Nano
  Banana) → ordinary `models.generateContent` with
  `responseModalities: ["TEXT", "IMAGE"]`; the image arrives as an
  `inlineData` part. These models expose no size control, so
  `width` / `height` are ignored.

Capability detection follows the same split: Imagen is recognised by
its `predict` / `predictLongRunning` generation method, while Nano
Banana advertises plain `generateContent` and is recognised only by
the `image` segment in its id.

---

## Mistral

> Source: [`mistral/`](../../../src/core/providers/mistral)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `mistral` |
| SDK                    | `@mistralai/mistralai` |
| Parent class           | `AbstractBaseProvider` |
| Reasoning              | ✅ — on/off only: `info.reasoningModels` is a `[sizeHint, modelId][]` table and `resolveReasoningModel` swaps to the Magistral variant for any level above off |
| Tools                  | ✅ |

The reasoning-model swap is unique to Mistral: the user picks a
non-thinking model, but if deep mode is on, the engine picks the
matching `magistral-*` variant from
[`mistral/info.ts`](../../../src/core/providers/mistral/info.ts).

---

## Stability AI

> Source: [`stabilityai/`](../../../src/core/providers/stabilityai)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `stabilityai` |
| Parent class           | `AbstractBaseProvider` |
| `sendMessage`          | ❌ throws `"Stability AI does not support chat"` |
| `sendMessageSync`      | ❌ throws `"Stability AI does not support chat"` |
| `imageGeneration`      | ✅ via raw fetch against the `/v2beta/stable-image/generate/...` endpoints |
| Models                 | Hard-coded in `info.ts` (`sd3`, `core`, `ultra`) — no remote model list call |

The only image-only built-in. Use it through the
[`ImageGeneration`](../../../src/tools/sources/ImageGeneration.ts)
tool source rather than chat actions; profiles using this provider
should not be assigned to chat slots.

---

## ONLYOFFICE AI

> Source: [`onlyoffice/`](../../../src/core/providers/onlyoffice)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `onlyoffice` |
| Parent class           | `OpenAIProvider` |
| Base URL transform     | `<host>` → `<host>/api/2.0/ai/openai/-1/v1` (see `transformBaseUrl` in `index.ts`) |
| Streaming              | Custom — overrides `getStream(params)` to use raw fetch + manual SSE reader (`openSSEStream`) instead of the OpenAI SDK |
| `sendMessageSync`      | Custom override — direct `chat.completions.create({ stream: false })` call against the transformed URL |
| Reasoning              | ✅ — the route proxies OpenRouter one-to-one, so it uses OpenRouter's unified `reasoning` object and per-route table (`openrouter/reasoning.ts`) and, like OpenRouter, stays on `/chat/completions` (no Responses probe); see [Extended thinking depth](#extended-thinking-depth) |

The custom SSE reader exists because the ONLYOFFICE host emits
non-standard error frames inside the SSE stream that the OpenAI
SDK does not surface cleanly. Everything else is inherited from
`OpenAIProvider`.

Two credential fields are specific to this provider. `sessionId` (the
thread id, set by `providerFor` from `ActionArgs.threadId`) is sent as the
`x-session-id` header unless `profile.headers` already carries one. The
request `metadata` object describes the entry the round is billed to:
with `ProviderCredentials.source` set it is `source_id` / `source_type` /
`source_title`; without it the legacy `agent_id` / `agent_title` pair is
derived from `entityId` / `entityTitle`. It is attached to every request
— streaming chat, one-shot actions, image generation — and dropped
entirely when nothing is known.

```json
{ "metadata": { "source_id": "42", "source_type": "Room", "source_title": "Sales" } }
```

---

## OpenAI-compatible thin subclasses

Eleven providers expose an OpenAI-compatible API and ride on
`OpenAIProvider` with minimal overrides — typically just static
identity (`getName`, `getBaseUrl`) and a `getProviderModels` that
points at the provider's model list endpoint.

| Type                | Display name      | Base URL                                              | Folder |
| ------------------- | ----------------- | ----------------------------------------------------- | ------ |
| `deepseek`          | DeepSeek          | `https://api.deepseek.com`                              | [`deepseek/`](../../../src/core/providers/deepseek) |
| `gpt4all`           | GPT4All           | `http://localhost:4891/v1`                             | [`gpt4all/`](../../../src/core/providers/gpt4all) |
| `groq`              | Groq              | `https://api.groq.com/openai/v1`                       | [`groq/`](../../../src/core/providers/groq) |
| `lm-studio`         | LM Studio         | `http://localhost:1234/v1`                             | [`lm-studio/`](../../../src/core/providers/lm-studio) |
| `ollama`            | Ollama            | `http://localhost:11434/v1`                            | [`ollama/`](../../../src/core/providers/ollama) |
| `openaicompatible`  | OpenAI Compatible | (host-supplied — no default)                           | [`openaicompatible/`](../../../src/core/providers/openaicompatible) |
| `openrouter`        | OpenRouter        | `https://openrouter.ai/api/v1`                          | [`openrouter/`](../../../src/core/providers/openrouter) |
| `together`          | TogetherAI        | `https://api.together.xyz/v1`                          | [`together/`](../../../src/core/providers/together) |
| `xai`               | xAI               | `https://api.x.ai/v1`                                   | [`xai/`](../../../src/core/providers/xai) |
| `zhipu`             | Zhipu             | `https://open.bigmodel.cn/api/paas/v4`                  | [`zhipu/`](../../../src/core/providers/zhipu) |

A typical thin subclass:

```ts
class DeepSeekProvider extends OpenAIProvider {
  static override getName() { return deepseekInfo.name; }
  static override getBaseUrl() { return deepseekInfo.baseUrl; }
  static override async getProviderModels(creds) { return listModels(creds); }
}
```

Two things to watch for when extending:

- **`checkProvider` is inherited.** OpenAI-compatible backends
  should respond correctly to `client.models.list()`. If yours
  doesn't (e.g. requires a custom auth header), override
  `checkProvider` and reach for the
  [`ProviderErrors`](./providers.md#providererrors) helpers.
- **Local providers might want `apiKey` left empty.** OpenAI's
  SDK requires *some* string; the convention in this codebase is
  to pass the literal string `"none"` for keyless local backends.
  Folder-level `client.ts` (when present) handles that.

The thin subclasses also inherit `imageGeneration` from
`OpenAIProvider` — meaning the method *exists* on the instance,
but whether the backend serves OpenAI's `/v1/images/generations`
shape is up to that backend. Most don't; for those, either
override `imageGeneration` to throw or use a different provider
(typically `stabilityai`) for image flows.

---

## External

> Source: [`external/`](../../../src/core/providers/external)

| Field                  | Value |
| ---------------------- | ----- |
| Type                   | `external` |
| SDK                    | — (delegated to `basedOn`) |
| Parent class           | `AbstractBaseProvider` |
| Transport              | host-supplied via [`PlatformAdapter.externalFetch`](../../adapters.md#externalfetch) |
| Streaming / sync       | delegated to the inner provider class chosen by `Profile.basedOn` |
| `checkProvider` strategy | delegated to the inner provider |

`ExternalProvider` is a thin delegate: in its constructor it
resolves an inner provider class from `creds.basedOn` (`"openai"`,
`"anthropic"`, `"mistral"` and `"openrouter"` are implemented) and
forwards every call to it. The inner SDK receives
`creds.fetch = PlatformAdapter.externalFetch`, so the host owns every
HTTP request while the library reuses the inner provider's existing
stream / sync / image / models parsers.

The remaining `BuiltinProviderType` values (`genai`, `stabilityai`,
…) are reserved and not yet wired up.

Configuration shape:

```ts
await api.profiles.add({
  name: "Hosted GPT",
  providerType: "external",
  basedOn: "openai",
  baseUrl: "https://api.openai.com/v1",
  modelId: "gpt-4o-mini",
  key: "sk-...",
});
```

Behavioral notes:

- `Profile.useProxy` is ignored for external profiles; the
  external transport is always `externalFetch`.
- `Profile.basedOn` is required at request time. Reserved values
  other than `"openai"` (e.g. `"anthropic"`, `"mistral"`, `"genai"`)
  throw a clear `ExternalProvider: basedOn "<name>" is not supported yet`
  error.
- `imageGeneration` is forwarded only when the inner provider
  implements it; otherwise it throws.

---

## Prompt caching

Every path that can reach Claude marks the request so the model reuses
its static prefix; the markers are pure additions, so a backend that
does not know them sees an otherwise unchanged request.

| Provider | What is sent | Where |
| --- | --- | --- |
| Anthropic | `cache_control: {type: "ephemeral"}` on the last tool, the `system` prompt (sent as a one-block array) and the last message's last cacheable block — three of the four breakpoints the API allows | [`anthropic/cache-control.ts`](../../../src/core/providers/anthropic/cache-control.ts) |
| ONLYOFFICE | OpenAI-format markers on the leading `system` message and the last message that can carry one — never a `tool` message, and past an assistant turn with no text (`tool_calls` only), so a tool round keeps the history before it cached. The route fronts Claude | [`cache-control.ts`](../../../src/core/providers/cache-control.ts) |
| OpenRouter | The same markers, on `anthropic/*` routes only. Every other upstream caches a repeated prefix on its own (OpenAI, DeepSeek, Grok, Gemini 2.5+) or turns a marker into a paid explicit write (Gemini, Qwen, GPT-5.6+), and some reject the block-array `content` the marker needs | [`openrouter/routing.ts`](../../../src/core/providers/openrouter/routing.ts) `isClaudeRoute` |
| OpenAI | `prompt_cache_key` = the thread id (`ProviderCredentials.sessionId`) on chat completions and the Responses API, so the turns of one thread reach the machine holding the cached prefix. Sent to `api.openai.com` only: an edited base URL, an External profile based on OpenAI and the OpenAI-compatible subclasses do not send it — override `cacheKeyFields` in a subclass whose backend honours it | [`openai/index.ts`](../../../src/core/providers/openai/index.ts) |
| External | whatever the `basedOn` provider sends (an External profile based on OpenAI sends no `prompt_cache_key`, its base URL is not OpenAI's) | — |
| Gemini, DeepSeek, Groq, xAI, Zhipu, local servers | nothing — these cache a repeated prefix on their own | — |

A one-shot action (`sendMessageSync`) marks the system prompt only:
every call of the action shares it, while its message is sent once and a
cache write of it, billed at a premium, would never be read back. One-shot
calls carry no tools. The shipped action prompts are far below Claude's
minimum cacheable size, so the marker only takes effect for a long host
override.

The chat engine sends its tool list sorted by name, so the cached prefix
survives a source answering in a different order; a one-shot action sends
the caller's tools as given.

---

## Programmatic tool calling

With `AIEngineDeps.programmaticToolCalling` on, the engine marks the
tools a program may call with `TMCPItem.allowedCallers` (see
"Programmatic tool calling" in the headless guide for which ones), and
the provider turns the marks into its API's fields:

| Provider | Request | Stored in the reply |
| --- | --- | --- |
| Anthropic, Opus 4.5 and the 4.6 models and newer | `allowed_callers: ["direct", "code_execution_20260120"]` on each marked tool, which then goes out without `strict` (the API refuses the pair), plus the `code_execution_20260120` tool; `disable_parallel_tool_use` is off; `container` is sent while a program waits for a call's result. A response that ends with `stop_reason: "pause_turn"` is sent back as it came, up to 8 times in a row, and the reply goes on in the same stream; a pause with no content ends the reply, since sending it back would repeat the request | A `server_tool_use` block of `code_execution` becomes a `run_program` tool-call part, with the container id on `artifact.program`. A `tool_use` the program issued keeps the block's id in `artifact.caller`; its `tool_result` goes back as text, alone in its user message. `code_execution_tool_result` becomes the part's `result` (stdout, then stderr), and the block itself is kept to be sent back. |
| OpenAI, Responses API, gpt-5.6 and newer | `allowed_callers: ["direct", "programmatic"]` on each marked function, plus the hosted `programmatic_tool_calling` tool | A `program` item becomes a `run_program` tool-call part; its `id` and `fingerprint` are kept on the part's `artifact.program`. A `function_call` the program issued keeps the program's call id in `artifact.caller`, and its result goes back with the same `caller`. `program_output` becomes the part's `result`. |
| Every other provider | Marks are cleared before the request | — |

On OpenAI the reasoning items that came in front of a program, of a call
it made and of its output are kept with them (`artifact.program.reasoning`,
`artifact.program.outputReasoning`, `artifact.reasoning` on a call) and
go back in the same places: the API refuses a program sent without the
reasoning it came out of. The same holds for the reasoning in front of a
tool search (`artifact.toolSearch.reasoning`).

A stored program is sent back only to the API that ran it and only while
the request still carries the hosted tool. Otherwise the program part is
left out and its calls are replayed as calls the model made itself, so a
thread moved to another model keeps working.

## Deferred tools and tool examples

Two optional fields of a tool descriptor (`TMCPItem`) reach the providers
that have an API for them; every other provider ignores both.

**`inputExamples`** — sample arguments of a correct call. Anthropic gets
them as `input_examples`. Each example must be valid against the tool's
`inputSchema`: Anthropic refuses the whole request otherwise.

**`deferLoading`** — the tool is held back from the model until the
provider's own tool search finds it, so a long tool list stops costing
context on every round. The engine decides per round:

- Only on a profile whose provider has a tool search: Anthropic from the
  4.5 models on, Haiku left out (it calls deferred tools by a guessed
  name instead of searching, so it gets every tool loaded), and OpenAI over the Responses API from gpt-5.4 on
  (`supportsToolSearch`). On any other profile, the OpenAI-compatible
  providers included, every mark is cleared.
- The tools of MCP servers are deferred, however few the round carries.
  Host tools (the ones that state `requireApproval`) and the built-in
  groups — web search, image generation, skills — stay loaded. A source
  that sets `deferLoading` itself, either way, overrules that for its
  tool.
- The base tools of the servers named in `AIEngineDeps.baseToolServers`
  stay loaded: the tools such a server listed by the first round of the
  thread that saw it. The engine stores their names on that round's user
  message (`metadata.custom.baseTools`) and keeps exactly them loaded on
  every later round, so the cached head of the request does not change
  when the server lists more tools as the conversation goes; the new
  ones are deferred like any other MCP tool.

The search is the provider's: the engine adds no tool of its own and runs
nothing. The provider layer adds the search tool of its API to a request
that defers tools, the API finds and loads them inside the model's turn,
and the reply stores each search as a `tool-call` part named
`search_tools` (`SEARCH_TOOLS_TOOL`): the model's query in `args`, the
found tools as `{ "tools": [{ "name": … }] }` in `result`, and what the
provider needs to send the search back on the part's `artifact.toolSearch`.
Like a program, the part is never surfaced as a call to answer.

| Provider | Request | A stored search |
| --- | --- | --- |
| Anthropic | every tool is sent, deferred ones with `defer_loading: true`, plus the `tool_search_tool_bm25_20251119` tool | A `server_tool_use` block of the search tool becomes the part, and the content of its `tool_search_tool_result` block is kept on `artifact.toolSearch.raw`. Both blocks go back in the assistant turn they came in. |
| OpenAI Responses | every function is sent, deferred ones with `defer_loading: true`, plus the hosted `{ type: "tool_search" }` tool | A `tool_search_call` item becomes the part, its `tool_search_output` the result. They go back as server-run items carrying the found definitions. A `function_call` of a loaded function keeps the `namespace` the API filed it under on `artifact.namespace`. |

A stored search is sent back only to the API that ran it, finished, and
only while the request still defers tools; otherwise the part is left
out, and the calls of the tools it found go back as ordinary calls, so a
thread moved to another model keeps working. A found tool that the
request no longer defers (disabled or disconnected since) is dropped from
the replay, so an old search cannot break later rounds.

A tool that appears while a call runs (an MCP server that lists more
tools after, say, opening a document) arrives deferred, and the model
would not know to search for it. The consumer names such tools in
`ApproveToolCallInput.addedTools` (the widget compares the tool list
before and after every call it runs), the engine keeps them on the call's
`artifact.toolsAdded`, and Anthropic gets a `tool_reference` block for
each one after the call's `tool_result`, which loads the tool the way a
search would. Up to 20 tools per call (`TOOLS_ADDED_LIMIT`); a larger
change is left to the search. If the API answers such a request with a
400, the provider sends it once more without the blocks and stops
sending them to that model. OpenAI has no such block: there the new
tools are found by the hosted search.

As with programs, a `StorageAdapter` has to return `artifact` the way it
was written.

## Usage statistics

Every provider round that reports usage becomes one entry of
`metadata.steps[]` on the assistant message:

```ts
{
  usage: { inputTokens: 12480, outputTokens: 843 },
  stats: {
    cacheReadTokens: 11200,  // part of inputTokens
    cacheWriteTokens: 0,     // part of inputTokens
    reasoningTokens: 512,    // part of outputTokens
    cost: 0.0123,            // only when the provider sent a price
    costUnit: "usd",         // or "credits"
    model: "…",              // the model that answered
    durationMs: 4200,        // measured by the engine
    firstTokenMs: 800,       // measured by the engine
  },
}
```

`usage` is what [compaction](../services/ai-engine.md#automatic-compaction)
reads and always means the whole prompt and the whole output. `stats`
(`StepStats`) is optional and holds only what the transport sent — a field
is absent, never zero, when the provider does not report it:

| Provider | Cache read | Cache write | Reasoning | Price |
| --- | --- | --- | --- | --- |
| Anthropic | `cache_read_input_tokens` | `cache_creation_input_tokens` | `output_tokens_details.thinking_tokens` | — |
| OpenAI (chat completions) | `prompt_tokens_details.cached_tokens` | `prompt_tokens_details.cache_write_tokens` | `completion_tokens_details.reasoning_tokens` | — |
| OpenAI (Responses API) | `input_tokens_details.cached_tokens` | `input_tokens_details.cache_write_tokens` | `output_tokens_details.reasoning_tokens` | — |
| Google AI | `cachedContentTokenCount` | — | `thoughtsTokenCount` | — |
| Mistral | `prompt_tokens_details.cached_tokens` | — | — | — |
| OpenRouter | as OpenAI | as OpenAI | as OpenAI | `usage.cost`, in credits |
| xAI | as OpenAI | — | as OpenAI | `usage.cost_in_usd_ticks` (10¹⁰ to the dollar; `cost_in_nano_usd` on the Responses API) |
| DeepSeek | `prompt_cache_hit_tokens` | — | as OpenAI | — |
| Groq, Zhipu | as OpenAI | — | as OpenAI | — |
| Together | as OpenAI, or flat `usage.cached_tokens` on some models | — | as OpenAI | — |

The price is never estimated: it is stored only where the provider's own
response carries one. The other OpenAI-format backends (ONLYOFFICE,
OpenAI-compatible, External) go through the same reader, so whichever of
these fields they send is picked up.

A backend that sends no usage in a stream gets no step at all — Ollama,
LM Studio, an OpenAI-compatible server and OpenAI behind an edited base
URL, none of which is asked for `stream_options.include_usage` (see
`OpenAIProvider.requestsStreamUsage`). The timing is stamped on the
round's step and so is absent there too.

`readStepRecords(message)` returns the rounds, `summarizeStepRecords(rounds)`
folds them into a reply's headline (the prompt and cache counts are the
last round's — every round re-sends the conversation, so that is the
context size — while output, reasoning, cost and time are added up), and `formatStepRecord(record)` renders one as a line
of text; all three, with `StepStats`, `StepUsage` and `StepRecord`, are
exported from the package root. `setUsageDebug(true)` — or the widget's
[`debugUsage`](../../ui/README.md#request-statistics-under-a-reply-debugusage)
— shows the figures in the UI, the export and the log, and additionally
keeps the transport's usage object as `stats.raw`.

## Context windows

The engine's [automatic compaction](../services/ai-engine.md#automatic-compaction)
measures a thread against the model's context window. Where it comes
from, in order:

| Source | Providers |
| --- | --- |
| The catalogue's `context_length`, carried as `Model.contextWindow` and copied onto the profile when it is saved | OpenRouter, ONLYOFFICE |
| Perplexity's own rows in [`perplexity/context-window.ts`](../../../src/core/providers/perplexity/context-window.ts) — the open models it hosts (Kimi K3, Nemotron 3.5, DeepSeek V4 Pro, GLM 5.3), which it serves with larger windows than other hosts; matched by family, whatever the id's prefix | Perplexity only |
| The id-based table in [`context-window.ts`](../../../src/core/providers/context-window.ts) — Claude, GPT, Gemini, Grok, DeepSeek, Mistral, GLM, Llama, Qwen, Kimi and the other open models, matched by pattern so `vendor/model` and the bare id land on the same row | every provider, for a profile saved before the field existed or whose catalogue carries no size |
| `CompactionOptions.defaultContextWindow` (128k unless the host says otherwise) | a model in neither — typically a local server's custom model |

`getContextWindow(type, model)` in the registry answers synchronously; a
custom provider can override the table with a static `getContextWindow`.

---

## Extended thinking depth

Every provider receives the same provider-neutral
`ReasoningLevel` (`off` / `low` / `medium` / `high` / `max`) through
`SendMessageArgs.reasoningLevel` — the legacy `withReasoning` boolean
still works and means `medium`. Each provider maps it onto its own knob
and **clamps to the nearest level the model accepts** rather than
sending a value the API would reject:

| Provider | Knob | off | low | medium | high | max |
| --- | --- | --- | --- | --- | --- | --- |
| Anthropic 4.6+ / 5 / Fable | `thinking: adaptive` + `output_config.effort` | `disabled` (`effort: low` on Fable / Mythos, which cannot stop) | `low` | `medium` | `high` | `max` |
| Anthropic ≤ 4.5 | `thinking: enabled` + `budget_tokens` | omitted | 4000 | 10000 | 20000 | 28000 |
| OpenAI gpt-5.1+ | `reasoning_effort` | `none` | `low` | `medium` | `high` | `max` (5.5+), `xhigh` (5.2+, codex-max), else `high` |
| OpenAI gpt-6 | `reasoning_effort` | `none` | `low` | `medium` | `high` | `max` |
| OpenAI gpt-5.0 | `reasoning_effort` | `low` (no `none`) | `low` | `medium` | `high` | `high` |
| OpenAI o-series | `reasoning_effort` | `low` (no `none`) | `low` | `medium` | `high` | `high` |
| OpenAI `*-pro` | `reasoning_effort` | `medium` (never lower) | `medium` | `medium` | `high` | `max` / `xhigh` / `high` per family |
| OpenAI-compatible backends, unknown ids | `reasoning_effort` | omitted | `low` | `medium` | `high` | `high` |
| Google Gemini 3.x | `thinkingLevel` | `LOW` (cannot stop) | `LOW` | `MEDIUM` (`HIGH` on 3 Pro preview, which has no medium) | `HIGH` | `HIGH` |
| Google Gemini 2.5 | `thinkingLevel` | `thinkingBudget: 0` (Flash) / `LOW` (Pro, cannot stop) | `LOW` | `MEDIUM` | `HIGH` | `HIGH` |
| OpenRouter | `reasoning.effort` | `none` (`low` on `x-ai/*`, Claude Fable / Mythos and the routes the catalogue marks mandatory, which cannot stop) | `low` | `medium` | `high` | `xhigh` (`high` on `google/*`) |
| DeepSeek V4 | `thinking.type` + `reasoning_effort` | `disabled` | `low` | enabled, default depth | `high` | `max` |
| DeepSeek `deepseek-reasoner` | — | omitted (thinks always) | — | — | — | — |
| Groq Qwen 3.8+ | `reasoning_effort` | `none` | `low` | `default` | `high` | `high` |
| Groq other Qwen (qwen3-32b, 3.6) | `reasoning_effort` | `none` | `default` | `default` | `default` | `default` |
| Groq GPT-OSS | `reasoning_effort` | `low` (cannot stop) | `low` | `medium` | `high` | `high` |
| xAI grok-4.5+ | `reasoning_effort` | `low` (cannot stop) | `low` | `medium` | `high` | `xhigh` (4.6+) else `high` |
| xAI grok-3-mini | `reasoning_effort` | `low` (cannot stop) | `low` | `high` | `high` | `high` |
| xAI grok-4 / 4.1 / code-fast | — | omitted (reject the parameter) | — | — | — | — |
| Perplexity `openai/*`, `anthropic/*`, `google/*`, `xai/*` | `reasoning.effort` (Responses API) | the vendor's lowest depth (no `none` on Perplexity's scale) | depths of the vendor's own row above | | | `max`, or `xhigh` where the vendor's own row stops there |
| Perplexity-hosted reasoning models (GLM 5, DeepSeek V4, Kimi K3, Nemotron 3.5) | `reasoning.effort` (Responses API) | `low` (cannot stop) | `low` | `medium` | `high` | `max` |
| Perplexity Sonar and any other hosted id | — | omitted (taken not to reason) | — | — | — | — |
| Zhipu GLM-4.5+ | `thinking.type` | `disabled` | `enabled` | `enabled` | `enabled` | `enabled` |
| Mistral | model swap | original model | Magistral | Magistral | Magistral | Magistral |

On the Responses API (`/v1/responses`, chosen by the live probe) the same
value goes into `reasoning.effort`, and OpenAI-family providers also ask
for `reasoning.summary: "auto"` so the thinking streams. Groq, OpenRouter
and ONLYOFFICE never use that transport — they skip the probe and steer
probed profiles back to `/chat/completions` (Groq's Responses API rejects
`reasoning.summary`). xAI keeps its own table there as well. Perplexity
is the reverse case: it uses only that transport and never asks for
`reasoning.summary`, which its `reasoning` object does not have. Any other
endpoint that answers 400 on `reasoning.summary` is retried once without
it and then remembered for the session.

Ollama, LM Studio, GPT4All, Together and the generic OpenAI-compatible
provider inherit the OpenAI row; ONLYOFFICE, a one-to-one proxy in front
of OpenRouter, inherits the OpenRouter row. Models without thinking
receive no field at all, as before.

OpenRouter's `/models` catalogue (and the ONLYOFFICE route, which proxies
it one-to-one) reports a per-model `reasoning` object —
`{ mandatory, default_enabled, supported_efforts, default_effort }` —
which `reasoningSupportFromCatalog` turns into a `ReasoningSupport`
stored on the model and copied onto the profile at save time
(`Model.reasoningSupport` / `Profile.reasoningSupport`). Where present it
overrides the id-based table: `mandatory` is the off switch (a request with
`effort: "none"` on a mandatory model is a 400), `supported_efforts` the
depths, `default_effort` the depth a newly chosen model starts at.

Neither the tables nor a catalogue can say for sure whether a route takes
off: OpenRouter passes `effort: "none"` on to Mistral, which answers 400
("supported values: high, low, medium"), and DeepSeek V4 is listed as not
mandatory but refuses `none`. The capability probe run when a profile is
saved (`probeCapabilities`) asks the provider itself: it sends its tool
probe with reasoning off, strictly (`SendMessageArgs.strictReasoning`, no
fallback), and when the provider rejects that request with a 400 while the
same probe at the lowest depth gets a tool call, the profile is saved with
`reasoningSupport.canDisable: false`. The composer then shows no off
switch, and off goes out as the lowest depth. OpenRouter and ONLYOFFICE
still retry a round once at the lowest depth when the route answers
"reasoning is mandatory" (`retryWhenReasoningMandatory`), for profiles
saved before the probe did this.

The same probe then checks `strict`: it sends the call that worked once
more with the tool marked `strict` and saves `Profile.strictTools`. For such
a profile the chat action marks `strict` every tool whose schema is already
strict-shaped (`isStrictSchema`: an object at the root, closed objects,
every property required, every value typed, and only the keywords a strict
mode is known to take, so a schema with `$ref`, `oneOf`, `format` and the
like is sent as before; `anyOf` may share its node only with `title` and
`description`), as many as one request may carry: Anthropic refuses a
request with more than 20 strict tools or more than 16 union-typed
parameters (`anyOf`, a list of types) across them, so `markStrictTools`
stops at `MAX_STRICT_TOOLS` / `MAX_STRICT_UNIONS`, the tools with the fewest
arguments first, and the rest go out as before. The converters pass it on: `function.strict` on chat completions,
`strict` on Responses tools (otherwise `false`, as their default `true`
fits few MCP schemas) and on Anthropic tools. With `aiChatIntent` as their
only argument the tools without arguments of their own are such tools, and
GPT-6 Luna wrote a stray key after the intent in most of their calls in a
long tool history; under `strict` the provider allows only the end of the
object there.

The same table drives the composer. Each provider folder has an SDK-free
`reasoning.ts` exporting `get<Provider>ReasoningSupport(model)` — a
`ReasoningSupport` record (`thinks`, `canDisable`, `depths`) — which the
registry serves synchronously through `getReasoningSupport(type, model)`
and the request builders clamp to (`clampReasoningLevel`: nearest listed
depth, ties upward). The composer's Effort row hides for a model that cannot
think, lists no Off where thinking cannot be switched off (the "i" note
says so; a stored off then means the model's lowest depth, on the wire
and in the row alike — `effectiveReasoningLevel`), lists "No thinking" / On where
there is a switch but no depth, and otherwise exactly the depths the
model distinguishes; its value is the depth the model actually runs. Switching
the chat model — a composer pick, a Chat assignment, an edit of the current
profile onto another model — moves the level to the new model's default
depth (the catalogue's `default_effort`, else `medium`, clamped to the
model) and persists it; an Off the user chose stays on a model that can be
switched off, and a model that cannot stop starts thinking at that depth.
A custom provider joins in by declaring the optional static
`getReasoningSupport`.

## A note on `info.ts` extras

Each `info.ts` exports the `name` + `baseUrl` for the static
side, but several also carry per-provider hints used elsewhere
in the codebase:

| Provider     | Extra field            | Purpose |
| ------------ | ---------------------- | ------- |
| `anthropic`  | `thinkingModels`       | Highlight reasoning-capable models in the picker |
| `openai`     | `reasoningModels`      | Same idea, GPT-5.x family |
| `mistral`    | `reasoningModels`      | `[level, modelId][]` mapping for deep-mode model swap |
| `openrouter` | `reasoningModels`      | Fallback reasoning flag for catalogues that predate the per-model `reasoning` object |
| `stabilityai`| `models`               | Hard-coded model list with per-model `endpoint` paths |

These fields are not part of `ProviderConstructor` — they're
internal hints consumed by sibling files (model picker,
deep-mode resolver, image-generation router) and are safe to
extend per-provider without touching the abstract contract.
