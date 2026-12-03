import logger from "../../../shared/logger";
import type { TMCPItem } from "../../../shared/mcp-item";
import type { ReasoningLevel } from "../../../shared/reasoning-level";
import type { SourceMeta } from "../../../shared/source-meta";
import { stripToolIntent } from "../../../shared/tool-intent";
import {
  createProgressLog,
  type Progress,
  type ProgressCallback,
} from "../../../shared/tool-progress";
import type { ActionArgs } from "../../actions/types";
import type { StorageAdapter } from "../../storage";
import type { ToolPermissionMode } from "../../../shared/tool-permission-mode";
import type { ToolsAdapter } from "../../tools-adapter";
import {
  callToolSearchTool,
  deferTools,
  getToolSearchTool,
  SEARCH_TOOLS_TOOL,
} from "../../../shared/tool-search";
import { supportsToolSearch } from "../../providers/tool-search";
import { supportsProgrammaticTools } from "../../providers/programmatic-tools";
import { ASK_USER_TOOL } from "../../../shared/ask-user";
import { isAllowAlwaysListed } from "../tools/allow-always";
import { readToolPermissionMode, resolveAutoAllow } from "../tools/auto-allow";
import type { Profile } from "../../types";
import {
  callWebSearchTool,
  getWebSearchTools,
  WEB_SEARCH_TYPE,
} from "../web-search";
import {
  callImageGenerationTool,
  getImageGenerationTools,
  IMAGE_GENERATION_TYPE,
  type ProfileFetchResolver,
} from "./sources/image-generation";
import {
  callSkillsTool,
  getSkillsTools,
  READ_SKILL_TOOL,
  type ResolvedRoomSkills,
  SKILLS_TYPE,
} from "../context/skills";
import {
  patchToolCallProgress,
  readToolCall,
  readToolCallArgs,
  resumeChat,
  type ToolCallOutcome,
} from "./tool-call";
import type { ChatEvent } from "./types";

/**
 * Where a tool came from on the way into the request:
 * - `"user"` — supplied by the caller via `actionArgs.tools`,
 * - `"adapter"` — contributed by the configured {@link ToolsAdapter} or
 *   by a built-in source assembled engine-side (web-search, image
 *   generation),
 * - `"unknown"` — the model produced a name that was not in either list
 *    (typically a provider-built-in such as cited search results).
 */
export type ToolSource = "user" | "adapter" | "unknown";

/**
 * Aggregated tool context built once at the start of a chat request and
 * reused for the duration of the stream (including any resume rounds).
 */
export type ToolContext = {
  /** Tools supplied by the caller. */
  userTools: TMCPItem[];
  /** Adapter + built-in (web-search, image-generation) tools. */
  adapterTools: TMCPItem[];
  /** `userTools` overlaid on top of `adapterTools` — what the model sees. */
  mergedTools: TMCPItem[];
  /** Lookup set used by {@link resolveToolSource}. */
  userToolNames: Set<string>;
  /** Lookup set used by {@link resolveToolSource}. */
  adapterToolNames: Set<string>;
  /**
   * Subset of {@link adapterToolNames} contributed by server-side system
   * sources. These pause for UI approval (unless always-allowed) yet
   * still execute in-engine — see `AIEngineDeps.systemServerTypes`.
   */
  systemToolNames: Set<string>;
};

/**
 * Build the tool context for one chat request. Fetches every server-
 * side source in parallel — pluggable {@link ToolsAdapter}, built-in
 * web-search, built-in image-generation, and the persisted disabled
 * map — then merges with the caller-supplied list (`userTools` win on
 * `name` collision) and drops anything the user has turned off in
 * `storage.toolPrefs.readDisabled()`.
 *
 * The persisted disabled-map applies to every tool whose group is known:
 * the server-side ones (built-ins + adapter), where `serverType` comes
 * from the grouping, and any caller-supplied one carrying its own
 * {@link TMCPItem.serverType}. The engine is therefore the single
 * authority on the disabled map — a caller need not (and should not)
 * pre-filter, so a toggle flipped elsewhere takes effect on the next
 * round in both directions. Caller-supplied tools with no `serverType`
 * (clients older than the field) stay unfiltered here and rely on the
 * caller's own pre-filtering, as before.
 *
 * On top of that, every tool — caller-supplied and server-side alike —
 * carrying its own `enabled: false` is dropped before the model ever sees
 * it, per the `TMCPItem.enabled` contract: a tool the caller explicitly
 * disabled must not be callable, produce a stored tool call, or pause the
 * stream on approval.
 */
