import type Anthropic from "@anthropic-ai/sdk";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { isAbortError } from "../../../shared/abort";
import type { TErrorData } from "../../../shared/error-data";
import logger from "../../../shared/logger";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import {
  effectiveReasoningLevel,
  resolveReasoningLevel,
  type ReasoningLevel,
  type ReasoningSupport,
} from "../../../shared/reasoning-level";
import type {
  SendMessageArgs,
  SendMessageResult,
} from "../../../shared/send-message-args";
import type { SendMessageSyncArgs } from "../../../shared/send-message-sync-args";
import { AbstractBaseProvider } from "../base";
import { extractErrorMessage, getErrorStatus, ProviderErrors } from "../errors";
import {
  withMessagesCacheControl,
  withSystemCacheControl,
  withToolsCacheControl,
} from "./cache-control";
import { createAnthropicClient } from "./client";
import { anthropicInfo } from "./info";
import { getAnthropicReasoningSupport } from "./reasoning";
import { carriesToolReferences, convertMessages } from "./messages";
import { listModels } from "./models";
import { createErrorResponse, createStopResponse, readStream } from "./stream";
import {
  isBetweenToolsRejection,
  rememberBetweenToolsOff,
  resolveThinkingParam,
  sendsDisabledThinking,
  THINKING_MAX_TOKENS,
} from "./thinking";
import { convertTools } from "./tools";
import {
  findRunningContainer,
  isOpenToPrograms,
  MAX_PAUSED_TURNS,
  repickStrictTools,
  withPausedTurn,
} from "./programmatic-tools";
import { isDeferredTool } from "../../../shared/tool-search";

/**
 * Run one `messages.create` built from the thinking fields of `model`.
 * A model that answers `thinking: disabled` with the 400 naming
 * `between_tools` is retried once with that spelling and remembered, so a
 * model the per-model table doesn't know yet (Sonnet 5 did this before
 * the docs said so) keeps working instead of failing every round — and
 * the capability probe, which runs with thinking off, doesn't stick the
 * profile with a false `canUseTool: false`.
 */
async function createWithThinking<T>(
  model: string,
  level: ReasoningLevel,
  support: ReasoningSupport,
  create: (thinking: ReturnType<typeof resolveThinkingParam>) => Promise<T>
): Promise<T> {
  const first = resolveThinkingParam(model, level, support);
  try {
    return await create(first);
  } catch (error) {
    if (!sendsDisabledThinking(first) || !isBetweenToolsRejection(error)) {
      throw error;
    }
    logger.warn(
      `Anthropic: ${model} rejects thinking: disabled, retrying with between_tools`
    );
    rememberBetweenToolsOff(model);
    return create(resolveThinkingParam(model, level, support));
  }
}

/**
 * Models that refused a request whose tool results carried
 * `tool_reference` blocks and took the same request without them. The
 * names of the tools a call made available are stored with the thread, so
 * without this every later round would be refused the same way.
 */
const toolReferencesRefused = new Set<string>();

/**
 * Anthropic's native Messages API client.
 *
 * Every request carries prompt-caching breakpoints (see
 * `./cache-control.ts`): a chat round marks the tool list, the system
 * prompt and the last message; a one-shot call marks the system prompt
 * only. Claude reuses a cached prefix only when the request marks it; the
 * markers are pure additions, so a proxy that ignores them sees an
 * otherwise unchanged request.
 */
class AnthropicProvider extends AbstractBaseProvider {
  protected client: Anthropic;

  constructor(creds: ProviderCredentials) {
    super(creds);
    this.client = createAnthropicClient(creds);
  }

