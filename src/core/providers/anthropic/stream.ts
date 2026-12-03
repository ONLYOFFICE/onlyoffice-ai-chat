import type Anthropic from "@anthropic-ai/sdk";
import type {
  ReasoningMessagePart,
  TextMessagePart,
  ThreadMessageLike,
  ToolCallMessagePart,
} from "@assistant-ui/react";
import {
  readProgramData,
  RUN_PROGRAM_TOOL,
  withProgramCaller,
  withProgramData,
} from "../../../shared/programmatic-tools";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { toChatError } from "../../services/ai/error";
import { toStepUsage, withStepUsage } from "../usage";
import {
  ANTHROPIC_PROGRAM_PROVIDER,
  CODE_EXECUTION_TOOL_NAME,
} from "./programmatic-tools";

type ContentArray = (
  | TextMessagePart
  | ToolCallMessagePart
  | ReasoningMessagePart
)[];

// ---------------------------------------------------------------------------
// Response factories
// ---------------------------------------------------------------------------

/** Fresh assistant response shell used as the seed for a new stream. */
export const createEmptyResponse = (): ThreadMessageLike => ({
  role: "assistant",
  content: [],
});

/**
 * Terminal response when the SDK threw mid-stream. Carries the original
 * error so the caller can classify / retry / display it.
 */
export const createErrorResponse = (error: unknown): ThreadMessageLike =>
  ({
    role: "assistant",
    content: "",
    status: {
      type: "incomplete",
      reason: "error",
      error: toChatError(error),
    },
  }) as ThreadMessageLike;

/**
 * Terminal response when the caller aborted the stream. Distinct from
 * error so UI can show "Stopped" instead of "Error".
 */
export const createStopResponse = (): ThreadMessageLike =>
  ({
    role: "assistant",
    content: "",
    status: { type: "incomplete", reason: "cancelled" },
  }) as ThreadMessageLike;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const cloneMessage = (message: ThreadMessageLike): ThreadMessageLike => ({
  ...message,
  content: Array.isArray(message.content)
    ? [...message.content]
    : message.content,
});

const getContentArray = (message: ThreadMessageLike): ContentArray | null =>
  Array.isArray(message.content) ? message.content : null;

const getLastContent = (content: ContentArray) => content[content.length - 1];

const createTextPart = (text: string): TextMessagePart => ({
  type: "text",
  text,
});

const createToolCallPart = (id: string, name: string): ToolCallMessagePart => ({
  type: "tool-call",
  toolCallId: id,
  toolName: name,
  args: {},
  argsText: "",
});

// ---------------------------------------------------------------------------
// content_block_start handlers
// ---------------------------------------------------------------------------

const handleTextBlockStart = (
  block: Anthropic.Messages.TextBlock,
  content: ContentArray
): void => {
  content.push(createTextPart(block.text));
};

const handleThinkingBlockStart = (
  block: { thinking: string },
  content: ContentArray
): void => {
  content.push({ type: "reasoning", text: block.thinking });
};

const handleToolUseBlockStart = (
  block: Anthropic.Messages.ToolUseBlock,
  content: ContentArray
): void => {
  const part = createToolCallPart(block.id, block.name);
  // A call a program made names the program's block; its result goes
  // back under it (see `shared/programmatic-tools`).
  const caller = block.caller as { type?: string; tool_id?: string } | null;
  content.push(
    caller?.type?.startsWith(CODE_EXECUTION_TOOL_NAME) && caller.tool_id
      ? { ...part, artifact: withProgramCaller(undefined, caller.tool_id) }
      : part
  );
};

/**
 * A program the model wrote: the code execution tool's `server_tool_use`
 * block. Its code streams in as the block's input, like the arguments of
 * any call. The other server tools are not ones this provider requests.
 */
const handleServerToolUseBlockStart = (
  block: Anthropic.Messages.ServerToolUseBlock,
  content: ContentArray
): void => {
  if (block.name !== CODE_EXECUTION_TOOL_NAME) return;
  content.push({
    ...createToolCallPart(block.id, RUN_PROGRAM_TOOL),
    artifact: withProgramData(undefined, {
      provider: ANTHROPIC_PROGRAM_PROVIDER,
    }),
  });
};

/** What a finished program printed, as the card and the model's log show it. */
const readProgramOutput = (
  result: Anthropic.Messages.CodeExecutionToolResultBlock["content"]
): { text: string; failed: boolean } => {
  if (result.type === "code_execution_tool_result_error") {
    return { text: result.error_code, failed: true };
  }
  const stdout = result.type === "code_execution_result" ? result.stdout : "";
  const text = [stdout, result.stderr].filter(Boolean).join("\n");
  return { text, failed: result.return_code !== 0 };
};

/**
 * The result of a program. One paused in an earlier round is not in this
 * response: the part made for it then carries the result alone, and the
 * engine joins it to the stored program by its id.
 */
