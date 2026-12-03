import type OpenAI from "openai";
import { isAbortError } from "../../../shared/abort";
import type { TErrorData } from "../../../shared/error-data";
import type { ImageGenerationArgs } from "../../../shared/image-generation-args";
import logger from "../../../shared/logger";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import {
  resolveReasoningLevel,
  type ReasoningLevel,
} from "../../../shared/reasoning-level";
import type {
  SendMessageArgs,
  SendMessageResult,
} from "../../../shared/send-message-args";
import type { SendMessageSyncArgs } from "../../../shared/send-message-sync-args";
import { AbstractBaseProvider } from "../base";
import { getErrorCode, ProviderErrors } from "../errors";
import { createOpenAIClient } from "./client";
import { openaiInfo } from "./info";
import { stripInlineReasoning } from "./inline-reasoning";
import { convertMessages, type ReasoningContentMode } from "./messages";
import { listModels } from "./models";
import {
  resolveReasoningEffort,
  resolveReasoningParam,
  getOpenAIReasoningSupport,
} from "./reasoning";
import {
  convertMessagesToResponses,
  convertToolsToResponses,
} from "./responses-messages";
import { processResponsesStream } from "./responses-stream";
import {
  createErrorResponse,
  createStopResponse,
  processStream,
} from "./stream";
import { convertTools } from "./tools";

/**
 * Sizes accepted by OpenAI's image-generation API. Anything outside this
 * set falls back to `1024x1024` to avoid a 400 from the upstream.
 */
const OPENAI_IMAGE_SIZES = new Set([
  "256x256",
  "512x512",
  "1024x1024",
  "1792x1024",
  "1024x1792",
]);

/**
 * Intermediate frames requested from a streamed `gpt-image-*` generation
 * (the API caps it at 3). They are discarded: their only job is to keep
 * bytes flowing through the proxies while the final image renders.
 */
const IMAGE_PARTIAL_FRAMES = 3;

type OpenAIImageSize =
  "256x256" | "512x512" | "1024x1024" | "1792x1024" | "1024x1792";

/**
 * Base URLs whose Responses API rejected `reasoning.summary`. Module-wide
 * because a provider instance is short-lived, while the endpoint's answer
 * holds for the whole session.
 */
const summaryUnsupported = new Set<string>();

/** Host of {@link openaiInfo.baseUrl}; the genuine endpoint. */
const OPENAI_HOST = new URL(openaiInfo.baseUrl).hostname;

/**
 * Whether `baseUrl` is OpenAI's own API host — the only endpoint that
 * gets OpenAI-specific request fields. Anything unparsable is "no".
 */
const isOpenAIHost = (baseUrl: string): boolean => {
  try {
    return new URL(baseUrl).hostname === OPENAI_HOST;
  } catch {
    return false;
  }
};

/** A 400 naming `reasoning.summary` — the field, not the request, is the problem. */
const isSummaryRejection = (error: unknown): boolean => {
  const e = error as { status?: unknown; message?: unknown } | null;
  return (
    e?.status === 400 &&
    typeof e.message === "string" &&
    e.message.includes("reasoning.summary")
  );
};

class OpenAIProvider extends AbstractBaseProvider {
  protected client: OpenAI;

  /**
   * When `true`, mid-conversation `system` messages are downgraded to
   * `user`. Some OpenAI-compatible servers (LM Studio, etc.) reject
   * `system` outside the head of the request — concrete subclasses flip
   * this to opt into the safer wire format.
   */
  protected downgradeSystem = false;

  /**
   * How `reasoning_content` is replayed on assistant messages — see
   * {@link ReasoningContentMode}. Subclasses talking to a backend that
   * demands the field on every assistant message (DeepSeek) switch this
   * to `"always"`.
   */
  protected reasoningContentMode: ReasoningContentMode = "when-present";

  /**
   * When `true`, thinking the backend emits inside `delta.content` —
   * `<think>` / `<reasoning>` spans, gpt-oss harmony channels — is routed
   * into reasoning parts instead of the answer text.
   *
   * Off in the base class. The local-model servers (Ollama, LM Studio and
   * the generic OpenAI-compatible endpoint) don't fill `reasoning_content`,
   * so their thinking is otherwise indistinguishable from the reply: it
   * rendered as the answer and was copied into document-writing tool
   * arguments, putting the model's deliberation into the user's document
   * (Bug 83793). Hosted providers report thinking in its own field, and
   * there a model writing `<think>` in a reply means it literally.
   */
  protected splitInlineReasoning = false;

