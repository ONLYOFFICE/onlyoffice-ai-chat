import type OpenAI from "openai";
import { isAbortError } from "../../../shared/abort";
import type { TErrorData } from "../../../shared/error-data";
import logger from "../../../shared/logger";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import type {
  SendMessageArgs,
  SendMessageResult,
} from "../../../shared/send-message-args";
import { OpenAIProvider } from "../openai";
import { convertMessages } from "../openai/messages";
import {
  createErrorResponse,
  createStopResponse,
  processStream,
} from "../openai/stream";
import { gpt4allInfo } from "./info";
import { checkCredentials, listModels } from "./models";
import {
  completionAsStream,
  GPT4ALL_MAX_TOKENS,
  toGPT4AllMessages,
} from "./request";

/**
 * GPT4All — locally-hosted models via its OpenAI-compatible endpoint.
 *
 * Substitutes a dummy key and defaults the base URL to the canonical
 * GPT4All local server when neither is provided.
 *
 * The server implements a narrow slice of Chat Completions and answers 400
 * to anything outside it: `stream: true`, `tools`, `tool_choice`,
 * `stream_options`, any field it does not know (`reasoning_effort`), and
 * messages that are not a plain `{ role, content: string }`. So every chat
 * round here is one non-streaming request with no tools, built from
 * flattened messages, and its reply is replayed through the usual stream
 * handling. It has no `/v1/responses` either.
 */
class GPT4AllProvider extends OpenAIProvider {
  /** Serves the same local models as Ollama; see {@link OpenAIProvider.splitInlineReasoning}. */
  protected override splitInlineReasoning = true;

  constructor(creds: ProviderCredentials) {
    // Keep the rest of `creds`: `fetch` is how the host routes the request
    // (the document-server proxy in a browser editor, `onlyoffice-proxy://`
    // on desktop); without it the browser called the server directly.
    super({
      ...creds,
      baseUrl: creds.baseUrl || gpt4allInfo.baseUrl,
      apiKey: creds.apiKey || "gpt4all",
    });
  }

  override async *sendMessage(
    args: SendMessageArgs
  ): AsyncGenerator<SendMessageResult> {
    const { messages, model, systemPrompt, signal } = args;
    try {
      const completion = await this.getCompletion({
        messages: [
          { role: "system", content: systemPrompt },
          ...convertMessages(messages),
        ],
        model,
        signal,
      });
      yield* processStream(completionAsStream(completion), signal, {
        splitInlineReasoning: this.splitInlineReasoning,
        endAtFinish: true,
      });
    } catch (error) {
      if (isAbortError(error, signal)) {
        yield { isEnd: true, responseMessage: createStopResponse() };
        return;
      }
      logger.error("GPT4All sendMessage error:", error);
      yield { isEnd: true, responseMessage: createErrorResponse(error) };
    }
  }

  /** The only request body GPT4All accepts; shared by chat rounds and one-shot prompts. */
  protected override getCompletion(params: {
    messages: OpenAI.Chat.ChatCompletionMessageParam[];
    model: string;
    signal?: AbortSignal;
  }) {
    return this.client.chat.completions.create(
      {
        model: params.model,
        messages: toGPT4AllMessages(params.messages),
        max_tokens: GPT4ALL_MAX_TOKENS,
        stream: false,
      },
      { signal: params.signal }
    );
  }

  override async checkResponsesApi(): Promise<boolean> {
    return false;
  }

  static override getName(): string {
    return gpt4allInfo.name;
  }

  static override getBaseUrl(): string {
    return gpt4allInfo.baseUrl;
  }

  static override async checkProvider(
    creds: ProviderCredentials
  ): Promise<boolean | TErrorData> {
    return checkCredentials(creds);
  }

  static override async getProviderModels(
    creds: ProviderCredentials
  ): Promise<Model[]> {
    return listModels(creds);
  }
}

export { GPT4AllProvider };
