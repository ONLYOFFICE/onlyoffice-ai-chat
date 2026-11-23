import type { SendMessageResult } from "../../../shared/send-message-args";
import { augmentToolsWithIntent } from "../../../shared/tool-intent";
import { providerFor } from "../provider";
import { resolveSystemPrompt } from "../system-prompt";
import type { ActionArgs } from "../types";
import { isFallbackProfile, streamWithTextProtocol } from "./fallback-tools";
import { systemPrompt } from "./prompt";
import { appendServerInstructions } from "./server-instructions";
import {
  appendAskUserSection,
  withoutLoneAskUserTool,
} from "./ask-user-prompt";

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
  const tools = withoutLoneAskUserTool(args.profile, args.tools);
  // Server notes go after the host's own override, so an override that
  // says "always answer in French" still has the last word over whatever
  // a registered MCP server decided to put in its `instructions`.
  const baseSystem = appendServerInstructions(
    appendAskUserSection(resolveSystemPrompt(systemPrompt, args.prompt), tools),
    args.toolInstructions,
    tools
  );

  if (isFallbackProfile(args.profile) && (tools?.length ?? 0) > 0) {
    yield* streamWithTextProtocol({ ...args, tools }, baseSystem);
    return;
  }

  const provider = await providerFor(args);
  yield* provider.sendMessage({
    messages: args.messages,
    model: args.profile.modelId,
    systemPrompt: baseSystem,
    tools: tools ? augmentToolsWithIntent(tools) : tools,
    parallelToolCalls: args.parallelToolCalls,
    withReasoning: args.isReasoning,
    reasoningLevel: args.reasoningLevel,
    useResponsesApi: args.profile.useResponsesApi === true,
    signal: args.signal,
  });
}