const handleCodeExecutionResultBlockStart = (
  block: Anthropic.Messages.CodeExecutionToolResultBlock,
  content: ContentArray
): void => {
  let idx = content.findIndex(
    (part) =>
      part.type === "tool-call" &&
      part.toolName === RUN_PROGRAM_TOOL &&
      part.toolCallId === block.tool_use_id
  );
  if (idx === -1) {
    content.push(createToolCallPart(block.tool_use_id, RUN_PROGRAM_TOOL));
    idx = content.length - 1;
  }
  const part = content[idx] as ToolCallMessagePart;
  const { text, failed } = readProgramOutput(block.content);
  content[idx] = {
    ...part,
    result: text,
    ...(failed ? { isError: true } : {}),
    artifact: withProgramData(part.artifact, {
      provider: ANTHROPIC_PROGRAM_PROVIDER,
      raw: block.content,
    }),
  };
};

/**
 * Note the container on the programs of the response: a program paused
 * on a tool call is resumed only by a request that names it.
 */
const withContainer = (
  message: ThreadMessageLike,
  container: { id?: string } | null | undefined
): ThreadMessageLike => {
  if (!container?.id || !Array.isArray(message.content)) return message;
  let changed = false;
  const content = message.content.map((part) => {
    const program = readProgramData(part);
    if (!program || program.container === container.id) return part;
    changed = true;
    return {
      ...part,
      artifact: withProgramData((part as ToolCallMessagePart).artifact, {
        provider: program.provider,
        container: container.id,
      }),
    };
  });
  return changed ? ({ ...message, content } as ThreadMessageLike) : message;
};

// ---------------------------------------------------------------------------
// content_block_delta handlers
// ---------------------------------------------------------------------------

const handleTextDelta = (
  delta: Anthropic.Messages.TextDelta,
  content: ContentArray
): void => {
  const last = getLastContent(content);
  if (last?.type !== "text") return;
  content[content.length - 1] = createTextPart(last.text + delta.text);
};

const handleThinkingDelta = (
  delta: { thinking: string },
  content: ContentArray
): void => {
  const last = getLastContent(content);
  if (last?.type !== "reasoning") return;
  content[content.length - 1] = { ...last, text: last.text + delta.thinking };
};

/**
 * Thinking blocks are closed by a signature. We stash the signature on
 * the reasoning part's `parentId` so the conversion back to Anthropic
 * format (in {@link messages.ts}) can restore it.
 */
const handleSignatureDelta = (
  delta: { signature: string },
  content: ContentArray
): void => {
  const last = getLastContent(content);
  if (last?.type !== "reasoning") return;
  content[content.length - 1] = { ...last, parentId: delta.signature };
};

/**
 * Tool-call arguments stream as a sequence of JSON fragments. Attempt to
 * parse whenever the accumulated fragment looks like complete JSON; the
 * raw text is always preserved on `argsText`.
 */
const tryParseJson = (text: string): ToolCallMessagePart["args"] => {
  if (!text.trim().endsWith("}")) return {};
  try {
    return JSON.parse(text) as ToolCallMessagePart["args"];
  } catch {
    return {};
  }
};

const handleInputJsonDelta = (
  delta: Anthropic.Messages.InputJSONDelta,
  content: ContentArray
): void => {
  const last = getLastContent(content);
  if (last?.type !== "tool-call") return;

  const argsText = last.argsText + delta.partial_json;
  content[content.length - 1] = {
    ...last,
    args: tryParseJson(argsText),
    argsText,
  };
};

// ---------------------------------------------------------------------------
// Exported event handlers
// ---------------------------------------------------------------------------

/** Seed a fresh response when Anthropic announces the message start. */
export const handleMessageStart = (
  event: Anthropic.Messages.RawMessageStartEvent
): ThreadMessageLike => ({
  role: event.message.role,
  content: [],
});

/**
 * Dispatch a `content_block_start` event. Each block (text / thinking /
 * tool_use) is appended onto the response. Also closes unclosed
 * `<think>` tags if the model emitted them inline.
 */
export const handleContentBlockStart = (
  event: Anthropic.Messages.ContentBlockStartEvent,
  prevMessage: ThreadMessageLike
): ThreadMessageLike => {
  const message = cloneMessage(prevMessage);
  const content = getContentArray(message);
  if (!content) return message;

  const { content_block } = event;

  const lastContent = getLastContent(content);
  if (
    lastContent?.type === "text" &&
    lastContent.text.startsWith("<think>") &&
    !lastContent.text.includes("</think>")
  ) {
    content[content.length - 1] = createTextPart(
      `${lastContent.text}\n</think>\n\n`
    );
  }

  if (content_block.type === "text") {
    handleTextBlockStart(content_block, content);
  } else if (content_block.type === "tool_use") {
    handleToolUseBlockStart(content_block, content);
  } else if (content_block.type === "server_tool_use") {
    handleServerToolUseBlockStart(content_block, content);
  } else if (content_block.type === "code_execution_tool_result") {
    handleCodeExecutionResultBlockStart(content_block, content);
  } else if (content_block.type === "thinking") {
    handleThinkingBlockStart(
      content_block as unknown as { thinking: string },
      content
    );
  }

  return message;
};