  /** {@link convertMessages} options for this provider's wire format. */
  private get convertOptions() {
    return {
      downgradeSystem: this.downgradeSystem,
      reasoningContent: this.reasoningContentMode,
    };
  }

  constructor(creds: ProviderCredentials) {
    super(creds);
    this.client = createOpenAIClient(creds);
  }

  /**
   * Extra body fields merged into every request this provider sends —
   * chat completions, Responses API, and image generation alike. Empty in
   * the base class; subclasses talking to a backend with its own
   * parameters (e.g. ONLYOFFICE `metadata`) override it instead of
   * reimplementing the request builders.
   *
   * The values are not part of the OpenAI wire format, so each call site
   * casts the assembled params back to the SDK's type.
   *
   * @param model - The model the request targets, for subclasses whose
   *   extra fields are per-route (OpenRouter's `modalities`). Omitted by
   *   call sites that have no model in scope.
   * @returns Fields to spread into the request body.
   */
  protected extraBody(_model?: string): Record<string, unknown> {
    return {};
  }

  /**
   * `prompt_cache_key` for the requests this provider sends — chat
   * completions and the Responses API alike. OpenAI caches a prompt prefix
   * on its own, but steers a request towards the machine holding that
   * cache by this key; without it the turns of one thread may land on
   * different machines and miss. The thread id
   * ({@link ProviderCredentials.sessionId}) is the key, so one conversation
   * stays warm.
   *
   * Sent to OpenAI's own host only. The field is OpenAI's, and the other
   * endpoints this class can be pointed at — a profile with an edited base
   * URL (Azure, a corporate proxy), an External profile whose backend is
   * whatever the portal configured, the OpenAI-compatible subclasses —
   * range from ignoring an unknown field to rejecting the request. A
   * subclass whose backend honours it overrides this.
   */
  protected cacheKeyFields(): Record<string, unknown> {
    if (!this.creds.sessionId || !isOpenAIHost(this.creds.baseUrl)) return {};
    return { prompt_cache_key: this.creds.sessionId };
  }

  /**
   * Whether a streaming chat-completions request asks for the trailing usage
   * chunk (`stream_options: { include_usage: true }`). Without it the token
   * counts never reach a streaming reply, and compaction falls back to its
   * own estimate.
   *
   * On for OpenAI's own host only, for the same reason as
   * {@link cacheKeyFields}: `stream_options` is OpenAI's field, and an
   * edited base URL (an older Azure api-version, a corporate proxy) or a
   * local server may reject the request over it. A subclass whose backend
   * accepts it overrides this.
   */
  protected requestsStreamUsage(): boolean {
    return isOpenAIHost(this.creds.baseUrl);
  }

  /** Fields only the streaming chat request carries, after {@link extraBody}: a one-shot prompt is never repeated. */
  protected streamBody(_model: string): Record<string, unknown> {
    return {};
  }

  async *sendMessage(args: SendMessageArgs): AsyncGenerator<SendMessageResult> {
    if (args.useResponsesApi) {
      yield* this.sendMessageResponses(args);
      return;
    }

    const { messages, model, systemPrompt, tools, parallelToolCalls, signal } =
      args;
    const reasoningLevel = resolveReasoningLevel(args);

    try {
      const stream = await this.getStream({
        messages: [
          { role: "system", content: systemPrompt },
          ...convertMessages(messages, this.convertOptions),
        ],
        model,
        tools: convertTools(tools ?? []),
        parallelToolCalls,
        reasoningLevel,
        strictReasoning: args.strictReasoning,
        signal,
      });

      yield* processStream(stream, signal, {
        splitInlineReasoning: this.splitInlineReasoning,
        endAtFinish: !this.requestsStreamUsage(),
      });
    } catch (error) {
      if (isAbortError(error, signal)) {
        yield { isEnd: true, responseMessage: createStopResponse() };
        return;
      }
      logger.error("OpenAI sendMessage error:", error);
      yield { isEnd: true, responseMessage: createErrorResponse(error) };
    }
  }

