import { createContext, useContext, useMemo } from "react";
import { setLogLevel, type LogLevel } from "./shared/logger";
import { setVerboseExport } from "./utils";
import { setUsageDebug } from "./core/providers/usage";
import type { SystemPromptOverride } from "./core/actions";
import type { AssistantAction } from "./ui/pages/chat/assistant-actions";
import type { ComposerAction } from "./ui/pages/chat/composer-actions";
import type { ComposerMenuItem } from "./ui/pages/chat/composer-menu-items";
import type { ProfilePickerAction } from "./ui/pages/chat/profile-picker-actions";
import type { ToolResultRenderer } from "./ui/pages/chat/tool-result-renderers";
import type { Suggestion } from "./ui/pages/chat/suggestions";
import type { ModelFormValues } from "./ui/components/model-config-cards/sub-components/ModelConfigForm";
import type { ChatErrorPayload } from "./core/services";
import type { Profile, Thread } from "./types";
import type { ProviderType } from "./shared/provider-type";
import type { SettingsTab } from "./ui/store/create-router-store";
import type { ImageViewerRequest } from "./ui/components/image-viewer";
import type { ThreadSourceList } from "./ui/store/create-clouds-store";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TAttachmentRef } from "./types";
import type { ProgressCallback } from "./shared/tool-progress";
import type Servers from "./ui/tools/servers";
import type { ServerAPI } from "./ui/providers/ApiProvider";