export async function buildToolContext(
  storage: StorageAdapter,
  adapter: ToolsAdapter | undefined,
  userTools: TMCPItem[],
  entityId?: string,
  config?: { attachmentId: string[] },
  systemServerTypes: string[] = [],
  disableBuiltinImageTool = false,
  skills?: ResolvedRoomSkills
): Promise<ToolContext> {
  const [adapterCustom, webSearchTools, imageGenerationTools, disabled] =
    await Promise.all([
      adapter?.getTools(entityId, config) ??
        Promise.resolve<Record<string, TMCPItem[]>>({}),
      getWebSearchTools(storage, entityId),
      // Host opt-out: skip the built-in `generate_image` tool entirely
      // (no assignment read either) so it's never offered to the model.
      disableBuiltinImageTool
        ? Promise.resolve<TMCPItem[]>([])
        : getImageGenerationTools(storage),
      storage.toolPrefs.readDisabled(entityId),
    ]);

  const grouped: Record<string, TMCPItem[]> = {
    ...adapterCustom,
    [WEB_SEARCH_TYPE]: webSearchTools,
    [IMAGE_GENERATION_TYPE]: imageGenerationTools,
    // Only while the round has enabled skills — the index in the prompt and
    // this tool appear and disappear together.
    [SKILLS_TYPE]: getSkillsTools(skills),
  };
  // Filter at the entry point so every derived field (mergedTools,
  // userToolNames) agrees: a disabled tool must not linger in the lookup
  // sets either, or a call to it would still resolve as a user tool and
  // pause the stream on `tool-call-pending`.
  const enabledUserTools = userTools.filter(
    (t) => t.enabled !== false && !isDisabledByPrefs(t, disabled)
  );
  const adapterTools = flattenAndFilter(grouped, disabled);
  // Sorted by name: the tool list heads the prefix the model caches, and
  // the sources answer in whatever order they like (an MCP server's
  // `tools/list`, the adapter's group map). Any reshuffle between two
  // rounds would invalidate the whole cached prefix, history included.
  const mergedTools = mergeToolsByName(adapterTools, enabledUserTools).sort(
    (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );

  const systemToolNames = new Set<string>();
  for (const type of systemServerTypes) {
    for (const tool of adapterCustom[type] ?? [])
      systemToolNames.add(tool.name);
  }

  return {
    userTools: enabledUserTools,
    adapterTools,
    mergedTools,
    userToolNames: new Set(enabledUserTools.map((t) => t.name)),
    adapterToolNames: new Set(adapterTools.map((t) => t.name)),
    systemToolNames,
  };
}

/** The built-in groups: their tools are few and stay loaded. */
const ALWAYS_LOADED_TYPES: ReadonlySet<string> = new Set([
  WEB_SEARCH_TYPE,
  IMAGE_GENERATION_TYPE,
  SKILLS_TYPE,
]);

/**
 * Settle which tools of a round are held back until `search_tools` finds
 * them, now that the profile is known. On a profile whose provider loads
 * a tool on demand, the tools of MCP servers are deferred once the round
 * carries enough tools, and `search_tools` joins the list as an
 * engine-run tool. On any other profile, and when a source already has a
 * tool named `search_tools`, every `deferLoading` mark is cleared, so a
 * source that set one cannot hide a tool from a model that has no way to
 * find it.
 *
 * @param ctx - The context {@link buildToolContext} built.
 * @param profile - The profile of the round.
 * @returns A context whose `mergedTools` carry the final marks.
 */
export function withToolSearch(
  ctx: ToolContext,
  profile: Parameters<typeof supportsToolSearch>[0]
): ToolContext {
  // A source's own tool of that name wins: the engine's would shadow it,
  // and without the engine's search a deferred tool could never be found,
  // so nothing is deferred at all.
  const taken = ctx.mergedTools.some((tool) => tool.name === SEARCH_TOOLS_TOOL);
  if (taken || !supportsToolSearch(profile)) {
    const cleared = ctx.mergedTools.map((tool) =>
      tool.deferLoading === undefined ? tool : withoutDefer(tool)
    );
    return { ...ctx, mergedTools: cleared };
  }
  const marked = deferTools(ctx.mergedTools, ALWAYS_LOADED_TYPES);
  const searchTool = getToolSearchTool(marked);
  if (!searchTool) return { ...ctx, mergedTools: marked };
  return {
    ...ctx,
    adapterTools: [...ctx.adapterTools, searchTool],
    // Last: every other tool keeps the place the cached prefix has it in.
    mergedTools: [...marked, searchTool],
    adapterToolNames: new Set([...ctx.adapterToolNames, searchTool.name]),
  };
}

function withoutDefer(tool: TMCPItem): TMCPItem {
  const { deferLoading, ...rest } = tool;
  void deferLoading;
  return rest;
}

/**
 * Tools no program may call, whatever the permission mode: the search
 * for deferred tools runs between model rounds and cannot be reached from
 * inside a program, and a question to the user would hold the program
 * until somebody answers.
 */
const DIRECT_ONLY_TOOLS: ReadonlySet<string> = new Set([
  SEARCH_TOOLS_TOOL,
  ASK_USER_TOOL,
]);

/** Groups whose results are pictures; a program reads text only. */
const DIRECT_ONLY_TYPES: ReadonlySet<string> = new Set([IMAGE_GENERATION_TYPE]);

/** Where {@link withProgrammaticTools} reads the permission state. */
export type ProgrammaticToolsScope = {
  /** The host's switch, `AIEngineDeps.programmaticToolCalling`. */
  enabled: boolean;
  storage: StorageAdapter;
  entityId?: string;
  defaultToolPermissionMode?: ToolPermissionMode;
};

/**
 * Settle which tools of a round a program may call (see
 * `shared/programmatic-tools`). With the host's switch on and a profile
 * whose provider runs programs, those are the tools that would run
 * without the approval dialog right now — the verdict of
 * {@link resolveAutoAllow} under the user's permission mode — because a
 * program waiting on a dialog is a program timing out. Under "ask" that
 * is no tool at all, and programs stay off. In every other case the
 * marks are cleared, a source's own included.
 *
 * @param ctx - The context of the round, after {@link withToolSearch}.
 * @param profile - The profile of the round.
 * @param scope - The switch and where to read the permission state.
 * @returns A context whose `mergedTools` carry the final marks.
 */
export async function withProgrammaticTools(
  ctx: ToolContext,
  profile: Parameters<typeof supportsProgrammaticTools>[0],
  scope: ProgrammaticToolsScope
): Promise<ToolContext> {
  const supported = scope.enabled && supportsProgrammaticTools(profile);
  if (!supported) {
    if (!ctx.mergedTools.some((tool) => tool.allowedCallers !== undefined)) {
      return ctx;
    }
    return { ...ctx, mergedTools: ctx.mergedTools.map(withoutCallers) };
  }
  const [allowList, mode] = await Promise.all([
    scope.storage.toolPrefs.readAllowAlways(scope.entityId),
    readToolPermissionMode(
      scope.storage,
      scope.entityId,
      scope.defaultToolPermissionMode
    ),
  ]);
  const mergedTools = ctx.mergedTools.map((tool): TMCPItem => {
    const open =
      !DIRECT_ONLY_TOOLS.has(tool.name) &&
      !(tool.serverType && DIRECT_ONLY_TYPES.has(tool.serverType)) &&
      resolveAutoAllow(mode, {
        allowListed: isAllowAlwaysListed(
          allowList,
          tool.serverType,
          tool.name
        ),
        requireApproval: tool.requireApproval,
        annotations: tool.annotations,
      });
    return open
      ? { ...tool, allowedCallers: ["direct", "programmatic"] }
      : withoutCallers(tool);
  });
  return { ...ctx, mergedTools };
}

function withoutCallers(tool: TMCPItem): TMCPItem {
  if (tool.allowedCallers === undefined) return tool;
  const { allowedCallers, ...rest } = tool;
  void allowedCallers;
  return rest;
}

/**
 * Whether the persisted disabled map turns `tool` off. Decidable only for
 * a tool that carries its own {@link TMCPItem.serverType} — the map is
 * keyed by server type, so a caller-supplied tool without one cannot be
 * attributed to a group and is left to the caller's own filtering.
 */
function isDisabledByPrefs(
  tool: TMCPItem,
  disabled: Record<string, string[]>
): boolean {
  if (!tool.serverType) return false;
  return disabled[tool.serverType]?.includes(tool.name) ?? false;
}

/**
 * Flatten a `serverType → tools` grouping into a single list, dropping
 * any tool the user has turned off via `storage.toolPrefs.disabled` and
 * any tool carrying its own `enabled: false`. Each group's `serverType`
 * is the disabled-map key; the filter checks the bare tool name against
 * the group's disabled list.
 *
 * Every surviving tool is stamped with its group's `serverType` (a source
 * that already set one wins), so the flat list stays attributable: the
 * live round needs the group to key the always-allow list per server
 * (see `allowAlwaysToken`), and adapters such as MCP servers expose bare
 * tool names that carry no group of their own.
 */
function flattenAndFilter(
  grouped: Record<string, TMCPItem[]>,
  disabled: Record<string, string[]>
): TMCPItem[] {
  const out: TMCPItem[] = [];
  for (const [serverType, tools] of Object.entries(grouped)) {
    const disabledForType = disabled[serverType];
    for (const tool of tools) {
      if (tool.enabled === false) continue;
      if (disabledForType?.includes(tool.name)) continue;
      out.push(tool.serverType ? tool : { ...tool, serverType });
    }
  }
  return out;
}

/**
 * Merge two tool lists, deduping by `name`. Entries from `override`
 * replace entries from `base` on collision.
 */
export function mergeToolsByName(
  base: TMCPItem[],
  override: TMCPItem[]
): TMCPItem[] {
  const byName = new Map<string, TMCPItem>();
  for (const tool of base) byName.set(tool.name, tool);
  for (const tool of override) byName.set(tool.name, tool);
  return Array.from(byName.values());
}

/** Classify a `toolName` against the user / adapter sets. */
export function resolveToolSource(
  toolName: string | null,
  userToolNames: Set<string>,
  adapterToolNames: Set<string>
): ToolSource {
  if (!toolName) return "unknown";
  if (userToolNames.has(toolName)) return "user";
  if (adapterToolNames.has(toolName)) return "adapter";
  return "unknown";
}

/**
 * Context that the adapter auto-execution path needs to resume a chat
 * round. Mirrors the subset of {@link SendStreamInput} that `resumeChat`
 * cares about — no `actionArgs` indirection because at this point the
 * engine has already merged adapter + user tools.
 */
export type AdapterRunContext = {
  profile: Profile;
  profileId: string;
  tools: TMCPItem[];
  /** System-prompt override; threaded so resume rounds keep it. */
  prompt?: ActionArgs["prompt"];
  /** MCP server notes; threaded so resume rounds keep them. */
  toolInstructions?: ActionArgs["toolInstructions"];
  /** Skills of the connected room; `read_skill` reads their bodies from here. */
  skills?: ResolvedRoomSkills;
  isReasoning?: boolean;
  reasoningLevel?: ReasoningLevel;
  signal?: AbortSignal;
  /** Opaque scope token forwarded to scoped storage reads in resume rounds. */
  entityId?: string;
  /**
   * Host entity pair (id + title) the round was started for. Threaded so
   * resume rounds keep describing the same entity to the provider —
   * see {@link ActionArgs.entityId}.
   */
  entityMeta?: Pick<ActionArgs, "entityId" | "entityTitle" | "source">;
  /**
   * Proxy fetch wired into resume rounds when the profile opts into
   * `useProxy`. Mirrors {@link ActionArgs.fetch}.
   */
  fetch?: import("../../../shared/provider-credentials").ProviderFetch;
  /**
   * Proxy fetch for built-in web-search HTTP calls. Set to the host's
   * `PlatformAdapter.fetchProxy` whenever it is configured — unlike
   * {@link AdapterRunContext.fetch}, it is not gated by the profile's
   * `useProxy` flag.
   */
  webSearchFetch?: import("../../../shared/provider-credentials").ProviderFetch;
  /**
   * Engine `pickFetch`, forwarded to built-in image-generation so it can
   * resolve `externalFetch` / `fetchProxy` for its OWN profile. Without
   * it, `generate_image` on an `external` profile loses its transport.
   */
  pickFetch?: ProfileFetchResolver;

  /** Mirrors {@link AIEngineDeps.toolProgress}, resolved for this round. */
  toolProgress?: boolean;

  /** Mirrors {@link AIEngineDeps.parallelToolCalls}, resolved for this round. */
  parallelToolCalls?: boolean;

  /** Mirrors {@link AIEngineDeps.pagination} for resume-history reads. */
  pagination?: boolean | (() => boolean);
  /** Mirrors {@link AIEngineDeps.persistIntervalMs} for the resumed stream. */
  persistIntervalMs?: number;
  /** Mirrors {@link AIEngineDeps.defaultToolPermissionMode} for the resumed stream. */
  defaultToolPermissionMode?: ToolPermissionMode;
};

/**
 * Execute an adapter-served tool (built-in web-search / image-gen, or
 * a {@link ToolsAdapter}-contributed one) in-engine and resume the
 * chat with its result. Yields whatever the resumed `processStream`
 * yields. The caller is responsible for the recursion that re-enters
 * this helper if the resumed round produces another adapter tool call.
 */
export async function* executeAdapterTool(
  storage: StorageAdapter,
  adapter: ToolsAdapter | undefined,
  event: Extract<ChatEvent, { type: "tool-call-pending" }>,
  ctx: AdapterRunContext
): AsyncGenerator<ChatEvent> {
  const toolCall = readToolCall(event.message, event.idx);
  if (!toolCall) return;

  const args = readToolCallArgs(event.message, event.idx) as Record<
    string,
    unknown
  >;
  const dispatch = (onprogress?: ProgressCallback) =>
    dispatchAdapterTool(
      storage,
      adapter,
      toolCall.toolName,
      args,
      ctx.entityId,
      ctx.webSearchFetch,
      ctx.pickFetch,
      ctx.signal,
      ctx.entityMeta?.source,
      ctx.skills,
      onprogress,
      ctx.tools
    );

  let result: unknown;
  if (ctx.toolProgress) {
    // While the tool runs, every notification it reports redraws the
    // pending card with the progress so far; the resumed round below
    // replaces the message with the result, and the progress goes with it.
    const log = createProgressLog();
    const run = streamWhileRunning<Progress, unknown>((emit) =>
      dispatch((progress) => {
        if (log.push(progress)) emit(progress);
      })
    );
    for (;;) {
      const step = await run.next();
      if (step.done) {
        result = step.value;
        break;
      }
      yield {
        type: "message-delta",
        message: patchToolCallProgress(event.message, event.idx, log.entries()),
        messageId: event.messageId,
      };
    }
  } else {
    result = await dispatch();
  }

  yield* resumeAfterTools(storage, event, ctx, [{ idx: event.idx, result }]);
}

/**
 * One call of a parallel batch: the part to settle and, for a name no
 * dispatcher serves, the result to record without running anything.
 */
export type AdapterBatchItem = {
  idx: number;
  /** Preset result; when present the call is not dispatched. */
  result?: unknown;
};

/**
 * Run several adapter-served tool calls of one assistant message side by
 * side and resume the chat once with every result — the parallel
 * counterpart of {@link executeAdapterTool}. The calls are dispatched
 * together and awaited together; with `toolProgress` on, every
 * notification any of them reports redraws the message with the progress
 * of all of them so far. A dispatch that rejects is recorded as an
 * `{ error }` result of that call alone: its siblings may already have
 * changed something, so their results are kept and the model sees which
 * call failed. Only a rejection after the round was aborted ends the
 * batch.
 *
 * @param storage - Storage adapter for persistence.
 * @param adapter - The configured tools adapter, if any.
 * @param event - The `tool-call-pending` event that paused the stream.
 * @param batch - The calls to settle; see {@link AdapterBatchItem}.
 * @param ctx - Resume context.
 * @yields Progress deltas while the tools run, then the resumed round.
 */
export async function* executeAdapterTools(
  storage: StorageAdapter,
  adapter: ToolsAdapter | undefined,
  event: Extract<ChatEvent, { type: "tool-call-pending" }>,
  batch: ReadonlyArray<AdapterBatchItem>,
  ctx: AdapterRunContext
): AsyncGenerator<ChatEvent> {
  const calls = batch.flatMap((item) => {
    const toolCall = readToolCall(event.message, item.idx);
    return toolCall ? [{ item, toolName: toolCall.toolName }] : [];
  });
  if (calls.length === 0) return;

  const dispatchOne = (
    call: (typeof calls)[number],
    onprogress?: ProgressCallback
  ): Promise<unknown> =>
    runOne(call, onprogress).catch((error: unknown) => {
      if (ctx.signal?.aborted) throw error;
      logger.error(
        `[tools] "${call.toolName}" failed in a parallel batch`,
        error
      );
      return JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      });
    });

  const runOne = (
    call: (typeof calls)[number],
    onprogress?: ProgressCallback
  ): Promise<unknown> =>
    "result" in call.item
      ? Promise.resolve(call.item.result)
      : dispatchAdapterTool(
          storage,
          adapter,
          call.toolName,
          readToolCallArgs(event.message, call.item.idx) as Record<
            string,
            unknown
          >,
          ctx.entityId,
          ctx.webSearchFetch,
          ctx.pickFetch,
          ctx.signal,
          ctx.entityMeta?.source,
          ctx.skills,
          onprogress,
          ctx.tools
        );

  let results: unknown[];
  if (ctx.toolProgress) {
    // One log per call. A wake-up redraws every card from its log rather
    // than carrying the notification itself: `streamWhileRunning` keeps
    // only the latest emit, so two tools reporting at once must not race
    // for one slot.
    const logs = calls.map(() => createProgressLog());
    const run = streamWhileRunning<void, unknown[]>((emit) =>
      Promise.all(
        calls.map((call, i) =>
          dispatchOne(call, (progress) => {
            if (logs[i].push(progress)) emit();
          })
        )
      )
    );
    for (;;) {
      const step = await run.next();
      if (step.done) {
        results = step.value;
        break;
      }
      let shown = event.message;
      calls.forEach((call, i) => {
        shown = patchToolCallProgress(shown, call.item.idx, logs[i].entries());
      });
      yield {
        type: "message-delta",
        message: shown,
        messageId: event.messageId,
      };
    }
  } else {
    results = await Promise.all(calls.map((call) => dispatchOne(call)));
  }

  yield* resumeAfterTools(
    storage,
    event,
    ctx,
    calls.map((call, i) => ({ idx: call.item.idx, result: results[i] }))
  );
}