  /**
   * Streaming path through OpenAI's Responses API (`/v1/responses`).
   * Required for gpt-5+ reasoning models which reject `reasoning_effort`
   * together with `tools` on `/v1/chat/completions`. Routed via the
   * `useResponsesApi` flag on {@link SendMessageArgs}, which the action
   * layer wires from `profile.useResponsesApi` after the live probe.
   */
  protected async *sendMessageResponses(
    args: SendMessageArgs
  ): AsyncGenerator<SendMessageResult> {
    const { messages, model, systemPrompt, tools, parallelToolCalls, signal } =
      args;
    const reasoningLevel = resolveReasoningLevel(args);

    try {
      const input = convertMessagesToResponses(
        messages,
        this.downgradeSystem,
        tools ?? []
      );
      const responsesTools = convertToolsToResponses(tools ?? []);
      const create = (summary: boolean) =>
        this.client.responses.create(
          {
            model,
            instructions: systemPrompt,
            input,
            tools: responsesTools.length > 0 ? responsesTools : undefined,
            // One call per turn unless the engine asked for parallel calls.
            // Only valid when tools are present.
            ...(responsesTools.length > 0
              ? { parallel_tool_calls: parallelToolCalls === true }
              : {}),
            ...this.reasoningResponsesFields(model, reasoningLevel, {
              summary,
            }),
            stream: true,
            ...this.cacheKeyFields(),
            ...this.extraBody(model),
          } as OpenAI.Responses.ResponseCreateParamsStreaming,
          { signal }
        );

      // Gateways that serve `/v1/responses` without `reasoning.summary`
      // 400 the whole request (Groq did, before it was kept on chat
      // completions). Retry once without it and remember the endpoint, so
      // a backend we don't know yet keeps working instead of failing every
      // round.
      const endpoint = this.creds.baseUrl;
      const wantSummary = !summaryUnsupported.has(endpoint);
      let stream: Awaited<ReturnType<typeof create>>;
      try {
        stream = await create(wantSummary);
      } catch (error) {
        if (!wantSummary || !isSummaryRejection(error)) throw error;
        logger.warn(
          `OpenAI sendMessageResponses: ${endpoint} rejects reasoning.summary, retrying without it`
        );
        summaryUnsupported.add(endpoint);
        stream = await create(false);
      }

      yield* processResponsesStream(stream, signal);
    } catch (error) {
      if (isAbortError(error, signal)) {
        yield { isEnd: true, responseMessage: createStopResponse() };
        return;
      }
      logger.error("OpenAI sendMessageResponses error:", error);
      yield { isEnd: true, responseMessage: createErrorResponse(error) };
    }
  }

  /**
   * Request fields that set the extended-thinking depth (or turn it off)
   * for a Chat Completions round. Split out of {@link getStream} so a gateway that
   * spells it differently can swap just this without restating the whole
   * request body — OpenRouter does.
   *
   * Omitted entirely when {@link resolveReasoningEffort} has nothing to say,
   * which is what non-reasoning models need (they reject the parameter).
   */
  protected reasoningRequestFields(
    model: string,
    level: ReasoningLevel
  ): Record<string, unknown> {
    const effort = resolveReasoningEffort(
      model,
      level,
      this.reasoningSupportFor(model, getOpenAIReasoningSupport)
    );
    return effort ? { reasoning_effort: effort } : {};
  }

  /**
   * Responses API counterpart of {@link reasoningRequestFields}: the
   * `reasoning` object for a `/v1/responses` round, on both the streaming
   * and the one-shot path. Gateways that route `/v1/responses` too (the
   * live probe in {@link checkResponsesApi} switches their profiles onto
   * this transport) override this alongside the chat-completions hook —
   * otherwise their "off" spelling never reaches the wire.
   *
   * @param opts.summary - Ask for the reasoning summary; see
   *   {@link resolveReasoningParam}.
   */
  protected reasoningResponsesFields(
    model: string,
    level: ReasoningLevel,
    opts?: { summary?: boolean }
  ): Record<string, unknown> {
    const reasoning = resolveReasoningParam(
      model,
      level,
      opts,
      this.reasoningSupportFor(model, getOpenAIReasoningSupport)
    );
    return reasoning ? { reasoning } : {};
  }