export interface WidgetConfig {
  /**
   * Opaque scope token for entity-bound chat ("rooms"). When set, the
   * widget shows only threads belonging to this entity, new threads are
   * created in this scope, and `assignments.resolveForAction(Chat, …)`
   * receives this id so the storage layer can return an entity-specific
   * chat profile instead of the global Chat assignment.
   *
   * The core (engines / actions) treats this value as opaque and only
   * passes it through to storage methods — entity lifecycle and the
   * "which profile per entity" mapping live entirely on the host side.
   *
   * Live switching is supported since 0.4.170: config consumers (threads
   * hydration, sends) pick the new value up on the next render, and the
   * host must mirror the change into the store bundle via
   * `Stores.setEntityId` plus the re-scoping steps documented there.
   */
  entityId?: string;
  /**
   * Secondary scope for the *context* of chat rounds, when the
   * conversation itself lives under {@link WidgetConfig.entityId} but the
   * request should run against another workspace's context — its tool
   * list / execution scope, allow-always tool preferences, and assignment
   * fallback. Threads (history placement and listing) keep following
   * `entityId`. Hosts use this to talk to an AI agent from outside its
   * room while the chat history stays where the user is. Forwarded on
   * send / regenerate / tool-call resume; omitted → requests behave as
   * before (everything scopes by `entityId`).
   *
   * A room the user connects as context from the composer overrides this
   * while {@link WidgetConfig.contextRoomScopesRounds} is on, and a folder
   * connected through the host's picker overrides both.
   */
  contextEntityId?: string;
  /**
   * Let a room connected as context become the round's `contextEntityId`
   * for as long as it is connected: its tools and execution scope,
   * allow-always tool preferences and assignment fallback take over from
   * the configured value, and a host that keys extra behaviour on the scope
   * (DocSpace appends the room's agent instruction) sees the room. The
   * thread stays under `entityId`; disconnecting restores the configured
   * scope.
   *
   * Off by default: on a host whose rooms live in remote clouds (the
   * desktop editors) the room id means nothing to the local storage, so
   * scoping tool preferences or assignments by it would only hide them.
   * There the room contributes its skills alone. DocSpace turns this on.
   */
  contextRoomScopesRounds?: boolean;
  /**
   * Keep the built-in Skill sets list (used while
   * {@link WidgetConfig.composerSkills} is unset) from disconnecting a room:
   * a click on a ticked room does nothing. For a host that connects the room
   * itself and offers no way to pick another, disconnecting would leave no
   * way back.
   */
  hideContextRoomDisconnect?: boolean;
  /**
   * Skip the cloud level of the built-in Skill sets and Knowledge bases
   * lists: the rooms of every cloud are listed at their first level, each
   * still carrying its cloud when picked, and the skill list
   * ({@link WidgetConfig.composerSkillList} and the slash menu) draws no
   * cloud rows over its sets. For a host that is one cloud to the widget the
   * account row would be a step with a single choice.
   */
  hideContextClouds?: boolean;
  /**
   * Leave the sources out of the composer's "+" menu: no Skill sets,
   * Knowledge bases or Data sources rows. For a host that shows and manages
   * those sources somewhere else on the screen (DocSpace's AI project view
   * lists them in a column beside the chat). The sources stay connected and
   * still reach every round; only their controls move out.
   */
  hideComposerContext?: boolean;
  /**
   * Leave the knowledge base picker out of the built-in Knowledge bases list
   * (used while {@link WidgetConfig.composerKnowledge} is unset): no rooms to
   * connect and no "Change rooms". For a host whose knowledge search is
   * switched off: a base picked earlier is still listed and can be
   * disconnected, but no new one can be picked.
   */
  hideKnowledgePicker?: boolean;
  /**
   * @deprecated Read nowhere: the composer's slash menu lists the skill sets
   * only, so it has no knowledge base to disconnect. Kept so hosts that
   * still pass it compile.
   */
  hideKnowledgeDisconnect?: boolean;
  /**
   * The source lists the host sets itself for every conversation - DocSpace
   * sets an agent's skill sets and knowledge bases while the chat runs on
   * one. Where the stores remember each conversation's sources
   * (`CreateStoresConfig.threadSources`), a conversation opened again does
   * not bring back its own copy of these lists; the others come back as it
   * left them. Handed to the clouds store's `hostOwnedSources` by the chat
   * page.
   */
  hostOwnedSources?: ThreadSourceList[];
  /**
   * Opens the host's folder picker from the built-in Data sources list (used
   * while {@link WidgetConfig.composerDataSources} is unset): the row itself
   * while no folder is connected, "Change folder" once one is. The host
   * calls the clouds store's `selectFolderContext` with the pick. Omitted →
   * no Data sources row until a folder is connected.
   */
  onPickFolderContext?: () => void;
  /**
   * Opens the connected context folder in the host, from its row in the
   * built-in Data sources list. Omitted → the row is only a label.
   */
  onOpenFolderContext?: (
    cloud: string,
    folder: { id: string; name: string; path?: string }
  ) => void;
  /**
   * Opens the host's room picker from the built-in Skill sets list (used
   * while {@link WidgetConfig.composerSkills} is unset), instead of the
   * engine's room list: the Skill sets row itself while no room is
   * connected, "Change rooms" below the connected ones after that. The host
   * calls the clouds store's `selectContextFolders` with the pick. Omitted →
   * the engine's list (`getContextFolders`).
   */
  onPickContextRooms?: () => void;
  /**
   * Called once the user has disconnected a skill set from its row in the
   * composer's slash menu, after the clouds store dropped the room. For a
   * host that keeps the connected rooms somewhere of its own (DocSpace
   * saves them with an AI project) and has to take the room out there too.
   */
  onDisconnectContextRoom?: (cloud: string, roomId: string) => void;
  /**
   * Opens a connected context room in the host, from its row in the
   * built-in Skill sets list of a host with its own picker. Omitted → the
   * rows only list the rooms.
   */
  onOpenContextRoom?: (
    cloud: string,
    room: { id: string; name: string }
  ) => void;
  /**
   * Opens the host's room picker from the built-in Knowledge bases list, as
   * {@link WidgetConfig.onPickContextRooms} does for the skills; the host
   * calls the clouds store's `selectKnowledgeFolders` with the pick.
   * Omitted → the engine's list (`getKnowledgeFolders`).
   */
  onPickKnowledgeRooms?: () => void;
  /**
   * Opens a connected knowledge base in the host, from its row in the
   * built-in Knowledge bases list of a host with its own picker.
   */
  onOpenKnowledgeRoom?: (
    cloud: string,
    room: { id: string; name: string }
  ) => void;
  /**
   * @deprecated The composer no longer shows the room picker's hint, so
   * nothing links to this article; kept so existing configs still compile.
   */
  roomContextHelpUrl?: string;
  /**
   * Global cursor-pagination switch (default `false`). When enabled:
   *
   * - the sidebar loads threads in pages of 100 and infinite-scrolls;
   * - every full-history read (opening a thread, building the model's
   *   request history, download/export) fetches messages in pages of
   *   100 instead of one unbounded request.
   *
   * Requires a `StorageAdapter` / backend that honors the `count` /
   * `cursor` parameters on `threads.readAll` and
   * `messages.readByThread` (see the storage contract docs). With the
   * flag off, no pagination parameters are ever sent — the behavior is
   * identical to previous releases.
   */
  enablePagination?: boolean;
  /**
   * Live progress of the tools the widget runs itself (host tools and
   * custom MCP servers; default false). When on, the call gets an
   * `onprogress` callback in the shape of MCP progress (an MCP server gets
   * a `progressToken`), and the progress is drawn under the tool card
   * until the result arrives. Tools the engine runs are switched by
   * `AIEngineDeps.toolProgress`.
   */
  toolProgress?: boolean;
  /**
   * Controls the composer's model (profile) picker. Tri-state:
   *
   * - `true` — always locked.
   * - `false` — always open, even when {@link WidgetConfig.entityId} is set.
   * - omitted — locked when `entityId` is set (legacy heuristic for
   *   entity chats with a host-fixed profile), open otherwise.
   *
   * A locked picker is still rendered, because it also carries the
   * reasoning "Effort" row: its menu holds the current profile as an inert
   * checked row and, under a separator, Effort — no other profiles and no
   * {@link WidgetConfig.profilePickerActions}.
   */
  hideProfilePicker?: boolean;
  /**
   * Render the composer's model (profile) picker as read-only: the current
   * profile's name is shown as plain static text (secondary color, no
   * dropdown arrow) and cannot be changed from the UI. The profile is still
   * resolved from the profiles store, so hosts that fix the profile
   * programmatically can surface which model answers without letting the
   * user switch it. Disables the {@link WidgetConfig.entityId} default-lock
   * heuristic; an explicit {@link WidgetConfig.hideProfilePicker} `true`
   * still wins and shows the locked picker instead of the label, so the
   * Effort row stays reachable.
   */
  profilePickerReadOnly?: boolean;
  /**
   * Hide the floating "scroll to bottom" button in the chat thread. The
   * button sits just above the composer and appears only while the thread is
   * scrolled up, hiding itself once the user is back at the latest message.
   * Shown by default; set to `true` to remove it entirely.
   */
  hideScrollToBottomButton?: boolean;
  /**
   * Hide the top and bottom fade overlays in the chat thread. The fades blend
   * the message content into the panel background at both edges of the scroll
   * area. Shown by default; set to `true` to remove them entirely.
   */
  hideThreadFade?: boolean;
  /**
   * Hide the settings (gear) button in the header. The settings page itself
   * remains reachable programmatically via the router store.
   *
   * The chat's own ways into what the settings do go with it: the "Set up
   * Web search..." entry of the composer's "+" menu (kept when
   * {@link WidgetConfig.onSettingsClick} takes the click) and the model
   * picker's "Add model..." row (kept when {@link WidgetConfig.onAddModel}
   * supplies the flow).
   */
  hideSettingsButton?: boolean;
  /**
   * Icon name for the chat-history panel's close button (top-right).
   * Defaults to `"btn-close"` (the "X" close icon). When the widget is embedded in
   * a host panel that already provides its own close button, set this to
   * `"btn-arrow-up"` to show a back/collapse arrow instead, avoiding two
   * stacked "X" close controls.
   */
  chatHistoryCloseIcon?: "btn-close" | "btn-arrow-up";
  /**
   * Which edge the search input's magnifier icon sits on (currently the
   * chat-history search field). `"end"` (default) keeps the icon at the
   * trailing edge, where it is replaced by the clear ("X") button while
   * typing. `"start"` moves the magnifier to the leading edge, where it stays
   * visible during input, and the clear button always stays at the trailing
   * edge.
   */
  inputIconPosition?: "start" | "end";
  /**
   * Hide the chat-history panel's header row (the "Chat history" title and its
   * close button). The search field and the thread list stay visible. Use this
   * when the widget is embedded in a host panel that already provides its own
   * title bar and close control, to avoid a duplicated header.
   */
  hideChatHistoryHeader?: boolean;
  /**
   * Show each chat-history thread's actions trigger permanently instead
   * of only revealing it on hover. Useful on touch devices or when the menu
   * should always be discoverable.
   */
  chatHistoryAlwaysShowActions?: boolean;
  /**
   * Show the "Clear history" item in each chat's context menu (the "…"
   * dropdown in the chat-history list). Hidden by default; set to `true` to
   * expose it.
   *
   * When hidden (default), the menu's separator sits before "Delete" so the
   * destructive action is visually set apart. When shown, "Delete" keeps its
   * place and the separator moves below it, ahead of "Clear history".
   */
  showClearHistory?: boolean;
  /**
   * How nested submenus are presented in dropdown menus.
   * - `"flyout"` (default) — side flyouts that open on hover/click. Can
   *   overflow narrow or embedded hosts (iframe, mobile, side panels).
   * - `"drilldown"` — clicking a row with a submenu replaces the current
   *   level's content with the next level, with a "back" row to return.
   *   Keeps everything inside the menu's own bounds.
   *
   * Can be overridden per menu via `DropdownMenu`'s `navigation` prop.
   */
  dropdownNavigation?: "flyout" | "drilldown";
  /**
   * Icon name for the chevron/arrow of the regular comboboxes (the select
   * fields in settings forms). Defaults to `"arrow"`. Provide the icon itself
   * via the `images` override if it isn't a bundled name. The composer's model
   * selector is configured separately via
   * {@link WidgetConfig.modelSelectorArrowIcon}, so the two can differ.
   */
  comboBoxArrowIcon?: string;
  /**
   * Icon name for the chevron/arrow of the composer's model selector combobox.
   * Defaults to `"arrow"` (same as the regular comboboxes). Set it to give the
   * model selector a distinct arrow without affecting the form comboboxes.
   *
   * Only the glyph is configurable — both arrows render at a fixed `7` x `4`.
   */
  modelSelectorArrowIcon?: string;
  /**
   * Hide the "Always allow" checkbox in the tool-call confirmation dialog.
   * When hidden, the host can only approve/deny a single call at a time and
   * cannot opt into persisting the allow decision for the tool.
   *
   * - `true` — hide for every tool.
   * - `string[]` — hide only for the listed tool names. Matched against the
   *   full tool name (e.g. `"type_search"`) first, then the bare name with
   *   the `<serverType>_` prefix stripped (e.g. `"search"`), so either form
   *   works.
   * - `false` / omitted — always show the checkbox.
   */
  hideToolAllowAlways?: boolean | string[];
  /**
   * Stop offering the model the built-in `ask_user_question` tool. By
   * default the chat sends it with every round, so the model can pause and
   * ask a multiple-choice clarifying question (e.g. "edit the original or
   * work on a copy?") that the user answers in a panel in place of the composer before it acts.
   */
  disableAskUserTool?: boolean;
  /**
   * Fully takes over the click on the header settings button. When provided,
   * the default behavior (`router.setCurrentPage("settings" | "chat")`) is
   * NOT invoked — the host is responsible for any navigation, modal, etc.
   *
   * Also called by in-chat shortcuts into settings (e.g. "Set up Web
   * search..." in the composer), with `tab` naming the settings tab to
   * open. The header button calls it without a tab.
   *
   * To show the widget's own settings page, call `router.goToSettings(tab)`.
   * A `router.setCurrentPage("settings")` made right inside the callback
   * opens it on `tab` too; made later (after an `await`), it opens on the
   * default tab.
   */
  onSettingsClick?: (tab?: SettingsTab) => void;
  /**
   * Forces the header settings button into its active (highlighted) state.
   * Useful when `onSettingsClick` renders an external panel whose open state
   * the widget's router doesn't know about. When `undefined`, falls back to
   * the internal rule (`currentPage === "settings"`).
   */
  isSettingsActive?: boolean;
  /**
   * Renders every built-in dialog in fullscreen mode (100% of the portal
   * container, no header close button). Per-call `<DialogContent isFullscreen>`
   * still wins when explicitly passed.
   */
  isDialogFullscreen?: boolean;
  /**
   * Shows a chat picture full size in the host instead of the built-in
   * viewer, which with `isDialogFullscreen` covers only the widget's portal
   * container. Called on a click on an attached image, a picture the AI
   * generated or one a tool returned; the host shows it in a viewer of its
   * own and should download through `image.onDownload` when it is set.
   * Omitted → the built-in viewer.
   */
  onOpenImage?: (image: ImageViewerRequest) => void;
  /**
   * Override (replace or append) for the built-in chat system prompt.
   * Forwarded as `actionArgs.prompt` on every `sendWithStream`,
   * `approveToolCall`, and `denyToolCall` so the override survives the
   * tool-call round-trip. Untouched by the engine/actions otherwise —
   * see {@link SystemPromptOverride}.
   */
  systemPrompt?: SystemPromptOverride;
  /**
   * Extra buttons rendered in the action bar under each assistant message,
   * appended after the built-in Copy and Save. Each action receives the
   * plain text (and Markdown / raw message) of the assistant message on
   * click. Hidden during streaming and on error states, identical to the
   * built-ins.
   */
  assistantActions?: AssistantAction[];
  /**
   * A logo at the start of every assistant reply, such as the agent the
   * chat runs on. A string is an image URL; an element (the host's own
   * logo, a tile with initials) is drawn as is. Either sits in a box of
   * `--chat-assistant-logo-size` (24px) with `--chat-assistant-logo-radius`
   * (6px) corners and `--chat-assistant-logo-gap` (10px) before the reply,
   * and is hidden from assistive technology, as the agent is named
   * elsewhere. Unset (a chat with no agent, or its default one) → no logo,
   * and the reply keeps the column's full width.
   */
  assistantLogo?: string | React.ReactElement;
  /**
   * The host's drawing of the result of named tools, such as a card for a
   * document a tool created that opens it on a click. Keyed by the tool's
   * name as the model calls it (`docspace_create_file`) or by the bare name
   * the MCP Servers page lists (`create_file`); the full name wins. The
   * renderer is drawn under the tool call's row, in place of the pictures
   * the widget would draw for that result, while the call runs as well as
   * once it has a result (see {@link ToolResultRenderProps.isRunning}), and
   * again when the conversation is opened later, from the stored result. It
   * may draw `null`. One that throws is logged and the widget's own drawing
   * is shown instead. Keep the record stable between renders.
   */
  toolResultRenderers?: Record<string, ToolResultRenderer>;
  /**
   * Extra items appended to the composer's "+" menu, in its first group
   * after the built-in file entries (the place for "Add files from …").
   * Each item is an onClick-only entry; toggles and submenus are not
   * supported.
   */
  composerActions?: ComposerAction[];
  /**
   * The rows of the "+" menu's Skill sets submenu, built by the host — up
   * to two levels: a row with `items` opens a second level. `[]` drops the
   * Skill sets row. Unset → the widget builds the list itself: the rooms of
   * the engine's `getContextFolders` (per cloud, unless
   * {@link WidgetConfig.hideContextClouds}), ticked while connected and
   * switched on and off by a click — or, with
   * {@link WidgetConfig.onPickContextRooms}, the connected rooms and a
   * "Change rooms" row that opens the host's picker.
   */
  composerSkills?: ComposerMenuItem[];
  /**
   * Make the "+" menu's Skill sets entry open the slash menu's skill list
   * instead of rows: the "Skill sets" caption and its hint, every connected
   * skill set as a group that folds (a set with no skill as an empty one)
   * with its skills, a bin per set that disconnects it (not with
   * {@link WidgetConfig.hideContextRoomDisconnect}; the host hears of it
   * through {@link WidgetConfig.onDisconnectContextRoom}) and "Manage skill
   * sets..." in the link colour. A click on a skill adds its call to the
   * end of the draft, or takes out a call the draft already has, and the
   * menu stays open on the tick; the slash menu takes the same skill as
   * called. {@link WidgetConfig.composerSkills} is then ignored. The entry is
   * left out while no set is connected and nothing can connect one.
   */
  composerSkillList?: boolean;
  /**
   * With {@link WidgetConfig.composerSkillList}, for a host with no picker of
   * its own (neither {@link WidgetConfig.onManageSkillSets} nor
   * {@link WidgetConfig.onPickContextRooms}): the list also offers the
   * engine's sets that are not connected yet (`getContextFolders`), after
   * the connected ones of their cloud, under that cloud's row unless
   * {@link WidgetConfig.hideContextClouds} is on. A click connects one
   * and its skills come under it. Off by default: a host that leaves the
   * pickers out to lock the chat's sets (an agent's, for one who may not
   * change them) must not get them offered.
   */
  composerOfferSkillSets?: boolean;
  /**
   * What "Manage skill sets..." of the "+" menu's skill list
   * ({@link WidgetConfig.composerSkillList}) opens, where it differs from
   * the slash menu's - DocSpace opens an agent's edit form there for those
   * who may change the agent. The menu closes first. Omitted →
   * {@link WidgetConfig.onPickContextRooms}; with neither, there is no such
   * row.
   */
  onManageSkillSets?: () => void;
  /**
   * The rows of the "+" menu's Knowledge bases submenu, built by the host,
   * as {@link WidgetConfig.composerSkills} does for the skills. Unset → the
   * widget lists the engine's `getKnowledgeFolders` rooms (or, with
   * {@link WidgetConfig.onPickKnowledgeRooms}, the connected bases and
   * "Change rooms").
   */
  composerKnowledge?: ComposerMenuItem[];
  /**
   * The rows of the "+" menu's Data sources submenu, built by the host, as
   * {@link WidgetConfig.composerSkills} does for the skills. Unset → the
   * widget offers the context folders: the connected ones (opened through
   * {@link WidgetConfig.onOpenFolderContext}), "Change folder" and
   * "Disconnect folder" — or, with none connected, a Data sources row that
   * opens {@link WidgetConfig.onPickFolderContext}. A chat takes up to
   * `FOLDER_CONTEXTS_LIMIT` folders and rooms (the clouds store's
   * `addFolderContext` / `selectFolderContexts` / `deselectFolderContext`);
   * every round carries them as `actionArgs.folderContexts`.
   */
  composerDataSources?: ComposerMenuItem[];
  /**
   * Rows the host appends to the model picker's Permissions submenu, under
   * a separator after the tool-approval modes — a host setting of the same
   * kind, such as how the assistant's edits land in the document. One
   * level: `items` and `trailingAction` are ignored. The host owns
   * `checked` and passes the list in again after a click changes it; the
   * Permissions row keeps showing the tool-approval mode. Unset or empty →
   * the submenu lists the modes alone.
   */
  permissionsMenuItems?: ComposerMenuItem[];
  /**
   * Extra items appended to the composer's model (profile) picker dropdown,
   * rendered after a separator below the profile list. Each entry is either
   * an onClick item or, when `items` is set, a row opening a nested submenu
   * (presented per {@link WidgetConfig.dropdownNavigation}). Not rendered
   * while the picker is locked — see
   * {@link WidgetConfig.hideProfilePicker}.
   */
  profilePickerActions?: ProfilePickerAction[];
  /**
   * Fired when the user explicitly picks an entry in the composer's model
   * picker — a plain profile row (`actionId` undefined) or a
   * {@link ProfilePickerAction} row carrying a `profileId` (`actionId` is
   * that action's id, and `profile` is the aliased profile as selected,
   * i.e. named after the action's `text`). NOT fired by programmatic
   * changes: the initial auto-select, thread-switch profile restores, or
   * host calls to the profiles store.
   */
  onProfilePickerSelect?: (profile: Profile, actionId?: string) => void;
  /**
   * Awaited when the composer's model picker is asked to open, before the
   * menu shows: the host refreshes what its
   * {@link WidgetConfig.profilePickerActions} list (the AI projects) so the
   * picker opens on a current list instead of reading it on every mount.
   */
  onProfilePickerOpen?: () => void | Promise<void>;
  /**
   * Show the built-in "Add local image" item in the composer's "+"
   * (attachments) dropdown. Opt-in: the item appears only when this is `true`.
   * `false` / omitted hides it. The item rides on an internal HTML `<input>`
   * (not on `PlatformAdapter.file`), so enabling it needs no host file
   * capability — except under `attachFilesByPath` with a `pickFiles` host,
   * where it opens the host dialog and attaches the image by path instead.
   */
  addLocalImageEnabled?: boolean;
  /**
   * Attach files picked through "Add local file" / "Recent files" by path
   * only, without reading them. The model then gets the file name and path
   * instead of the text and must read the file through a tool the host
   * registers (`hostToolGroups` or an MCP server). "Add local image" follows
   * suit when the host has `pickFiles`: the dialog opens with
   * `IMAGE_PICK_FILTER` and the image is attached by path too, for the same
   * tool to read, instead of being inlined as base64. Opt-in: `false` /
   * omitted converts each file with `PlatformAdapter.file.convertFileToText`
   * and inlines the text, and reads images inline, as before.
   */
  attachFilesByPath?: boolean;
  /**
   * Pixel size of the send / stop glyph inside the composer's action button.
   * Defaults to `17`. Use this in hosts that need a larger or smaller send
   * icon; the button box around it is `composerActionSendBoxSize`.
   */
  composerActionSendSize?: number;
  /**
   * Pixel size of the send / stop button box itself — the square that carries
   * the accent fill. Defaults to `24`, so the glyph (`composerActionSendSize`)
   * sits inside with padding, and the whole action row is centred on it.
   */
  composerActionSendBoxSize?: number;
  /**
   * Pixel size of the action buttons below assistant and user messages —
   * copy, regenerate, edit, save, "more" — covering both the icon and its
   * square button box. Defaults to `20`.
   *
   * Numeric on purpose: the size is handed to the icon component, so a host
   * that shadows one of these glyphs through the `images` override keeps
   * control of how big it draws itself.
   */
  chatMessageActionsIconSize?: number;
  /**
   * Pixel size of the leading icon of a labeled form field (the optional
   * glyph before the field header). Defaults to `20`.
   */
  fieldContainerIconSize?: number;
  /**
   * Pixel size of the "about"/info icon buttons — the model form's Import
   * help trigger and each dropdown item's about button. Defaults to `20`.
   * The glyph itself can be swapped via the `images` override of
   * `btn-menu-about`.
   */
  aboutButtonSize?: number;
  /**
   * Disable the composer entirely. The input becomes non-editable (no
   * typing, no Enter-to-send) and every composer control — attachments,
   * prompts, model selector, send — is made non-interactive and dimmed, as
   * is the clarifying-question panel shown in the composer's place.
   * Pair it with {@link WidgetConfig.composerHeader} to explain why (e.g.
   * an "AI features aren't active" banner). The composer root also carries
   * a `composer-disabled` class for host CSS targeting. Defaults to `false`.
   */
  composerDisabled?: boolean;
  /**
   * Placeholder text shown in the (empty) composer input. Overrides the
   * built-in localized "Ask anything…" string. Not translated — the host
   * supplies the exact text to display. Omit to keep the built-in string.
   */
  composerPlaceholder?: string;
  /**
   * Show the welcome screen (title + description) at the top of a new (empty)
   * chat. Opt-in: hidden by default, set to `true` to render it. The title and
   * description come from {@link WidgetConfig.welcomeTitle} /
   * {@link WidgetConfig.welcomeDescription} (or their built-in localized
   * strings when those are omitted).
   */
  showWelcome?: boolean;
  /**
   * Title shown on the welcome screen of a new (empty) chat. Overrides the
   * built-in localized "WelcomeTitle" string. Not translated — the host
   * supplies the exact text to display. Omit to keep the built-in string.
   */
  welcomeTitle?: string;
  /**
   * Description shown under the title on the welcome screen of a new (empty)
   * chat. Overrides the built-in localized "WelcomeDescription" string. Not
   * translated — the host supplies the exact text to display. Omit to keep
   * the built-in string.
   */
  welcomeDescription?: string;
  /**
   * Clickable prompt suggestions shown above the composer in a new
   * (empty) chat only. Each item is `{ name, prompt }`; clicking inserts
   * its `prompt` into the composer input. Capped at 20 — extras are
   * ignored.
   */
  suggestions?: Suggestion[];
  /**
   * Arbitrary content rendered at the very top of a new (empty) chat
   * (above the welcome screen, with a 12px top offset). Rendered whenever a
   * node is provided, independent of {@link WidgetConfig.suggestions} — pass
   * no node to opt out.
   */
  suggestionsHeader?: React.ReactNode;
  /**
   * Arbitrary content rendered directly above the composer, in both the
   * empty and non-empty chat states. Use it to inject a host-owned banner
   * or notice — e.g. an "AI features aren't active" call-to-action. Spans
   * the composer's width; the host owns the markup and styling. Omit to
   * render nothing.
   */
  composerHeader?: React.ReactNode;
  /**
   * What keeps the chat from working right now — an empty wallet, a
   * spending limit reached — shown as a warning bar directly above the
   * composer, under {@link WidgetConfig.composerHeader}. It describes a
   * state, not an event: the host sets it while the state lasts and clears
   * it (`null`) the moment the state ends, e.g. on a wallet top-up, so the
   * bar never outlives its cause. The errored answer itself keeps its own
   * past-tense note in the history.
   *
   * With `blocksSending` the user can still type, but the Send button,
   * Enter, the Retry of an interrupted answer and the Submit of the
   * clarifying-question panel are off until the notice is cleared — every
   * send would only fail the same way again. Closing the questions starts
   * no round and stays available. Omit or pass `null` to render nothing.
   */
  composerNotice?: ComposerNotice | null;
  /**
   * Handler for the "Import" link in the add-profile card. The host
   * owns the entire import flow (file picker, parsing, registering a
   * custom provider via `registerProvider`, etc.); the widget only
   * calls `preventDefault` on the anchor before invoking the callback.
   *
   * Return value (optional, awaited):
   * - `Partial<ModelFormValues>` — fields to pre-fill in the
   *   add-profile form. Provided fields are merged onto the current
   *   values; absent fields are left untouched. When `provider` and
   *   `baseUrl` are present, the model list is refreshed automatically
   *   and any imported `model` is preserved if it appears in that
   *   list.
   * - `null` / `undefined` / no return — leave the form as is (use
   *   this on cancel or error).
   *
   * Synchronous `() => void` handlers from older hosts remain valid
   * — they fall under the "no return" case.
   */
  onProfileImportClick?: () =>
    | void
    | Partial<ModelFormValues>
    | null
    | Promise<Partial<ModelFormValues> | null | void>;
  /**
   * Render the "Add model" form in a two-row (horizontal) layout
   * instead of the default single-column stack. Honored both by the
   * Settings → AI Models page and the InitialSetup screen the chat
   * surface falls back to when no profiles are configured. Use this
   * in wider hosts where the extra horizontal space is available.
   */
  isAddModelCardHorizontal?: boolean;
  /**
   * Persist the Web Search settings on an explicit Save button instead of
   * saving implicitly on input blur / provider select.
   * @default "blur"
   */
  webSearchSaveMode?: "blur" | "button";
  /**
   * Handler for the "Download template" link shown in the add-profile
   * card's info tooltip. Used by hosts that ship a downloadable JSON /
   * config template for custom providers. The widget calls
   * `preventDefault` on the underlying anchor; everything else (fetch,
   * save dialog, etc.) is the host's responsibility. When omitted, the
   * link remains inert.
   */
  onDownloadTemplate?: () => void;
  /**
   * Handler for opening a host-owned "Custom Providers" screen. When
   * provided, a "Custom Providers" button is shown next to "Add Model"
   * on the AI Models settings page; clicking it invokes this callback.
   * When omitted, the button is not rendered.
   */
  onOpenCustomProvider?: () => void;
  /**
   * Host-owned flow behind the composer model picker's "Add model..." row.
   * When provided, the row calls this instead of opening the built-in
   * "Connect AI Model" dialog — for hosts whose widget frame is too small
   * to hold it and that show the form in a window of their own. Resolve
   * with the new profile's id to have the picker reload the profiles and
   * select it; resolve with nothing when the user cancelled. When omitted,
   * the built-in dialog is used.
   */
  onAddModel?: () => Promise<string | null | undefined> | void;
  /**
   * Custom confirmation for deleting a profile (AI model). When provided,
   * the widget's built-in confirmation dialog is NOT shown — the host owns
   * the confirmation UI (e.g. its own modal) and resolves the result:
   * - `true` — the widget proceeds with the deletion
   * - `false` / `undefined` / no return (or a rejected promise) — cancelled,
   *   nothing is deleted
   *
   * The widget always performs the actual deletion itself on confirm; the
   * host only owns the confirmation step. When omitted, the built-in
   * confirmation dialog is used.
   */
  onDeleteProfile?: (
    profile: Profile
  ) => boolean | void | Promise<boolean | void>;
  /**
   * Custom confirmation for deleting a chat (thread). When provided, the
   * widget's built-in confirmation dialog is NOT shown — the host owns the
   * confirmation UI (e.g. its own modal) and resolves the result:
   * - `true` — the widget proceeds with the deletion
   * - `false` / `undefined` / no return (or a rejected promise) — cancelled,
   *   nothing is deleted
   *
   * The widget always performs the actual deletion itself on confirm; the
   * host only owns the confirmation step. When omitted, the built-in
   * confirmation dialog is used.
   */
  onDeleteThread?: (thread: Thread) => boolean | void | Promise<boolean | void>;
  /**
   * Custom UI for creating a new prompt folder. When provided, the widget's
   * built-in "New prompt folder" dialog is NOT shown — the host owns the
   * input UI (e.g. its own modal) and resolves the folder name:
   * - a non-empty string — the widget creates the folder (and saves the
   *   prompt into it)
   * - `""` / `undefined` / no return (or a rejected promise) — cancelled,
   *   nothing is created
   *
   * The widget always performs the actual creation itself; the host only
   * owns the name-input step. When omitted, the built-in dialog is used.
   *
   * @param defaultName suggested folder name (the localized "New folder")
   */
  onCreatePromptFolder?: (
    defaultName: string
  ) => string | void | Promise<string | void>;
  /**
   * Custom UI for renaming a prompt folder. When provided, the widget's
   * built-in "Rename folder" dialog is NOT shown — the host owns the input
   * UI (e.g. its own modal) and resolves the new folder name:
   * - a non-empty string — the widget renames the folder
   * - `""` / `undefined` / no return (or a rejected promise) — cancelled,
   *   the folder keeps its current name
   *
   * The widget always performs the actual rename itself; the host only
   * owns the name-input step. When omitted, the built-in dialog is used.
   *
   * @param currentName the folder's current name (to prefill the input)
   * @param folderId the id of the folder being renamed
   */
  onRenamePromptFolder?: (
    currentName: string,
    folderId: string
  ) => string | void | Promise<string | void>;
  /**
   * Custom UI for deleting a prompt folder. When provided, the widget's
   * built-in "Delete folder" confirmation dialog is NOT shown — the host owns
   * the confirmation UI (e.g. its own modal) and resolves whether to proceed:
   * - `true` — the widget deletes the folder
   * - `false` / `undefined` / no return (or a rejected promise) — cancelled,
   *   the folder is kept
   *
   * The widget always performs the actual deletion itself; the host only owns
   * the confirmation step. When omitted, the built-in dialog is used.
   *
   * @param currentName the folder's current name (to show in the confirmation)
   * @param folderId the id of the folder being deleted
   */
  onDeletePromptFolder?: (
    currentName: string,
    folderId: string
  ) => boolean | void | Promise<boolean | void>;
  /**
   * Custom UI for deleting a saved prompt. When provided, the widget's
   * built-in "Delete prompt" confirmation dialog is NOT shown — the host owns
   * the confirmation UI (e.g. its own modal) and resolves whether to proceed:
   * - `true` — the widget deletes the prompt
   * - `false` / `undefined` / no return (or a rejected promise) — cancelled,
   *   the prompt is kept
   *
   * The widget always performs the actual deletion itself; the host only owns
   * the confirmation step. When omitted, the built-in dialog is used.
   *
   * @param currentName the prompt's name (to show in the confirmation)
   * @param promptId the id of the prompt being deleted
   */
  onDeletePrompt?: (
    currentName: string,
    promptId: string
  ) => boolean | void | Promise<boolean | void>;
  /**
   * Custom UI for creating a prompt. When provided, the widget's built-in
   * "Save prompt" path (which auto-names from the message) is replaced — the
   * host owns the name/text input UI (e.g. its own window) and resolves the
   * prompt fields:
   * - a {@link PromptDraft} with a non-empty `name` — the widget creates the
   *   prompt (in the same folder it was triggered from)
   * - `undefined` / no return / empty `name` (or a rejected promise) —
   *   cancelled, nothing is created
   *
   * The widget always performs the actual creation itself; the host only
   * owns the input step. When omitted, the prompt is saved directly with a
   * name derived from the message text.
   *
   * @param draft suggested fields — `name` (message text, truncated), the
   *   full `text`, the target `folderId` (`null` for the root list), and
   *   `folders` (all existing prompt folders, for a folder picker). Return a
   *   {@link PromptResult}; set its `folderId` to choose where to save
   *   (omit it to keep the suggested one).
   */
  onCreatePrompt?: (
    draft: PromptDraft & {
      folderId: string | null;
      folders: PromptFolderInfo[];
    }
  ) => PromptResult | void | Promise<PromptResult | void>;
  /**
   * Custom UI for editing a prompt. When provided, the widget's built-in
   * "Edit prompt" dialog is NOT shown — the host owns the input UI (e.g. its
   * own window) and resolves the updated fields:
   * - a {@link PromptDraft} with a non-empty `name` — the widget saves the
   *   update
   * - `undefined` / no return / empty `name` (or a rejected promise) —
   *   cancelled, nothing is changed
   *
   * The widget always performs the actual update itself; the host only owns
   * the input step. When omitted, the built-in dialog is used.
   *
   * @param prompt the current prompt being edited (`id`, `name`, `text`, its
   *   `folderId`, `null` when in the root list, and `folders` — all existing
   *   prompt folders, for a folder picker). Return a {@link PromptResult}; set
   *   its `folderId` to move the prompt (omit it to keep the current folder).
   */
  onEditPrompt?: (
    prompt: PromptDraft & {
      id: string;
      folderId: string | null;
      folders: PromptFolderInfo[];
    }
  ) => PromptResult | void | Promise<PromptResult | void>;
  /**
   * Confirmation gate fired when the user navigates away from the MCP
   * servers tab while the inline config editor holds unsaved edits. The
   * host shows its own warning UI and resolves the result:
   * - `true` — discard the edits and proceed with the navigation
   * - `false` / `undefined` / no return (or a rejected promise) — stay on
   *   the MCP tab, keeping the edits
   *
   * When omitted, navigation proceeds without prompting (edits are
   * dropped, as before).
   */
  onDiscardMcpChanges?: () => boolean | void | Promise<boolean | void>;
  /**
   * Invoked after the user approves a tool call, once its result has been
   * resolved from the core stream — but BEFORE the confirmation dialog
   * closes and the stream continues. The dialog stays open in a pending
   * (loading) state from the "Allow" click until this callback settles, so
   * the host can inspect/persist the result synchronously or await async
   * work. The result is passed through unchanged; returning a value does
   * not alter it. Once the callback settles, the dialog closes and the
   * stream resumes.
   *
   * The second argument carries the tool-call context the result belongs
   * to: the (fully-qualified) `toolName`, the `toolArgs` the model called
   * it with, the provider `callId` (when present), and the `threadId`.
   */
  onToolCallApproveResult?: (
    result: unknown,
    ctx: ToolCallApproveContext
  ) => void | Promise<void>;
  /**
   * Lets the host answer a message itself instead of handing it to the
   * agent. Asked once per message the user sends, after the `beforeSend`
   * middleware and after the user's bubble is on screen, before any tool
   * is read or any request is made. Stop works while it runs
   * (`ctx.signal`).
   *
   * - `null`, or a throw (logged): the message goes to the agent exactly
   *   as it does without the hook.
   * - `{ reply }`: one short request to the model with this system prompt
   *   and the user's message alone (attachments by name): no tools, no
   *   history, no thread id. For a clarifying question.
   * - `{ call }`: no request to the model. The chat shows a tool card
   *   named `call.title`, runs `call.run`, then asks the model for a short
   *   closing reply with the prompt `call.summarize(result)` returns, the
   *   same bare way.
   *
   * Neither answer adds anything to the agent's tools or system prompt, so
   * a later message the host does not take starts the agent as in any
   * other thread; the agent reads a finished call as a line of text.
   * Regenerating a reply made this way asks the agent, not the hook.
   *
   * @see InterceptSendResult
   */
  interceptSend?: (
    ctx: InterceptSendContext
  ) => Promise<InterceptSendResult | null>;
  /**
   * Rewrites the text and the action of the note under an interrupted
   * answer ("Response interrupted: ..."). Called before the widget renders,
   * with the normalized {@link ChatErrorPayload} — branch on `payload.code`
   * (e.g. `"insufficient_funds"`, `"auth"`, `"rate_limit"`), never on the
   * provider's message text — and the {@link ChatErrorContext} the error
   * belongs to.
   *
   * The note records an event, so write it in the past tense and leave the
   * current state (an empty wallet, a limit reached) and its call to action
   * to {@link WidgetConfig.composerNotice}. Return a {@link ChatErrorOverride}
   * to replace the text (`title`) or the Retry link; every field is optional
   * and an omitted one keeps the widget's default. `description` is no
   * longer rendered. Return `null` / `undefined` for the codes you don't
   * handle. The note itself — layout, colour, `role="alert"` — stays
   * library-owned, so a host cannot break the chat's appearance; a throw is
   * caught and logged and the defaults are used.
   *
   * @example
   * ```tsx
   * formatChatError={(payload, { providerType }) =>
   *   payload.code === "insufficient_funds" && providerType === "onlyoffice"
   *     ? { title: t("InterruptedWalletEmpty") }
   *     : null
   * }
   * ```
   */
  formatChatError?: (
    payload: ChatErrorPayload,
    ctx: ChatErrorContext
  ) => ChatErrorOverride | null | undefined;
  /**
   * Takes over files arriving on the chat surface — both a drag-and-drop
   * and a clipboard paste (a pasted screenshot is a `File` like any other).
   * When provided, the raw {@link File} list goes to this callback and the
   * widget's built-in handling (reading images as data URLs / text files as
   * text and attaching them in-memory, ignoring binary Office/PDF drops) is
   * skipped entirely. Use this to route every incoming file through the same
   * path as the composer's upload button — e.g. a host that uploads to
   * portal storage and attaches by file id.
   *
   * Hosts whose backend cannot persist a base64 draft (DocSpace, whose
   * `attachments/save-image*` routes are unmounted) **must** provide this:
   * it is the only path by which an image reaches the chat there.
   *
   * The drag-over highlight/overlay is still driven by the widget; only the
   * payload handling is delegated. When omitted, the built-in
   * read-and-attach behavior is used.
   */
  onDropFiles?: (files: File[]) => void | Promise<void>;
  /**
   * Minimum severity that reaches the console. The library logs through a
   * single module-global logger; setting this raises the threshold so noisy
   * `info`/`debug` tracing (MCP startup, image generation, …) is suppressed:
   * - `"debug"` (default) — log everything, unchanged behavior.
   * - `"warn"` — drop `info`/`debug`, keep warnings and errors.
   * - `"error"` — errors only.
   * - `"silent"` — suppress all output.
   *
   * Applies globally (the logger is a singleton), not per widget instance.
   * When omitted, the current level is left untouched, so a host that calls
   * the exported `setLogLevel` directly is not overridden.
   */
  logLevel?: LogLevel;
  /**
   * Debug export mode: when `true`, every export/copy path writes the full
   * message model into the produced document instead of only the
   * user/assistant prose — tool calls with their arguments and results,
   * reasoning blocks and attachment markers are all included, nothing is
   * cut out.
   *
   * Intended for hosts that opened the editor in debug mode, so a support
   * engineer can save a chat and see exactly what the model did.
   *
   * Applies globally (the serializers are module-level, like the logger),
   * not per widget instance. When omitted, the current state is left
   * untouched, so a host that calls the exported `setVerboseExport`
   * directly is not overridden.
   *
   * This flag can only turn verbose export *on*. The desktop editor's own
   * debug build enables it independently — it appends a `DebugMode` token to
   * the User-Agent — and `debugExport: false` does not switch that off.
   */
  debugExport?: boolean;
  /**
   * Usage debug mode: when `true`, every assistant reply shows what its
   * requests spent — prompt and output tokens, how much of the prompt was
   * read from or written to the provider's cache, reasoning tokens, the
   * price where the provider reports one (OpenRouter, xAI), the time to
   * the first token and the whole round. The same figures are written to
   * the debug export and, one line per provider round, to the log, where
   * the provider's raw usage object rides along.
   *
   * The figures themselves are recorded on every reply regardless of this
   * flag (`metadata.steps[].stats`), so turning it on also shows them for
   * replies that are already in the thread. Only the raw usage object is
   * kept solely while the mode is on.
   *
   * Applies globally (the providers and the serializers are module-level,
   * like the logger), not per widget instance. When omitted, the current
   * state is left untouched, so a host that calls the exported
   * `setUsageDebug` directly is not overridden.
   *
   * As with {@link WidgetConfig.debugExport}, the desktop editor's debug
   * build turns the mode on by itself, and `false` does not switch that off.
   */
  debugUsage?: boolean;
}