  async *sendMessage(args: SendMessageArgs): AsyncGenerator<SendMessageResult> {
    const { messages, model, systemPrompt, tools, parallelToolCalls, signal } =
      args;
    const support = this.reasoningSupportFor(
      model,
      getAnthropicReasoningSupport
    );
    const level = effectiveReasoningLevel(resolveReasoningLevel(args), support);

    try {
      // The API refuses a request that opens tools to programs and
      // forbids parallel calls: a program issues its calls as it likes.
      const programs = (tools ?? []).some(isOpenToPrograms);
      const convertedTools = withToolsCacheControl(
        convertTools(repickStrictTools(tools ?? []))
      );
      const deferredTools = new Set(
        (tools ?? []).filter(isDeferredTool).map((tool) => tool.name)
      );
      const parallel = parallelToolCalls === true || programs;

      // A program that runs long makes the API pause the turn instead of
      // holding the response open. The reply is not over then: the same
      // request goes out again with the paused response at its end, until
      // the turn ends some other way.
      let paused: ThreadMessageLike | undefined;
      for (let round = 0; ; round++) {
        const turn = paused ? withPausedTurn(messages, paused) : messages;
        const container = programs ? findRunningContainer(turn) : undefined;

        const convert = (toolReferences: boolean) =>
          convertMessages(turn, {
            parallelToolCalls: parallel,
            deferredTools,
            toolReferences,
            programs,
            paused: paused !== undefined,
          });
        const create = (converted: ReturnType<typeof convertMessages>) =>
          createWithThinking(model, level, support, (thinking) =>
            this.client.messages.create(
              {
                messages: withMessagesCacheControl(converted),
                model,
                system: withSystemCacheControl(systemPrompt),
                tools: convertedTools.length > 0 ? convertedTools : undefined,
                stream: true,
                max_tokens: level !== "off" ? THINKING_MAX_TOKENS : 30000,
                ...(convertedTools.length > 0 && {
                  tool_choice: {
                    disable_parallel_tool_use: !parallel,
                    type: "auto",
                  },
                }),
                ...(container ? { container } : {}),
                ...thinking,
              },
              { signal }
            )
          );

        // Nothing in the API's documentation says a result may carry
        // `tool_reference` blocks next to its own content, or that any
        // tool's result may. A 400 to a request that has them is answered
        // by the same request without them, and a model that took that
        // one is not sent the blocks again.
        const first = convert(!toolReferencesRefused.has(model));
        let stream: Awaited<ReturnType<typeof create>>;
        try {
          stream = await create(first);
        } catch (error) {
          if (getErrorStatus(error) !== 400 || !carriesToolReferences(first)) {
            throw error;
          }
          logger.warn(
            `Anthropic: ${model} refused a request with tool references, retrying without them`,
            error
          );
          stream = await create(convert(false));
          toolReferencesRefused.add(model);
        }

        const end = yield* readStream(stream, paused);
        // Past the cap the reply ends on the program still running, and
        // the engine records it as one that did not finish. So does a
        // pause that brought nothing: the request that continues it would
        // be the one just sent, the same tool results included, and
        // would only be billed again for the same pause.
        if (!end.paused || end.empty || round === MAX_PAUSED_TURNS) {
          yield { isEnd: true, responseMessage: end.message };
          return;
        }
        paused = end.message;
        // The round's usage step rides on the reply from here on: a stop
        // or an error in the next round ends on the last snapshot, and
        // the round already billed must be in it.
        yield paused;
      }
    } catch (error) {
      if (isAbortError(error, signal)) {
        yield { isEnd: true, responseMessage: createStopResponse() };
        return;
      }
      logger.error("Anthropic sendMessage error:", error);
      yield { isEnd: true, responseMessage: createErrorResponse(error) };
    }
  }

  async sendMessageSync(args: SendMessageSyncArgs): Promise<string> {
    const { messages, model, systemPrompt, signal } = args;
    const support = this.reasoningSupportFor(
      model,
      getAnthropicReasoningSupport
    );
    const level = effectiveReasoningLevel(resolveReasoningLevel(args), support);
    const response = await createWithThinking(
      model,
      level,
      support,
      (thinking) =>
        this.client.messages.create(
          {
            model,
            // One-shot actions share one static prompt across calls, so the
            // prefix is worth caching. The message itself is never resent,
            // so it carries no breakpoint: a cache write nothing reads back
            // is billed at a premium for nothing.
            system: withSystemCacheControl(systemPrompt),
            messages: convertMessages(messages),
            // Thinking needs headroom above its own budget for the visible reply.
            max_tokens: level !== "off" ? THINKING_MAX_TOKENS : 4096,
            stream: false,
            ...thinking,
          },
          { signal }
        )
    );
    return response.content
      .filter(
        (c): c is Extract<typeof c, { type: "text" }> => c.type === "text"
      )
      .map((c) => c.text)
      .join("");
  }

  static getName(): string {
    return anthropicInfo.name;
  }

  static getBaseUrl(): string {
    return anthropicInfo.baseUrl;
  }

  static async checkProvider(
    creds: ProviderCredentials
  ): Promise<boolean | TErrorData> {
    const client = createAnthropicClient(creds);
    try {
      await client.models.list();
      return true;
    } catch (error) {
      const status = getErrorStatus(error);
      if (
        status === 0 ||
        (error && typeof error === "object" && "cause" in error)
      ) {
        return ProviderErrors.invalidUrl();
      }
      if (status === 401) {
        return ProviderErrors.invalidKey(extractErrorMessage(error));
      }
      if (status === 404) return ProviderErrors.invalidUrl();
      return creds.apiKey
        ? ProviderErrors.invalidKey()
        : ProviderErrors.emptyKey();
    }
  }

  static async getProviderModels(creds: ProviderCredentials): Promise<Model[]> {
    return listModels(creds);
  }
}

export { AnthropicProvider };