  /**
   * Build the underlying streaming request. Isolated so subclasses
   * (e.g. ONLYOFFICE with raw fetch / SSE) can override transport details
   * while reusing the rest of `sendMessage`.
   */
  protected async getStream(params: {
    messages: OpenAI.Chat.ChatCompletionMessageParam[];
    model: string;
    tools: OpenAI.Chat.ChatCompletionTool[];
    /** Mirrors {@link SendMessageArgs.parallelToolCalls}. */
    parallelToolCalls?: boolean;
    reasoningLevel: ReasoningLevel;
    /** See {@link SendMessageArgs.strictReasoning}; gateways with a reasoning fallback read it. */
    strictReasoning?: boolean;
    signal?: AbortSignal;
  }) {
    return this.client.chat.completions.create(
      {
        messages: params.messages,
        model: params.model,
        tools: params.tools.length > 0 ? params.tools : undefined,
        // One call per turn unless the engine asked for parallel calls.
        // Only valid when tools are present.
        ...(params.tools.length > 0
          ? { parallel_tool_calls: params.parallelToolCalls === true }
          : {}),
        stream: true,
        // The backend appends the usage counts as one trailing chunk after
        // `finish_reason`; see `requestsStreamUsage`.
        ...(this.requestsStreamUsage()
          ? { stream_options: { include_usage: true } }
          : {}),
        ...this.reasoningRequestFields(params.model, params.reasoningLevel),
        ...this.cacheKeyFields(),
        ...this.extraBody(params.model),
        ...this.streamBody(params.model),
      } as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
      { signal: params.signal }
    );
  }

  /**
   * Live probe: try a minimal non-streaming `responses.create` call. If the
   * endpoint accepts the model we route this profile through the Responses
   * API going forward; any error (404 = endpoint missing on compatible
   * backends, 400 = model unsupported there, etc.) returns `false` so the
   * profile keeps using Chat Completions.
   *
   * Providers that don't extend this class (Anthropic, Gemini, Mistral, …)
   * inherit `AbstractBaseProvider`'s `false` and never pay for the probe.
   * Subclasses of *this* provider do inherit the live probe (Groq, xAI,
   * Together, the local and generic OpenAI-compatible ones; OpenRouter and
   * ONLYOFFICE override it), so a gateway that answers `/v1/responses`
   * switches its profiles onto the Responses transport — and a subclass
   * with its own reasoning spelling must override
   * {@link reasoningResponsesFields} too, not only the chat hook.
   */
  async checkResponsesApi(
    modelId: string,
    signal?: AbortSignal
  ): Promise<boolean> {
    try {
      // Minimal probe — no max_output_tokens because reasoning models
      // enforce a high minimum and would 400 with a low cap.
      await this.client.responses.create(
        {
          model: modelId,
          input: ".",
          stream: false,
        },
        { signal }
      );
      return true;
    } catch (error) {
      logger.warn("OpenAI checkResponsesApi probe failed:", error);
      return false;
    }
  }

  async sendMessageSync(args: SendMessageSyncArgs): Promise<string> {
    const { messages, model, systemPrompt, useResponsesApi, signal } = args;
    const reasoningLevel = resolveReasoningLevel(args);

    if (useResponsesApi) {
      const response = await this.client.responses.create(
        {
          model,
          instructions: systemPrompt,
          input: convertMessagesToResponses(messages, this.downgradeSystem),
          // No `summary` here — this path returns `output_text` only, so
          // the summary tokens would be billed and discarded.
          ...this.reasoningResponsesFields(model, reasoningLevel),
          stream: false,
          ...this.cacheKeyFields(),
          ...this.extraBody(model),
        } as OpenAI.Responses.ResponseCreateParamsNonStreaming,
        { signal }
      );
      return response.output_text ?? "";
    }

    const response = await this.getCompletion({
      messages: [
        { role: "system", content: systemPrompt },
        ...convertMessages(messages, this.convertOptions),
      ],
      model,
      reasoningLevel,
      signal,
    });
    const content = response.choices[0]?.message?.content ?? "";
    return this.splitInlineReasoning ? stripInlineReasoning(content) : content;
  }

