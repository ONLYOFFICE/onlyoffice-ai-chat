import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../shared/mcp-item";
import type { ReasoningLevel } from "../../shared/reasoning-level";
import type { ProviderFetch } from "../../shared/provider-credentials";
import type { SourceMeta } from "../../shared/source-meta";
import type { Profile } from "../types";

/**
 * Caller-supplied override for an action's baked-in system prompt.
 *
 * - `replace` — swap the default out entirely.
 * - `append` — keep the default, add `text` after a blank line.
 *
 * The `custom` action ignores this field; it already takes a raw
 * `systemPrompt: string`.
 */
export type SystemPromptOverride = (
  | { mode: "replace"; text: string }
  | { mode: "append"; text: string }
) & {
  /** Put before the thread's first user message: the system prompt stays the same for every room. */
  context?: string;
};

export type ActionArgs = {
  profile: Pick<
    Profile,
    | "providerType"
    | "basedOn"
    | "baseUrl"
    | "key"
    | "headers"
    | "modelId"
    | "canUseTool"
    | "useResponsesApi"
    | "useProxy"
    | "reasoningSupport"
    | "contextWindow"
    | "capabilities"
    | "strictTools"
  >;
  messages: ThreadMessageLike[];
  tools?: TMCPItem[];
  /**
   * Allow several tool calls per model turn. Mirrors
   * `AIEngineDeps.parallelToolCalls`, resolved for the round; the chat
   * action hands it to the provider as `SendMessageArgs.parallelToolCalls`.
   */
  parallelToolCalls?: boolean;
  /** Legacy extended-thinking switch; {@link reasoningLevel} wins when set. */
  isReasoning?: boolean;
  /** Depth of extended thinking for the round; providers clamp per model. */
  reasoningLevel?: ReasoningLevel;
  signal?: AbortSignal;
  prompt?: SystemPromptOverride;
  /**
   * Per-server usage notes from the MCP `initialize` handshake, keyed by
   * `serverType` (the same key as {@link TMCPItem.serverType} and the
   * disabled map). A server states these once, at connect time, to
   * describe how its tools are meant to be used; the `chat` action folds
   * them into the system prompt inside a framed, advisory block.
   *
   * Supplied by whoever holds the MCP connection: the UI aggregator for
   * browser-run servers, the host for its own. Keyed per server rather
   * than carried on each tool because that is what they are — one text
   * per server, not per tool.
   *
   * @see appendServerInstructions
   */
  toolInstructions?: Record<string, string>;
  /**
   * The rooms connected as context in the composer, each with the skills
   * the round may use from it. Consumed by the engine, not the action: it
   * folds the merged skill index into {@link prompt} and offers the
   * built-in `read_skill` tool. Rides in `actionArgs` so every resume path
   * carries it without further plumbing.
   */
  contextRooms?: import("../storage").ContextRoomRef[];
  /**
   * The rooms connected as knowledge bases in the composer. Not consumed
   * by the engine: the host reads them off the request and scopes its
   * knowledge search tool to those rooms. Rides in `actionArgs` so every
   * resume path carries it without further plumbing.
   */
  knowledgeRooms?: import("../storage").KnowledgeRoomRef[];
  /**
   * The folder connected as the round's context in the composer. Not consumed
   * by the engine: the host reads it off the request. Rides in `actionArgs`
   * so every resume path carries it without further plumbing.
   */
  folderContext?: import("../storage").FolderContextRef;
  /**
   * The folders and rooms connected as the chat's context in the composer,
   * several at once. Not consumed by the engine: the host reads them off the
   * request and tells the model which they are. `folderContext` stays the
   * first of them, for a host that reads one.
   */
  folderContexts?: import("../storage").FolderContextRef[];
  /**
   * Thread the round belongs to. Threaded into
   * {@link ProviderCredentials.sessionId} by {@link providerFor}, which
   * turns it into an `x-session-id` header on the ONLYOFFICE provider.
   * Absent on the thread-less paths (`send`, `sendCustom`), where there is
   * no conversation to correlate.
   */
  threadId?: string;
  /**
   * Host entity the round runs for — typically the agent whose chat this
   * is: `entityId` its identifier, `entityTitle` its display name. Both
   * are supplied by the host through `actionArgs` and travel into
   * {@link ProviderCredentials}, where the ONLYOFFICE provider turns them
   * into the request's `metadata` object. Unrelated to the engine's
   * `entityId` scope token, which never leaves storage.
   */
  entityId?: string;
  entityTitle?: string;
  /**
   * The entry the round is billed to (agent, room, form, folder or file).
   * Resolved by the engine through `AIEngineDeps.resolveSource` when the
   * host wires that hook, otherwise taken from the caller's `actionArgs`.
   * Travels into {@link ProviderCredentials.source}, where the ONLYOFFICE
   * provider turns it into the request's `metadata` object, and into the
   * built-in web-search requests against the ONLYOFFICE gateway.
   */
  source?: SourceMeta;
  /**
   * Custom fetch routed through the host's `fetchProxy`. Set by the
   * engine when {@link ActionArgs.profile.useProxy} is true and the
   * engine was constructed with a `fetchProxy` dep. Threaded into
   * {@link ProviderCredentials.fetch} by {@link providerFor}.
   */
  fetch?: ProviderFetch;
};
