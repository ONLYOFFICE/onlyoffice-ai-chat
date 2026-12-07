# `ui/` — React layer

Everything React-flavoured: the `AIChatWidget` shell, page
components, hooks, Zustand stores, the platform adapter, the
events bus, the tools system, and a stack of pluggable providers
for theming, i18n, components, images, and remote-engine routing.

`ui/` depends on `core/` and `shared/`. It is the only layer that
imports React.

## Per-topic docs

| Doc | Topic |
| --- | --- |
| [`hooks.md`](./hooks.md) | Lifecycle hooks (`useMessages`, `useProfiles`, `useServers`, `useThread`) and helpers |
| [`pages.md`](./pages.md) | Seven exported page components and how to mount them standalone |
| [`providers/imperative.md`](./providers/imperative.md) | `AIChatWidgetRef` — programmatic widget control |
| [`providers/events.md`](./providers/events.md) | `ChatCallbacks`, `ChatEventBus`, `CallbacksManager` |
| [`tools.md`](./tools.md) | `ToolsProvider`, `Servers`, `HostToolGroup`, MCP transport |
| [`providers/README.md`](./providers/README.md) | Pluggable React providers — index |

## Provider chain inside `AIChatWidget`

When you render `AIChatWidget`, the following chain is set up
automatically (top → outermost):

```
EventsProvider           — CallbacksManager + ChatCallbacks props
  PlatformProvider        — PlatformAdapter
    I18nProvider           — locale + translations
      ComponentsProvider    — UI primitive overrides
        WidgetConfigProvider — UI runtime flags (entityId, hideProfilePicker, …)
          ApiProvider         — ServerAPI (in-process or remote engines)
            StoresProvider      — Zustand bundle
              ThemeProvider      — theme + tokens
                ImagesProvider    — icon / image overrides
                  ToolsProvider    — Servers + hostToolGroups + eventBus
                    <Layout/>
```

If you want to mount pages without the widget shell, replicate this
chain — see [`pages.md`](./pages.md).

## Entity-scoped widgets ("rooms")