  /**
   * One-shot counterpart of {@link getStream}: the non-streaming Chat
   * Completions call behind {@link sendMessageSync}, split out so a gateway
   * subclass can wrap both request shapes the same way.
   */
  protected async getCompletion(params: {
    messages: OpenAI.Chat.ChatCompletionMessageParam[];
    model: string;
    reasoningLevel: ReasoningLevel;
    signal?: AbortSignal;
  }) {
    return this.client.chat.completions.create(
      {
        model: params.model,
        messages: params.messages,
        ...this.reasoningRequestFields(params.model, params.reasoningLevel),
        stream: false,
        ...this.cacheKeyFields(),
        ...this.extraBody(params.model),
      } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
      { signal: params.signal }
    );
  }

  async imageGeneration(args: ImageGenerationArgs): Promise<string> {
    const { model, prompt, width, height, signal } = args;
    const candidate = width && height ? `${width}x${height}` : "1024x1024";
    const size: OpenAIImageSize = OPENAI_IMAGE_SIZES.has(candidate)
      ? (candidate as OpenAIImageSize)
      : "1024x1024";

    // `gpt-image-*` models always return base64 and reject the
    // `response_format` parameter ("400 Unknown parameter: 'response_format'").
    // `dall-e-*` models default to returning a URL, so they still need
    // `response_format: "b64_json"` to get inline base64.
    const isGptImage = model.includes("gpt-image");

    try {
      if (isGptImage) {
        // A `gpt-image-*` render can take longer than the read timeout of
        // the proxies between here and OpenAI (Bug 84453: nginx in front of
        // the AI gateway answers 504 after ~60 s of silence). The streamed
        // variant is served as `text/event-stream`, which the DocSpace
        // gateway proxies without a deadline, and `partial_images` makes
        // the upstream emit intermediate frames so the connection never
        // idles long enough to trip the limit. Only the completed event
        // carries the final image; the partials are keep-alive here.
        const stream = await this.client.images.generate(
          {
            model,
            prompt,
            n: 1,
            size,
            stream: true,
            partial_images: IMAGE_PARTIAL_FRAMES,
            ...this.extraBody(model),
          } as OpenAI.Images.ImageGenerateParamsStreaming,
          { signal }
        );
        let b64 = "";
        for await (const event of stream) {
          if (event.type === "image_generation.completed") {
            b64 = event.b64_json ?? "";
          }
        }
        return b64;
      }

      // `dall-e-*` (and anything unknown) has no streaming variant.
      const response = await this.client.images.generate(
        {
          model,
          prompt,
          n: 1,
          size,
          response_format: "b64_json",
          ...this.extraBody(model),
        } as OpenAI.Images.ImageGenerateParamsNonStreaming,
        { signal }
      );
      return response.data?.[0]?.b64_json ?? "";
    } catch (error) {
      if (isAbortError(error, signal)) return "";
      logger.error("OpenAI imageGeneration error:", error);
      throw error;
    }
  }

  static getName(): string {
    return openaiInfo.name;
  }

  static getBaseUrl(): string {
    return openaiInfo.baseUrl;
  }

  static async checkProvider(
    creds: ProviderCredentials
  ): Promise<boolean | TErrorData> {
    const client = createOpenAIClient(creds);
    try {
      await client.models.list();
      return true;
    } catch (error) {
      const errorCode = getErrorCode(error);
      if (errorCode === "invalid_api_key") return ProviderErrors.invalidKey();
      // A transport failure is not a bad URL: the address may be perfectly
      // valid and merely unreachable from this context (Bug 81388).
      if (errorCode === "connection_error")
        return ProviderErrors.connectionFailed();
      if (errorCode === 404) return ProviderErrors.invalidUrl();
      return creds.apiKey
        ? ProviderErrors.invalidKey()
        : ProviderErrors.emptyKey();
    }
  }

  static async getProviderModels(creds: ProviderCredentials): Promise<Model[]> {
    return listModels(creds);
  }
}

export { OpenAIProvider };
