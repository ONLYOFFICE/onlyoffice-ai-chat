# `core/providers`

Stateless thin clients that translate our internal call shape
(`SendMessageArgs`, `SendMessageSyncArgs`, `ImageGenerationArgs`)
into a concrete provider SDK call. 18 built-in providers ship out
of the box, plus a runtime registry for adding your own.

| Layer                                    | File                          | Purpose |
| ---------------------------------------- | ----------------------------- | ------- |
| Base contract                            | [`base.ts`](./base.ts)        | `AbstractBaseProvider` (instance) + `ProviderConstructor` (static) |
| Built-in registry                        | [`registry.ts`](./registry.ts) | `createProvider` / `getProvider` / `registerProvider` / `unregisterProvider` |
| Error normalization                      | [`errors.ts`](./errors.ts)    | `ProviderErrors`, `mapFetchError`, `extractErrorMessage`, `getErrorStatus`, `getErrorCode` |
| Built-in implementations                 | one folder per provider       | 16 implementations (Anthropic, OpenAI, Ollama, …) |

Each provider exposes `sendMessage` (streaming), `sendMessageSync`
(one-shot text), and optionally `imageGeneration`. The static
side adds `getName`, `getBaseUrl`, `checkProvider`, and
`getProviderModels` for credential validation and model discovery.

OpenAI-compatible providers (DeepSeek, GPT4All, Groq, LM Studio,
Ollama, OpenRouter, Together, xAI, Zhipu, OpenAICompatible,
ONLYOFFICE) inherit the full pipeline from `OpenAIProvider` and
override only static identity / model lookup. GPT4All is the
exception on the request side: its server rejects streaming, tools
and structured messages, so it overrides `sendMessage` and
`getCompletion` with one non-streaming text-only request and turns
off the `/v1/responses` probe (see [`gpt4all/request.ts`](./gpt4all/request.ts)).
Perplexity is the opposite exception: its Agent API has no
chat-completions endpoint, so it forces `useResponsesApi` on every
round and reports `responsesOnly()`, which keeps the capability probe
on that one transport (see [`perplexity/index.ts`](./perplexity/index.ts)).

## Extended thinking depth

Every provider gets the same `ReasoningLevel` (`off` … `max`) via
`SendMessageArgs.reasoningLevel` and maps it onto its own knob,
clamping to what the model accepts. The per-model table lives in the
folder's SDK-free `reasoning.ts` (`get<Provider>ReasoningSupport`),
which the registry serves synchronously to the composer as
`getReasoningSupport(type, model)` and the request builders clamp to. The OpenAI family does it in
`reasoningRequestFields` / `reasoningResponsesFields` (overridden by
OpenRouter, Groq, DeepSeek, xAI, Zhipu, Perplexity); Anthropic and Google in their
`thinking.ts`. The full per-provider table lives in
[`docs/core/providers/built-in.md`](../../../docs/core/providers/built-in.md#extended-thinking-depth).

## Context windows

[`context-window.ts`](./context-window.ts) is the SDK-free table of
context sizes by model id (`contextWindowOf`), served by the registry
as `getContextWindow(type, model)`; OpenRouter and the ONLYOFFICE route
carry the catalogue's `context_length` as `Model.contextWindow` instead.
Perplexity serves the open models it hosts with larger windows than
other hosts give the same families, so the registry answers its
profiles from [`perplexity/context-window.ts`](./perplexity/context-window.ts)
first (`builtinContextWindow`), then from the shared table.
The engine's history compaction measures a thread against it.

## Deferred tools

[`tool-search.ts`](./tool-search.ts) answers whether a profile's provider
has a tool search of its own (`supportsToolSearch`), from the SDK-free
per-model tables in `anthropic/tool-search.ts` and `openai/tool-search.ts`.
The engine defers tools only where it says yes: every MCP tool, except
the base tools of the servers a host names in `baseToolServers`. The search is run by the
provider's API: each provider adds its search tool to a request that
defers tools, stores a search as a `search_tools` part (see
`shared/tool-search.ts`) and sends it back as its API expects. Details in
[`docs/core/providers/built-in.md`](../../../docs/core/providers/built-in.md#deferred-tools-and-tool-examples).

## Programmatic tool calling

[`programmatic-tools.ts`](./programmatic-tools.ts) answers whether a
profile's provider can run a program that calls the request's tools
(`supportsProgrammaticTools`). The engine opens tools to programs only
where it says yes (`withProgrammaticTools` in `services/ai/tools.ts`);
the part a program is stored as is described in
`shared/programmatic-tools.ts`. Details in
[`docs/core/providers/built-in.md`](../../../docs/core/providers/built-in.md#programmatic-tool-calling).

## Full documentation

See [`docs/core/providers/`](../../../docs/core/providers/README.md):

- [`providers.md`](../../../docs/core/providers/providers.md) —
  base class, registry, error helpers, how to write a custom
  provider.
- [`built-in.md`](../../../docs/core/providers/built-in.md) —
  per-provider notes: identity, transport, capabilities, quirks.