/**
 * Dispatch a `content_block_delta` event — extends the last content
 * part with the arriving fragment. Handles text, thinking, tool-call
 * JSON, and thinking signatures.
 */
export const handleContentBlockDelta = (
  event: Anthropic.Messages.RawContentBlockDeltaEvent,
  prevMessage: ThreadMessageLike
): ThreadMessageLike => {
  const message = cloneMessage(prevMessage);
  const content = getContentArray(message);
  if (!content) return message;

  const { delta } = event;

  if (delta.type === "text_delta") {
    handleTextDelta(delta, content);
  } else if (delta.type === "input_json_delta") {
    handleInputJsonDelta(delta, content);
  } else if ((delta as { type: string }).type === "thinking_delta") {
    handleThinkingDelta(delta as unknown as { thinking: string }, content);
  } else if ((delta as { type: string }).type === "signature_delta") {
    handleSignatureDelta(delta as unknown as { signature: string }, content);
  }

  return message;
};

// ---------------------------------------------------------------------------
// Full stream processor
// ---------------------------------------------------------------------------

/** Streaming iterable returned by `client.messages.create({ stream: true })`. */
type AnthropicStream = AsyncIterable<Anthropic.Messages.RawMessageStreamEvent>;

/**
 * Walk an Anthropic streaming response and yield snapshot-style
 * `SendMessageResult`s. Each incoming event updates the accumulating
 * `ThreadMessageLike` in place; a `message_stop` event closes the stream
 * with the terminal `{ isEnd: true, responseMessage }`.
 *
 * @param stream - Async iterable of raw Anthropic stream events.
 * @yields Intermediate snapshots and, last, the terminal `isEnd` result.
 */
/** Usage counters as Anthropic reports them on `message_start` / `message_delta`. */
type AnthropicUsageFrame = {
  input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

/**
 * The full prompt size of a usage frame. With prompt caching, `input_tokens`
 * counts only the tokens after the last cache breakpoint; the cached prefix
 * is reported in the two cache fields. `StepUsage.inputTokens` is the whole
 * prompt (as every other provider reports it), so the three are summed.
 * Returns `null` when the frame carries no prompt count at all.
 */
const promptTokensOf = (
  usage: AnthropicUsageFrame | null | undefined
): number | null => {
  if (!usage) return null;
  const parts = [
    usage.input_tokens,
    usage.cache_creation_input_tokens,
    usage.cache_read_input_tokens,
  ];
  if (parts.every((n) => typeof n !== "number")) return null;
  return parts.reduce<number>(
    (sum, n) => sum + (typeof n === "number" ? n : 0),
    0
  );
};

export async function* processStream(
  stream: AnthropicStream
): AsyncGenerator<SendMessageResult> {
  let responseMessage: ThreadMessageLike = createEmptyResponse();
  // Anthropic splits the counts across two frames: `message_start` carries
  // the prompt side, `message_delta` the (cumulative) output side. Both are
  // held here and stamped on the terminal snapshot. The prompt side includes
  // the cached prefix (see `promptTokensOf`).
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;

  for await (const event of stream) {
    const prev = responseMessage;
    switch (event.type) {
      case "message_start":
        responseMessage = handleMessageStart(event);
        promptTokens = promptTokensOf(event.message.usage);
        break;
      case "message_delta":
        promptTokens = promptTokensOf(event.usage) ?? promptTokens;
        completionTokens = event.usage?.output_tokens ?? completionTokens;
        responseMessage = withContainer(responseMessage, event.delta.container);
        break;
      case "content_block_start":
        responseMessage = handleContentBlockStart(event, responseMessage);
        break;
      case "content_block_delta":
        responseMessage = handleContentBlockDelta(event, responseMessage);
        break;
      case "message_stop":
        yield {
          isEnd: true,
          responseMessage: withStepUsage(
            responseMessage,
            toStepUsage(promptTokens, completionTokens)
          ),
        };
        return;
      default:
        break;
    }

    // Only emit a snapshot when an event actually mutated the message. The
    // content handlers each return a fresh object, so an unchanged reference
    // means a no-op event (ping, `message_delta`, which only updates the
    // usage counters, `content_block_stop`) — skip the redundant downstream
    // write + re-render.
    if (responseMessage !== prev) yield responseMessage;
  }

  // Stream closed without a `message_stop` event (network interruption,
  // CDN timeout, etc.). Emit a terminal event so the caller finalizes
  // the message in storage instead of leaving it in a "forever streaming" state.
  yield {
    isEnd: true,
    responseMessage: withStepUsage(
      responseMessage,
      toStepUsage(promptTokens, completionTokens)
    ),
  };
}
