---
name: add-ai-provider
description: Add a new built-in AI provider to this repository (not a runtime-registered custom one). Covers the provider folder shape, the OpenAI-compatible shortcut, and the full checklist of registration points outside core/providers that are easy to miss. Load when adding, renaming, or removing a built-in provider.
---

# Adding a built-in provider

`docs/core/providers/providers.md` covers how a *consumer* registers a
custom provider at runtime via `registerProvider()`. This skill is the
other thing: adding a provider that ships with the library.

## First: can you inherit from OpenAI?

Most built-ins (DeepSeek, Groq, xAI, Zhipu, Together, OpenRouter,
Ollama, LM Studio, GPT4All, OpenAICompatible, ONLYOFFICE) extend the
OpenAI provider and override only static identity plus the model list.
If the vendor exposes an OpenAI-shaped `/v1/chat/completions` and
`/v1/models`, copy `core/providers/deepseek/` — it is the minimal
example — and do **not** implement streaming.

Only write a full `AbstractBaseProvider<TOOL, MESSAGE, CLIENT>`
subclass when the wire format genuinely differs (see `anthropic/`,
`genai/`, `mistral/`, `stabilityai/`).

## The provider folder

```
core/providers/<type>/
  info.ts       # export const <name>Info = { name, baseUrl }
  reasoning.ts  # export const get<Name>ReasoningSupport = (model) => ReasoningSupport — SDK-free;
                # only when the vendor has its own table, otherwise reuse the parent's
  index.ts      # the class; named export at the bottom
  models.ts     # export const listModels = (creds) => Promise<Model[]>
  tests/        # one test file per module
```

**`info.ts` and `reasoning.ts` must never import a vendor SDK.** The registry pulls every
`*Info` module eagerly so the UI can render provider names and base URLs
synchronously. An SDK import there bundles that SDK for every consumer
and breaks hosts that installed only the one optional peer they use.
Keep it to two plain strings.

## Registration checklist

The class alone does nothing. Every item below must be touched, and none
of them is caught by a compile error except the first two:

| File | What to add |
| --- | --- |
| `src/shared/builtin-provider-type.ts` | the type string in the union |
| `src/core/providers/registry.ts` | an entry in **both** `builtinMetadata` and `builtinLoaders`, in the same relative order (`getSupportedProviderTypes` relies on it), plus one in `builtinReasoning` pointing at the folder's `reasoning.ts` (reuse `getOpenAIReasoningSupport` for an OpenAI-compatible backend) |
| `docs/core/providers/built-in.md` | a row in the "Extended thinking depth" table if the vendor's knob differs from the parent's |
| `src/shared/images.ts` | `<type>: "<icon_key>"` mapping |
| `src/shared/api-key-links.ts` | the vendor's API-key page URL |
| `src/assets/providers/light/` + `dark/` | `<icon_key>.svg` + `<icon_key>.png` … `<icon_key>@2x.png` in **each** folder — **no codegen step**, see below |
| `src/core/providers/tests/test-utils.ts`, `registry.test.ts`, `branch-coverage.test.ts` | the type in the provider tables these tests iterate |

Two more places, only when they apply:

- `src/core/providers/context-window.ts` — a row for the vendor's model
  ids when its `listModels` returns no `contextWindow`; without one the
  compaction threshold falls back to a generic default.
- `tool-search.ts` / `programmatic-tools.ts` in `src/core/providers/` —
  deferred tools and tool-calling programs are opted into **by exact
  provider type** (`anthropic`, `openai`). An OpenAI subclass does not
  inherit them, deliberately; add a branch only for a vendor with a
  documented API for it.

The `builtinLoaders` entry uses a dynamic `import()` so the vendor SDK
loads only on first instantiation — never convert it to a static import.

**Provider logos are not part of `IconName`.** They live in their own
namespace: `shared/images.ts` glob-imports
`assets/providers/{light,dark}/*.{png,svg}` eagerly and resolves them
through the `PROVIDER_ICON_NAMES` map via
`getProviderImageSrc(type, theme, scale, format)`, deliberately kept out
of the general icon collections. So dropping the files in and adding the
map entry is enough — **don't run `npm run generate:icons`** expecting
your logo to appear in `IconName`; it won't, and it doesn't need to. An
unmapped provider falls back to the `custom_provider` logo.

Add the SDK to `peerDependencies` **and** mark it `optional: true` in
`peerDependenciesMeta` (see the packaging rules in `CLAUDE.md`).

## Model capabilities — two heuristics, nothing ties them

A model's `CapabilitiesUI` bitmask is decided in two unrelated places:

1. **`<type>/models.ts`** — `listModels` sets `capabilities` on every
   model it returns, and `reasoning: true` for reasoning models (usually
   an id substring test — DeepSeek keys off `reasoner`). A provider with
   id-based rules keeps them in a module-local `inferCapabilities(id)` in
   that same file (Anthropic, Gemini, Groq, Mistral, OpenAI, OpenRouter,
   Together, xAI, Zhipu do); one that can't tell models apart returns the
   broad default, as `deepseek/models.ts` does. This is what a newly added
   profile gets.
2. **`src/shared/infer-capabilities.ts`** — `inferCapabilities(providerType,
   modelId)`, a single `if (providerType === …)` chain that backfills
   profiles stored before capabilities were tracked
   (`backfillCapabilities` in `ui/store/create-profiles-store.ts`). An
   unknown type falls through to `Chat | Vision | Tools`.
   `src/capabilities.ts` and `src/core/capabilities.ts` only re-export it —
   never edit those two.

No test compares the two, and they have already drifted (OpenAI's image
rule is `-image` in `openai/models.ts`, `-image-` in the shared copy). A
new provider has no profiles stored before capabilities existed, so its
rules go in its own `models.ts` only. When you change an **existing**
provider's rules in `models.ts`, mirror the change in its branch of the
shared chain, and the reverse.

## Verify

```
npm run typecheck && npm run lint && npm run test:run
```

Then check the provider appears in the add-profile dropdown. Two
built-ins are deliberately filtered *out* of it in `ModelConfigForm`
while still resolving from storage — `external` (it has no UI: every
request goes through `PlatformAdapter.externalFetch` with the real
provider named by `Profile.basedOn`) and `onlyoffice` (host-supplied
profiles, though it is re-offered when the host passes an
`externalOnlyofficeConfig`). Don't copy either exemption unless you mean
to.
