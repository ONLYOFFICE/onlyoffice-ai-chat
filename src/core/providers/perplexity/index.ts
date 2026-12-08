import type OpenAI from "openai";
import type { TErrorData } from "../../../shared/error-data";
import type { ImageGenerationArgs } from "../../../shared/image-generation-args";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import {
  effectiveReasoningLevel,
  type ReasoningLevel,
} from "../../../shared/reasoning-level";
import type {
  SendMessageArgs,
  SendMessageResult,
} from "../../../shared/send-message-args";
import type { SendMessageSyncArgs } from "../../../shared/send-message-sync-args";
import {
  extractErrorMessage,
  getErrorCode,
  getErrorStatus,
  ProviderErrors,
} from "../errors";
import { OpenAIProvider } from "../openai";
import { createPerplexityClient } from "./client";
import { perplexityInfo } from "./info";
import { listModels } from "./models";
import {
  getPerplexityReasoningSupport,
  perplexityEffortName,
} from "./reasoning";

/** Host of {@link perplexityInfo.baseUrl}; the genuine endpoint. */
const PERPLEXITY_HOST = new URL(perplexityInfo.baseUrl).hostname;

/** Whether `baseUrl` is Perplexity's own API host. Anything unparsable is "no". */
const isPerplexityHost = (baseUrl: string): boolean => {
  try {
    return new URL(baseUrl).hostname === PERPLEXITY_HOST;
  } catch {
    return false;
  }
};

/** How long the key check waits for an answer before it calls the URL unreachable. */
const KEY_CHECK_TIMEOUT_MS = 15_000;

/**
 * Whether an SDK error carries a JSON answer. The `content-type` decides
 * when it is there; a host transport (a proxy, the desktop bridge) may
 * rebuild the response without upstream headers, and then the body does:
 * the SDK parses every error body and leaves `error` unset only when it
 * is not JSON (a page, an empty answer).
 */
const isJsonAnswer = (error: unknown): boolean => {
  const { headers, error: body } = error as {
    headers?: { get?: (name: string) => unknown };
    error?: unknown;
  };
  const type = headers?.get?.("content-type");
  if (typeof type === "string" && type !== "") return type.includes("json");
  return body !== undefined && body !== null;
};

/**
 * Perplexity — the Agent API (`POST /v1/responses`, an alias of
 * `/v1/agent`), which speaks the OpenAI Responses wire format and routes
 * to models of several vendors by `vendor/model` id. Inherits the
 * Responses pipeline from {@link OpenAIProvider}; overrides static
 * identity, the model list, the key check and the reasoning spelling.
 *
 * Sonar Chat Completions was retired on 2026-09-27, so this provider
 * never takes the chat-completions path.
 */
class PerplexityProvider extends OpenAIProvider {
  /**
   * An empty base URL means Perplexity's own. Left empty, the OpenAI SDK
   * would fill in api.openai.com and send the Perplexity key there. The
   * client is rebuilt without the SDK's telemetry headers, which
   * Perplexity's CORS allow-list rejects — see {@link createPerplexityClient}.
   */
  constructor(creds: ProviderCredentials) {
    super({ ...creds, baseUrl: creds.baseUrl || perplexityInfo.baseUrl });
    this.client = createPerplexityClient(this.creds);
  }

  /**
   * The Agent API is the only transport; no probe is needed to find it.
   */
  override async checkResponsesApi(): Promise<boolean> {
    return true;
  }

  /** See {@link AbstractBaseProvider.responsesOnly}. */
  override responsesOnly(): boolean {
    return true;
  }

  /**
   * Forced onto `/v1/responses` whatever the profile stored: a profile
   * saved before the probe answered, or edited by hand, must not fall back
   * to the retired chat-completions endpoint.
   */
  override sendMessage(
    args: SendMessageArgs
  ): AsyncGenerator<SendMessageResult> {
    return super.sendMessage({ ...args, useResponsesApi: true });
  }

  override sendMessageSync(args: SendMessageSyncArgs): Promise<string> {
    return super.sendMessageSync({ ...args, useResponsesApi: true });
  }

  /**
   * The Agent API documents `prompt_cache_key`; the thread id keeps one
   * conversation on the same cache, as on OpenAI's own host. Sent to
   * Perplexity's own host only, for the parent's reason: an edited base
   * URL (a corporate proxy, a gateway) may reject a field it does not know.
   */
  protected override cacheKeyFields(): Record<string, unknown> {
    if (!this.creds.sessionId || !isPerplexityHost(this.creds.baseUrl)) {
      return {};
    }
    return { prompt_cache_key: this.creds.sessionId };
  }