/** Prompt fields exchanged with the host's create/edit windows. */
export interface PromptDraft {
  name: string;
  text: string;
}

/** Minimal prompt folder shape passed to the host for folder pickers. */
export interface PromptFolderInfo {
  id: string;
  name: string;
}

/**
 * Resolved prompt fields returned by the host's create/edit windows — the
 * {@link PromptDraft} plus an optional `folderId` choosing the target folder
 * (`null` for the root list). When `folderId` is omitted, the widget keeps
 * the folder the action was triggered from.
 */
export interface PromptResult extends PromptDraft {
  folderId?: string | null;
}

/** Context passed to {@link WidgetConfig.formatChatError} alongside the payload. */
export interface ChatErrorContext {
  /** Thread the errored turn belongs to; empty for a not-yet-persisted chat. */
  threadId?: string;
  /**
   * Provider type of the chat's current profile (`"onlyoffice"` is the
   * DocSpace gateway), to tell the host's own billing failure from a
   * provider's. It is the profile selected now, which for an older errored
   * turn may differ from the one that produced it.
   */
  providerType?: ProviderType;
  /**
   * Text the widget would render by default — the localized past-tense
   * note for the code (`ChatInterrupted.<code>`, a generic one for an
   * unknown code). Use it to decorate instead of replacing.
   */
  defaultTitle: string;
  /** The error code; kept for hosts that read it, no longer rendered. */
  defaultDescription: string;
}

