import type OpenAI from "openai";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import type { ReasoningLevel } from "../../../shared/reasoning-level";
import type {
  SendMessageArgs,
  SendMessageResult,
} from "../../../shared/send-message-args";
import type { SendMessageSyncArgs } from "../../../shared/send-message-sync-args";
import { OpenAIProvider } from "../openai";
import {
  getOpenRouterReasoningSupport,
  openRouterReasoningFields,
  retryWhenReasoningMandatory,
} from "../openrouter/reasoning";
import { sourceMetadataFields } from "../../../shared/source-meta";
import { topLevelCacheControl, withCacheControl } from "../cache-control";
import { onlyOfficeInfo } from "./info";
import { listModels } from "./models";

/** Header carrying the current thread id to the ONLYOFFICE AI route. */
const SESSION_HEADER = "x-session-id";

/** Wire keys of the `metadata` object the ONLYOFFICE AI route reads. */
const METADATA_KEYS = {
  entityId: "agent_id",
  entityTitle: "agent_title",
} as const;

/**
 * Fold {@link ProviderCredentials.sessionId} into the credential's
 * headers as `x-session-id`. A no-op when no session id is supplied or
 * when the caller already set the header itself (case-insensitively).
 *
 * @param creds - Credentials as handed to the provider constructor.
 * @returns Credentials whose `headers` carry the session header.
 */
const sessionHeaderCreds = (
  creds: ProviderCredentials
): ProviderCredentials => {
  if (!creds.sessionId) return creds;

  const hasOwn = Object.keys(creds.headers ?? {}).some(
    (k) => k.toLowerCase() === SESSION_HEADER
  );
  if (hasOwn) return creds;

  return {
    ...creds,
    headers: { ...creds.headers, [SESSION_HEADER]: creds.sessionId },
  };
};

/**
 * ONLYOFFICE AI provider — a thin OpenAI-compatible provider for the
 * host's AI route. Like {@link OpenAICompatibleProvider}, it speaks the
 * plain OpenAI wire format with no custom transport or capability
 * heuristics; the caller sees everything the endpoint exposes.
 */
class OnlyOfficeProvider extends OpenAIProvider {
  /** The backend accepts `stream_options`; see {@link OpenAIProvider.requestsStreamUsage}. */
  protected override requestsStreamUsage(): boolean {
    return true;
  }

  /**
   * Mid-conversation `system` messages are downgraded to `user`, matching
   * the generic OpenAI-compatible provider's safer wire format.
   */
  protected override downgradeSystem = true;

  /**
   * Attach the round's thread id as `x-session-id` before the SDK client
   * is built, so every request this instance makes carries it. Providers
   * are constructed per action call, so the header always reflects the
   * thread currently being answered. An explicit `x-session-id` in
   * `profile.headers` wins — the host stays able to override it.
   */
  constructor(creds: ProviderCredentials) {
    super(sessionHeaderCreds(creds));
  }

  /**
   * Describe the entry the round is billed to as the `metadata` object on
   * every request: streaming chat, Responses API, one-shot actions, and
   * image generation. With {@link ProviderCredentials.source} set the keys
   * are `source_id` / `source_type` / `source_title`; without it the legacy
   * `agent_id` / `agent_title` pair is derived from `entityId` /
   * `entityTitle`. Absent credentials drop the whole object rather than
   * sending empty strings.
   */
  protected override extraBody(): Record<string, unknown> {
    const source = sourceMetadataFields(this.creds.source);
    if (source) return { metadata: source };
    const metadata: Record<string, string> = {};
    if (this.creds.entityId) {
      metadata[METADATA_KEYS.entityId] = this.creds.entityId;
    }
    if (this.creds.entityTitle) {
      metadata[METADATA_KEYS.entityTitle] = this.creds.entityTitle;
    }
    return Object.keys(metadata).length > 0 ? { metadata } : {};
  }

  /** Claude routes: the tool loop's history is cached up to the last tool result, as on OpenRouter. */
  protected override streamBody(model: string): Record<string, unknown> {
    return topLevelCacheControl(model);
  }