  /**
   * `reasoning.effort`, clamped to {@link getPerplexityReasoningSupport}
   * (the routed vendor's depths) and named by {@link perplexityEffortName}
   * (`max` is `xhigh` where the vendor stops there). It has no `none`: off is the
   * model's lowest depth, the level the composer shows for it. A model
   * without the knob gets no field. `reasoning.summary` is not part of the
   * Agent API's `reasoning` object and is never sent.
   */
  protected override reasoningResponsesFields(
    model: string,
    level: ReasoningLevel
  ): Record<string, unknown> {
    const support = this.reasoningSupportFor(
      model,
      getPerplexityReasoningSupport
    );
    // no depth to pick: a model without the knob rejects the field
    if (!support.thinks || support.depths.length === 0) return {};
    const effort = effectiveReasoningLevel(level, support);
    if (effort === "off") return {};
    return { reasoning: { effort: perplexityEffortName(model, effort) } };
  }

  /**
   * The Agent API has no image endpoint: the inherited call would POST to
   * `/v1/images/generations` and get a 404 on every try. The model list
   * leaves image models out; a profile that still points this action here
   * gets an error that says why.
   */
  override async imageGeneration(_args: ImageGenerationArgs): Promise<string> {
    throw new Error("Perplexity does not support image generation.");
  }

  static override getName(): string {
    return perplexityInfo.name;
  }

  static override getBaseUrl(): string {
    return perplexityInfo.baseUrl;
  }

  /**
   * The docs declare no authentication on `GET /v1/models` (the live API
   * does answer it 401), so the key is checked where the docs promise one:
   * an empty `POST /v1/responses`. The server checks the bearer before the
   * body (seen live: 401 `invalid_api_key`), answering 401 / 403 for a bad key
   * and a JSON validation error (400 / 422), free of charge, for a good
   * one. Only that validation error passes the key — an outage, a rate
   * limit or a timeout says nothing about it, and a 400 page that is not
   * JSON is a wrong URL (a proxy, a missing `/v1`).
   */
  static override async checkProvider(
    creds: ProviderCredentials
  ): Promise<boolean | TErrorData> {
    // The key may come as the profile's own Authorization header, which
    // the client sends as is.
    const hasAuthHeader = Object.keys(creds.headers ?? {}).some(
      (name) => name.toLowerCase() === "authorization"
    );
    if (!creds.apiKey && !hasAuthHeader) return ProviderErrors.emptyKey();
    const client = createPerplexityClient(creds);
    try {
      // One short attempt answers the question: the SDK's retries, and its
      // 10-minute timeout on a connection that never answers, would keep
      // the form waiting on a rate limit, an outage, a CORS refusal or a
      // proxy that drops the packets.
      await client.responses.create(
        {} as OpenAI.Responses.ResponseCreateParamsNonStreaming,
        { maxRetries: 0, timeout: KEY_CHECK_TIMEOUT_MS }
      );
      // The API never takes an empty request: whatever accepted it is not
      // Perplexity (a catch-all page, a proxy).
      return ProviderErrors.invalidUrl();
    } catch (error) {
      const status = getErrorStatus(error);
      if (status === 400 || status === 422) {
        // An API's validation error is JSON; a page or a proxy answering
        // a wrong URL is not.
        return isJsonAnswer(error) ? true : ProviderErrors.invalidUrl();
      }
      if (status === undefined) {
        // The SDK wraps every transport failure; a bare TypeError is the
        // URL itself failing to parse (no scheme).
        if (
          error instanceof TypeError &&
          getErrorCode(error) !== "connection_error"
        ) {
          return ProviderErrors.invalidUrl();
        }
        // The request never got an answer (refused, timed out).
        return ProviderErrors.connectionFailed();
      }
      // A rate limit or an outage: the service is there but did not check.
      if (status === 429 || status >= 500) {
        return ProviderErrors.connectionFailed(extractErrorMessage(error));
      }
      if (status === 403) {
        // a CDN or proxy block page is not the API refusing the key
        return isJsonAnswer(error)
          ? ProviderErrors.invalidKey(extractErrorMessage(error))
          : ProviderErrors.connectionFailed();
      }
      // 402: the account behind the key cannot pay — the key's business,
      // in the API's own words
      if (status === 401 || status === 402) {
        return ProviderErrors.invalidKey(extractErrorMessage(error));
      }
      // 404, 405 and the rest: the request did not reach the API as meant
      return ProviderErrors.invalidUrl(extractErrorMessage(error));
    }
  }

  static override async getProviderModels(
    creds: ProviderCredentials
  ): Promise<Model[]> {
    return listModels(creds);
  }
}

export { PerplexityProvider };