/**
 * Host replacement for the error box's text and action, returned from
 * {@link WidgetConfig.formatChatError}. Every field is optional — omit one
 * to keep the widget's default for that slot.
 */
export interface ChatErrorOverride {
  /** Replaces the box's title line. */
  title?: string;
  /** Replaces the line below the title, which defaults to the error code. */
  description?: string;
  /**
   * Replaces the built-in "Retry" button:
   * - omitted — the default Retry, which replays the errored turn
   * - `null` — no button at all, for errors that retrying cannot fix
   * - `{ text }` — Retry's behavior under a different label
   * - `{ onClick }` — the host's own action instead of a retry
   *
   * A throw from `onClick` is caught and logged.
   */
  action?: ChatErrorAction | null;
  /**
   * How the error is drawn under the answer:
   * - `"box"` (default) — the red error box with a button
   * - `"note"` — a muted line with a pause icon and a Retry link, for an
   *   answer a state cut short (an empty wallet, a spending limit) while a
   *   {@link WidgetConfig.composerNotice} tells the user about that state
   */
  appearance?: "box" | "note";
}

/** A state notice above the composer — see {@link WidgetConfig.composerNotice}. */
export interface ComposerNotice {
  /** Bold first line: what is going on, in the present tense. */
  title: string;
  /** Second line: why, or what to do. */
  description?: string;
  /** A button on the right that fixes the state, e.g. "Top up wallet". */
  action?: { text: string; onClick: () => void };
  /**
   * Turns sending and Retry off while the notice is shown. Leave it off for
   * a state the widget cannot see end (credits topped up at a provider):
   * there the next successful answer is what clears the notice.
   */
  blocksSending?: boolean;
}

