import type { ThreadMessageLike } from "@assistant-ui/react";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { markStrictTools } from "../../../shared/strict-tools";
import { augmentToolsWithIntent } from "../../../shared/tool-intent";
import { providerFor } from "../provider";
import { resolveSystemPrompt } from "../system-prompt";
import type { ActionArgs } from "../types";
import { isFallbackProfile, streamWithTextProtocol } from "./fallback-tools";
import { systemPrompt } from "./prompt";
import { appendServerInstructions } from "./server-instructions";
import {
  appendAskUserSection,
  withoutUnfitAskUserTool,
} from "./ask-user-prompt";
import {
  takesImages,
  withImageInputFallback,
  withoutImages,
} from "./without-images";

/** `context` as the first text part of the thread's first user message. */
export function withLeadingContext(
  messages: ThreadMessageLike[],
  context: string | undefined
): ThreadMessageLike[] {
  const first = messages.findIndex((message) => message.role === "user");
  if (!context || first === -1) return messages;
  const { content } = messages[first];
  const parts =
    typeof content === "string"
      ? [{ type: "text" as const, text: content }]
      : content;
  const out = [...messages];
  out[first] = {
    ...messages[first],
    content: [{ type: "text", text: context }, ...parts],
  };
  return out;
}

/**
 * Streaming chat action — yields every delta as the provider produces it.
 * The only action that exposes a stream; the rest are one-shot via
 * `sendMessageSync`.
 *
 * When `profile.canUseTool === false` and tools are present, falls back to
 * a text-protocol implementation that injects tool descriptions into the
 * system prompt and parses `<TOOL_CALL>...</TOOL_CALL>` blocks out of the
 * model's plain-text response.
 */
export async function* chat(
  args: ActionArgs
): AsyncGenerator<SendMessageResult> {
  const tools = withoutUnfitAskUserTool(args.profile, args.tools);
  // Server notes go after the host's own override, so an override that
  // says "always answer in French" still has the last word over whatever
  // a registered MCP server decided to put in its `instructions`.
  const baseSystem = appendServerInstructions(
    appendAskUserSection(resolveSystemPrompt(systemPrompt, args.prompt), tools),
    args.toolInstructions,
    tools
  );
  const withContext = withLeadingContext(args.messages, args.prompt?.context);
  const messages = takesImages(args.profile)
    ? withContext
    : withoutImages(withContext);

  if (isFallbackProfile(args.profile) && (tools?.length ?? 0) > 0) {
    yield* withImageInputFallback(args.profile, messages, (round) =>
      streamWithTextProtocol({ ...args, tools, messages: round }, baseSystem)
    );
    return;
  }

  const provider = await providerFor(args);
  const intentTools = tools && augmentToolsWithIntent(tools);
  yield* withImageInputFallback(args.profile, messages, (round) =>
    provider.sendMessage({
      messages: round,
      model: args.profile.modelId,
      systemPrompt: baseSystem,
      // strict only where the profile's probe saw the provider take it
      tools:
        intentTools && args.profile.strictTools
          ? markStrictTools(intentTools)
          : intentTools,
      parallelToolCalls: args.parallelToolCalls,
      withReasoning: args.isReasoning,
      reasoningLevel: args.reasoningLevel,
      useResponsesApi: args.profile.useResponsesApi === true,
      signal: args.signal,
    })
  );
}