/**
 * Hand the settled results to {@link resumeChat}. The `generate_image`
 * base64 → attachment-ref swap happens there, the one chokepoint every
 * tool-result path funnels through.
 */
async function* resumeAfterTools(
  storage: StorageAdapter,
  event: Extract<ChatEvent, { type: "tool-call-pending" }>,
  ctx: AdapterRunContext,
  outcomes: ReadonlyArray<ToolCallOutcome>
): AsyncGenerator<ChatEvent> {
  const [first, ...rest] = outcomes;
  if (!first) return;
  yield* resumeChat(
    {
      storage,
      pagination: ctx.pagination,
      persistIntervalMs: ctx.persistIntervalMs,
      defaultToolPermissionMode: ctx.defaultToolPermissionMode,
      parallelToolCalls: ctx.parallelToolCalls,
    },
    {
      threadId: event.threadId,
      messageId: event.messageId,
      idx: first.idx,
      message: event.message,
      result: first.result,
      ...(rest.length > 0 ? { moreResults: rest } : {}),
      profile: ctx.profile,
      profileId: ctx.profileId,
      isReasoning: ctx.isReasoning,
      reasoningLevel: ctx.reasoningLevel,
      signal: ctx.signal,
      tools: ctx.tools,
      prompt: ctx.prompt,
      toolInstructions: ctx.toolInstructions,
      entityId: ctx.entityId,
      entityMeta: ctx.entityMeta,
      fetch: ctx.fetch,
    }
  );
}