/** Button descriptor for {@link ChatErrorOverride.action}. */
export interface ChatErrorAction {
  /** Button label; defaults to the localized "Retry". */
  text?: string;
  /** Runs instead of the built-in retry when provided. */
  onClick?: () => void;
}

/** What {@link WidgetConfig.interceptSend} is asked with. */
export interface InterceptSendContext {
  /** The thread the message goes to, `""` for a new chat. */
  threadId: string;
  /** The message text, as the `beforeSend` middleware left it. */
  text: string;
  /** The files attached to the message, after `beforeSend`. */
  files: TAttachmentRef[];
  /** The images attached to the message, after `beforeSend`. */
  images: TAttachmentRef[];
  /** The messages on screen before this one, oldest first. */
  history: ThreadMessageLike[];
  /** The profile the round runs on. */
  profileId: string;
  /** Aborted when the user presses Stop. */
  signal: AbortSignal;
}

/** What {@link HostCall.run} gets next to the arguments. */
export interface HostCallRunContext {
  /** Aborted when the user presses Stop; pass it to whatever `run` awaits. */
  signal: AbortSignal;
  /**
   * Reports a step, drawn under the call's card while it runs. Drawn only
   * with {@link WidgetConfig.toolProgress} on; otherwise it does nothing.
   */
  onProgress: ProgressCallback;
  /** The widget's tool aggregator, e.g. to call an MCP tool directly. */
  servers: Servers;
  /** The widget's API, e.g. `api.ai.sendCustom` for a request of the host's own. */
  api: ServerAPI;
}