  /**
   * The ONLYOFFICE route is a one-to-one proxy in front of OpenRouter: the
   * same `vendor/model` ids and the same unified `reasoning` object, so
   * extended thinking is spelled exactly as {@link OpenRouterProvider}
   * spells it (`effort` per level, `none` where the route can stop, the
   * floor where it cannot) — OpenAI's `reasoning_effort` means nothing
   * behind it. The Responses hook is overridden too so a profile an earlier
   * build probed onto that transport never sends the OpenAI spelling.
   */
  protected override reasoningRequestFields(
    model: string,
    level: ReasoningLevel
  ): Record<string, unknown> {
    return openRouterReasoningFields(
      model,
      level,
      this.reasoningSupportFor(model, getOpenRouterReasoningSupport)
    );
  }

  protected override reasoningResponsesFields(
    model: string,
    level: ReasoningLevel
  ): Record<string, unknown> {
    return openRouterReasoningFields(
      model,
      level,
      this.reasoningSupportFor(model, getOpenRouterReasoningSupport)
    );
  }

  /**
   * Like OpenRouter, the route stays on `/chat/completions`: that is the
   * endpoint whose unified `reasoning` object has an off switch and streams
   * the thinking back, and the one the proxy forwards one-to-one. The live
   * probe is skipped, and profiles an earlier build probed onto the
   * Responses transport are steered back on every call.
   */
  override async checkResponsesApi(): Promise<boolean> {
    return false;
  }

  override sendMessage(
    args: SendMessageArgs
  ): AsyncGenerator<SendMessageResult> {
    return super.sendMessage({ ...args, useResponsesApi: false });
  }

  override sendMessageSync(args: SendMessageSyncArgs): Promise<string> {
    return super.sendMessageSync({ ...args, useResponsesApi: false });
  }

  /**
   * Same requests as the base provider, with Anthropic-style prompt-caching
   * breakpoints attached to the message list ({@link withCacheControl}).
   * The ONLYOFFICE route proxies to Claude, which reuses the static prefix
   * (system prompt + history) only when the request marks it explicitly.
   * One-shot actions mark the system prompt alone: each action sends one
   * static prompt that every call shares, while the message itself is
   * never resent and a cache write of it would be billed for nothing.
   *
   * As on OpenRouter, a route that answers "reasoning is mandatory" to a
   * round sent with reasoning off is retried once at the lowest depth —
   * the proxy forwards OpenRouter's verdict one-to-one, catalogue lies
   * included (see {@link retryWhenReasoningMandatory}).
   */
  protected override getStream(params: {
    messages: OpenAI.Chat.ChatCompletionMessageParam[];
    model: string;
    tools: OpenAI.Chat.ChatCompletionTool[];
    reasoningLevel: ReasoningLevel;
    strictReasoning?: boolean;
    signal?: AbortSignal;
  }) {
    return retryWhenReasoningMandatory(
      {
        model: params.model,
        level: params.reasoningLevel,
        support: this.reasoningSupportFor(
          params.model,
          getOpenRouterReasoningSupport
        ),
        strict: params.strictReasoning,
      },
      (reasoningLevel) =>
        super.getStream({
          ...params,
          reasoningLevel,
          messages: withCacheControl(params.messages),
        })
    );
  }

  protected override getCompletion(params: {
    messages: OpenAI.Chat.ChatCompletionMessageParam[];
    model: string;
    reasoningLevel: ReasoningLevel;
    signal?: AbortSignal;
  }) {
    return retryWhenReasoningMandatory(
      {
        model: params.model,
        level: params.reasoningLevel,
        support: this.reasoningSupportFor(
          params.model,
          getOpenRouterReasoningSupport
        ),
      },
      (reasoningLevel) =>
        super.getCompletion({
          ...params,
          reasoningLevel,
          messages: withCacheControl(params.messages, { lastMessage: false }),
        })
    );
  }

  static override getName(): string {
    return onlyOfficeInfo.name;
  }

  static override getBaseUrl(): string {
    return onlyOfficeInfo.baseUrl;
  }

  static override async getProviderModels(
    creds: ProviderCredentials
  ): Promise<Model[]> {
    return listModels(creds);
  }
}

export { OnlyOfficeProvider };