/**
 * Route a tool name to the right server-side dispatcher. Built-in
 * web-search and image-generation are handled directly; anything else
 * falls through to the user-supplied {@link ToolsAdapter}. Returns a
 * sentinel error string when no dispatcher can handle the call —
 * keeps the chat alive instead of throwing into the stream.
 */
async function dispatchAdapterTool(
  storage: StorageAdapter,
  adapter: ToolsAdapter | undefined,
  toolName: string,
  args: Record<string, unknown>,
  entityId?: string,
  webSearchFetch?: import("../../../shared/provider-credentials").ProviderFetch,
  pickFetch?: ProfileFetchResolver,
  signal?: AbortSignal,
  source?: SourceMeta,
  skills?: ResolvedRoomSkills,
  onprogress?: ProgressCallback,
  tools: TMCPItem[] = []
): Promise<unknown> {
  // Drop the synthetic `aiChatIntent` arg (injected into every tool schema
  // for the UI label) before the real tool ever sees it. Idempotent — the
  // UI-side dispatcher strips it too, covering the separate-server deployment
  // where host tools execute in the browser instead of here.
  const cleanArgs = stripToolIntent(args);
  if (toolName === "web_search" || toolName === "web_crawling") {
    return callWebSearchTool(
      storage,
      toolName,
      cleanArgs,
      entityId,
      webSearchFetch,
      source
    );
  }
  if (toolName === READ_SKILL_TOOL) {
    return callSkillsTool(storage, skills, cleanArgs);
  }
  // Only while the round defers tools: a source's own `search_tools`
  // otherwise falls through to the adapter like any other tool.
  if (
    toolName === SEARCH_TOOLS_TOOL &&
    tools.some((tool) => tool.deferLoading === true)
  ) {
    return callToolSearchTool(tools, cleanArgs);
  }
  if (toolName === "generate_image") {
    return callImageGenerationTool(
      storage,
      toolName,
      cleanArgs,
      pickFetch,
      signal,
      source
    );
  }
  if (adapter) {
    return onprogress
      ? adapter.callTool(toolName, cleanArgs, entityId, { onprogress })
      : adapter.callTool(toolName, cleanArgs, entityId);
  }
  return JSON.stringify({ error: `No dispatcher for tool: ${toolName}` });
}