`WidgetConfig.entityId` binds a widget instance to a host entity
(a document, a channel, a group). The id is opaque — it is
forwarded by the UI layer to every scoped storage call (threads
list, MCP servers, tool prefs, deep-mode preference, web-search
config, and the Chat assignment lookup). Threads created in an
entity-bound widget are tagged with the entity and won't appear
in the unscoped sidebar; the `Default` profile fallback is
intentionally global so a room without its own configuration
keeps working. The value is fixed at mount — switching entity
requires re-mounting the widget. See
[`docs/core/storage/storage.md`](../core/storage/storage.md#entity-scoping-entityid)
for the persistence contract.

## Runtime flags (`WidgetConfig`)

[`WidgetConfig`](../../src/widget-config.tsx) is the bag of UI runtime
flags read through `useWidgetConfig()`. Most fields are simple
toggles (`hideProfilePicker`, `hideSettingsButton`,
`isDialogFullscreen`, …); two are extension points worth calling out:

- **`assistantActions: AssistantAction[]`** — extra buttons rendered
  under every assistant message, appended after the built-in Copy and
  Save. Each action's `onClick` receives `{ text, markdown, message }`
  of the assistant reply. Hidden during streaming and on error states.
- **`composerActions: ComposerAction[]`** — extra items in the first
  group of the composer's `+` menu, after the built-in file entries.
  Items are onClick-only (`{ id, text, icon?, onClick }`); toggles and
  submenus are not supported.
- **`composerSkills` / `composerKnowledge` / `composerDataSources:
  ComposerMenuItem[]`** — the rows of the `+` menu's Skill sets,
  Knowledge bases and Data sources submenus, built by the host. A row
  with `items` opens a second level (its rows are leaves: two levels at
  most); `checked` draws a check mark; a click on a leaf closes the menu
  and runs `onClick`. `[]` drops the row; unset → the widget builds the
  list from the clouds store (see
  [context-engine.md](../core/services/context-engine.md)).

The `+` menu holds everything the composer offers besides the text, in
groups split by separators: the files (built-in entries and
`composerActions`); Prompts, Skill sets and Knowledge bases; Data
sources; Web search. A group with nothing to show is left out with its
separator, and `hideComposerContext` drops Skill sets, Knowledge bases and
Data sources. Nothing else sits in the composer box: no source pills, no
separate prompts button.

```tsx
<AIChatWidget
  assistantActions={[
    {
      id: "insert",
      tooltip: "Insert into document",
      icon: "btn-copy",
      onClick: ({ text }) => host.insertText(text),
    },
  ]}
  composerActions={[
    {
      id: "snippets",
      text: "Snippets",
      icon: "btn-copy",
      onClick: () => host.openSnippetsPicker(),
    },
  ]}
/>
```

`icon` accepts a built-in `IconName`, a custom registered icon name
(see [`providers/images.md`](./providers/images.md)), or a React
node.

### Overriding the in-chat error box (`formatChatError`)

The box renders a title, a description, and a **Retry** button. Retry
replays the errored turn through the regenerate path: the failed
assistant message is dropped and the last user message is re-run from
stored history, so nothing is appended to the thread and the box
disappears. (Sending from the composer is unaffected — a new message
still lands after the error.)

By default the title is the localized `ChatError.<code>` string (or the
provider's `payload.message` for an unrecognized code) and the
description is the error code.

- **`formatChatError(payload, ctx)`** — rewrites those slots as plain
  text. Receives the normalized
  [`ChatErrorPayload`](../core/services/README.md) and
  `{ threadId?, defaultTitle, defaultDescription }`. Return a
  `ChatErrorOverride`; every field is optional and an omitted one keeps
  the default. Return `null` / `undefined` for the codes you don't
  handle. The box itself — layout, fill, `role="alert"` — stays
  library-owned, so a host cannot break the chat's appearance, and a
  throw is caught and logged.

Branch on `payload.code`, never on the provider's message text. The
codes are the canonical set `toChatError` produces — `"auth"`,
`"model_not_found"`, `"rate_limit"`, `"timeout"`, `"network"`,
`"bad_request"`, `"context_length_exceeded"`, `"server"`, `"not_found"`,
`"insufficient_funds"`, `"aborted"`, `"unknown"` — plus any
provider-specific string an SDK supplies verbatim.

```tsx
<AIChatWidget
  formatChatError={(payload) =>
    payload.code === "insufficient_funds"
      ? {
          title: t("WalletEmpty"),
          description: t("TopUpToContinue"),
          action: { text: t("TopUp"), onClick: () => goToWallet() },
        }
      : null
  }
/>
```

The `action` field carries four distinct intents:

| `action` | Result |
| --- | --- |
| omitted | the default Retry |
| `null` | no button — for errors a retry cannot fix |
| `{ text }` | Retry's behavior under a different label |
| `{ onClick }` | the host's own action instead of a retry |

`ctx.defaultTitle` / `ctx.defaultDescription` carry what the widget
would have shown, so a host can decorate instead of replacing:

```tsx
formatChatError={(payload, { defaultTitle }) =>
  payload.code === "rate_limit"
    ? { title: `${defaultTitle} (${payload.code})` }
    : null
}
```

The same structured code reaches the `onStreamError` callback as
`error.code`, for hosts that only need to react (telemetry, a toast)
rather than change the box.

### Showing chat pictures in the host's window (`onOpenImage`)

A click on a picture in the chat — an attached image, a generated image, a
tool's picture — opens it in the built-in viewer. That viewer covers the
viewport, or only the widget's portal container when `isDialogFullscreen`
is set, so an embedded widget never paints over its host page. A host
whose widget sits in a pane too small for that sets `onOpenImage` and
gets the picture instead, to show in a viewer of its own:

| `ImageViewerRequest` field | Meaning |
| --- | --- |
| `src` | Image URL or `data:` URL. |
| `title?` | File name when the chat knows one, such as the attachment's. |
| `onDownload?` | The download the built-in toolbar runs: through `PlatformFileOperations.saveImage`, else a browser download, under the file name (see [adapters.md](../adapters.md)). The host's download button should call it rather than save the picture itself. |

```tsx
<AIChatWidget
  onOpenImage={(image) =>
    hostMediaViewer.open({
      src: image.src,
      title: image.title,
      onDownload: image.onDownload,
    })
  }
/>
```

#### The widget's own viewer in a window of the host's

The viewer the host opens can be the widget's own: `ImageViewer` is
exported for a host that opens a separate window spanning its whole page
(a full-window modal, a popup) and renders the widget's providers there.
This is how the desktop plugin shows chat pictures over the whole start
page while the chat sits in a narrow panel.

| `ImageViewerProps` field | Meaning |
| --- | --- |
| `src`, `title?`, `onDownload?` | The `ImageViewerRequest` as `onOpenImage` received it. Without `onDownload` the toolbar has no download button. |
| `open` | Whether the viewer is shown. |
| `onOpenChange` | Called with `false` on the close button, Escape or a backdrop click; close the window there. |
| `contained?` | Cover only the portal container instead of the viewport. Leave it off here: the container in such a window holds no in-flow content, so a contained viewer has no height. The chat's own viewer sets it from `isDialogFullscreen`; the exported one never reads the widget config. |

Providers the window has to render around it, outermost first:

- `PlatformProvider` — required: `I18nProvider` and `ThemeProvider` both
  read it and throw without it. The window has no host operations to
  offer, so an adapter with only the environment will do:
  `{ env, process: null, hostTools: null, clouds: null }`. `env.theme`
  and `env.devicePixelRatio` pick the theme and the raster icon scale,
  `env.onEnvironmentChange` keeps them in step.
- `I18nProvider` and `ThemeProvider` — required, the viewer throws
  without them. It portals into `ThemeProvider`'s container.
  `StoresProvider` is not needed: outside one, `ThemeProvider` keeps a
  theme store of its own, seeded from the platform.
- `ImagesProvider` with the widget's `iconFormat` / `overrides` — without
  it the close button and toolbar silently fall back to the bundled SVG
  glyphs.

```tsx
// In the host's full-window page:
const platform: PlatformAdapter = {
  env: { theme, systemTheme, locale, devicePixelRatio: window.devicePixelRatio },
  process: null,
  hostTools: null,
  clouds: null,
};

<PlatformProvider platform={platform}>
  <I18nProvider locale={locale}>
    <ThemeProvider>
      <ImagesProvider iconFormat="png" overrides={iconOverrides}>
        <ImageViewer
          src={params.src}
          title={params.title}
          open
          onOpenChange={(open) => {
            if (!open) closeWindow();
          }}
          onDownload={params.canDownload ? requestDownload : undefined}
        />
      </ImagesProvider>
    </ThemeProvider>
  </I18nProvider>
</PlatformProvider>
```

`onDownload` is a function and does not cross a window boundary: pass a
flag to the window and have it ask the opener, which still holds the
`ImageViewerRequest`, to run the download.

### Request statistics under a reply (`debugUsage`)

A debugging aid for whoever tunes prompts, caching or cost. With
`debugUsage` on, every assistant reply shows what its requests spent:

```
↑ 12,480 (cache 11,200) · ↓ 843 (reasoning 512) · $0.012300 · 4.2 s (first token 800 ms) · claude-…
```

`↑` is the prompt, `↓` the output; the cached and reasoning counts are
parts of those two, not additions. A reply that took several provider
rounds (tool calls) shows a headline — the last round's prompt (the context size) with the output, cost and time of all rounds added up — and unfolds into one line per round.
The same figures go to the Markdown export after each reply and, one line
per round with the provider's raw usage object, to the log at `debug`
level.

```tsx
<AIChatWidget debugUsage />
// or, without a widget prop:
import { setUsageDebug } from "@onlyoffice/ai-chat";
setUsageDebug(true);
```

The figures are recorded on every reply whether the flag is on or not
(see [usage statistics](../core/providers/built-in.md#usage-statistics)),
so switching it on also shows them for replies already in the thread.
A reply whose provider reported no usage shows nothing. The desktop
editor's debug build turns the mode on by itself, as it does for
`debugExport`. New strings: `UsageStats`, `UsageCacheRead`,
`UsageCacheWrite`, `UsageReasoning`, `UsageFirstToken`, `UsageRound`.

## What is exported, and from where

The public surface lives in [`src/index.ts`](../../src/index.ts).
Every UI symbol is also reachable through a subpath:

```ts
import { ChatPage, SettingsPage }     from "@onlyoffice/ai-chat/pages";
import { useMessages, useProfiles }   from "@onlyoffice/ai-chat/hooks";
import { ToolsProvider, Servers }     from "@onlyoffice/ai-chat/tools";
import { EventsProvider, CallbacksManager } from "@onlyoffice/ai-chat/events";
import { PlatformProvider }           from "@onlyoffice/ai-chat/platform";
import { createStores, useStores }    from "@onlyoffice/ai-chat/store";
import type { AIChatWidgetRef }       from "@onlyoffice/ai-chat/imperative";
```

`SettingsAdapter` lives in `shared/` (it is a pure type) and
`StorageAdapter` lives in `core/`, so neither gets a `ui/` doc.