/** A call the host runs for a message it intercepted. */
export interface HostCall {
  /** The name on the call's card. */
  title: string;
  /** Shown on the card as the call's arguments and handed to {@link run}. */
  args: Record<string, unknown>;
  /**
   * Does the work. What it resolves with is stored as the call's result.
   * A throw ends the round with an error and an `{ error }` result; the
   * model is not asked. After Stop the result is stored and the model is
   * not asked either.
   */
  run: (
    args: Record<string, unknown>,
    ctx: HostCallRunContext
  ) => Promise<unknown>;
  /**
   * The system prompt of the closing reply. The request carries nothing of
   * the result but what this prompt says about it.
   */
  summarize: (result: unknown) => SystemPromptOverride;
}

/**
 * The host's answer to {@link WidgetConfig.interceptSend}: a short reply
 * from the model under the host's prompt, or a call the host runs itself.
 */
export type InterceptSendResult =
  | { reply: SystemPromptOverride }
  | { call: HostCall };

/** Context for the tool call whose result is passed to {@link WidgetConfig.onToolCallApproveResult}. */
export interface ToolCallApproveContext {
  toolName: string;
  toolArgs: Record<string, unknown>;
  callId?: string;
  threadId?: string;
}

const WidgetConfigContext = createContext<WidgetConfig>({});

export interface WidgetConfigProviderProps {
  config?: WidgetConfig;
  children: React.ReactNode;
}

export const WidgetConfigProvider = ({
  config,
  children,
}: WidgetConfigProviderProps) => {
  const value = useMemo<WidgetConfig>(() => config ?? {}, [config]);

  // Apply the log level synchronously during render (module-global side
  // effect, same pattern the stores use for their global holders) so it takes
  // effect before children emit anything on first paint. Only when explicitly
  // set — otherwise a host-side `setLogLevel` call is left intact.
  if (value.logLevel) setLogLevel(value.logLevel);

  // Same synchronous-during-render treatment for the debug-export switch:
  // the export serializers are module-level and must already agree with the
  // config before any action bar can fire.
  if (value.debugExport !== undefined) setVerboseExport(value.debugExport);

  // And for the usage debug mode, which the providers read while a reply
  // streams and the message footer reads on render.
  if (value.debugUsage !== undefined) setUsageDebug(value.debugUsage);

  return (
    <WidgetConfigContext.Provider value={value}>
      {children}
    </WidgetConfigContext.Provider>
  );
};

export const useWidgetConfig = (): WidgetConfig => {
  return useContext(WidgetConfigContext);
};