/**
 * Run `task` and yield what it emits while it runs, then return its
 * result. Emits that arrive while the consumer is busy are coalesced: the
 * consumer is woken once and reads the current state itself, so a burst of
 * notifications costs one redraw (the rate limiting MCP asks receivers
 * for). A rejection of `task` is rethrown.
 */
async function* streamWhileRunning<E, R>(
  task: (emit: (value: E) => void) => Promise<R>
): AsyncGenerator<E, R> {
  let latest: { value: E } | undefined;
  let outcome:
    | { ok: true; value: R }
    | { ok: false; error: unknown }
    | undefined;
  // One waiter at a time; both an emit and the settlement wake it, so no
  // reaction piles up per notification.
  let wake: (() => void) | undefined;
  const signal = () => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };
  // `new Promise` turns a synchronous throw of `task` into a rejection.
  new Promise<R>((resolve) =>
    resolve(
      task((value) => {
        latest = { value };
        signal();
      })
    )
  ).then(
    (value) => {
      outcome = { ok: true, value };
      signal();
    },
    (error: unknown) => {
      outcome = { ok: false, error };
      signal();
    }
  );
  for (;;) {
    if (latest) {
      const { value } = latest;
      latest = undefined;
      yield value;
      continue;
    }
    if (outcome) {
      if (!outcome.ok) throw outcome.error;
      return outcome.value;
    }
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
}
