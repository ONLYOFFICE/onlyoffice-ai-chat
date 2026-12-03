import type {
  ThreadMessageLike,
  ToolCallMessagePart,
} from "@assistant-ui/react";
import type {
  CompletionEvent,
  DeltaMessage,
} from "@mistralai/mistralai/models/components";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { toChatError } from "../../services/ai/error";
import { statsFromMistral, toStepUsage, withStepUsage } from "../usage";

// ---------------------------------------------------------------------------
// Response factories
// ---------------------------------------------------------------------------

/** Fresh assistant response shell. */
export const createEmptyResponse = (): ThreadMessageLike => ({
  role: "assistant",
  content: [],
});

/**
 * Terminal response when the SDK threw mid-stream. Carries the error on
 * `status` (not as body text) so the engine surfaces `message-incomplete`
 * and the UI fires its error path — mirrors every other provider.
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

/** Terminal response when the caller aborted the stream. */
export const createStopResponse = (): ThreadMessageLike =>
  ({
    role: "assistant",
    content: "",
    status: { type: "incomplete", reason: "cancelled" },
  }) as ThreadMessageLike;

// ---------------------------------------------------------------------------
// Delta handlers
// ---------------------------------------------------------------------------

/** One entry of `delta.toolCalls`. */
type MistralToolCall = NonNullable<DeltaMessage["toolCalls"]>[number];

/**
 * Parse tool-call arguments without throwing. Mistral normally sends the
 * arguments whole, but a truncated or malformed payload used to throw out
 * of `JSON.parse` and turn the whole round into a provider error.
 */
const parseArgs = (argsText: string, fallback: unknown): unknown => {
  const trimmed = argsText.trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed);
  } catch {
    return fallback;
  }
};

/** Normalise `function.arguments` (string or already-parsed object). */
const readArgsText = (toolCall: MistralToolCall): string => {
  const raw = toolCall.function?.arguments;
  if (raw === undefined || raw === null) return "";
  return typeof raw === "string" ? raw : JSON.stringify(raw);
};

/**
 * Append tool-call parts from an incoming delta.
 *
 * Mistral usually ships a turn's tool calls complete, in one delta — and
 * often in the very chunk that carries `finishReason` — several of them
 * when the request allowed parallel calls, so every entry becomes its own
 * part. A fragment that names neither an id nor a function continues the
 * last call, so a backend that does stream the arguments in pieces is
 * glued back together instead of producing a nameless second call.
 */
export const handleToolCall = (
  delta: DeltaMessage,
  responseMessage: ThreadMessageLike
): ThreadMessageLike => {
  if (!delta?.toolCalls?.length) return responseMessage;
  if (typeof responseMessage.content === "string") return responseMessage;

  const content = [...responseMessage.content];

  for (const toolCall of delta.toolCalls) {
    if (!toolCall) continue;
    const argsFragment = readArgsText(toolCall);
    const isContinuation = !toolCall.id && !toolCall.function?.name;

    if (isContinuation) {
      let pos = -1;
      for (let i = content.length - 1; i >= 0; i -= 1) {
        if (content[i].type === "tool-call") {
          pos = i;
          break;
        }
      }
      const target = pos >= 0 ? content[pos] : undefined;
      if (target && target.type === "tool-call") {
        // An opening fragment with no arguments was stored as "{}".
        const base = target.argsText === "{}" ? "" : (target.argsText ?? "");
        const argsText = base + argsFragment;
        content[pos] = {
          ...target,
          argsText,
          args: parseArgs(argsText, target.args) as typeof target.args,
        };
        continue;
      }
    }

    const toolCallId = toolCall.id || "";
    const part = {
      type: "tool-call",
      toolCallId,
      toolName: toolCall.function?.name || "",
      args: parseArgs(argsFragment, {}),
      argsText: argsFragment || "{}",
      result: "",
      parentId: toolCallId,
    } as unknown as ToolCallMessagePart;
    content.push(part);
  }

  return { ...responseMessage, content };
};

/** Extend the last part of `type` or push a new one with `text`. */
const appendPart = (
  responseMessage: ThreadMessageLike,
  type: "text" | "reasoning",
  text: string
): ThreadMessageLike => {
  if (!text || typeof responseMessage.content === "string") {
    return responseMessage;
  }
  const lastPart = responseMessage.content.at(-1);
  if (lastPart && lastPart.type === type) {
    return {
      ...responseMessage,
      content: [
        ...responseMessage.content.slice(0, -1),
        { ...lastPart, text: lastPart.text + text },
      ],
    };
  }
  return {
    ...responseMessage,
    content: [...responseMessage.content, { type, text }],
  };
};

/**
 * Fold the delta's `content` into the response. Plain models emit an
 * incremental string; Magistral emits an array of chunks — `thinking`
 * chunks (whose own `thinking` array holds the text) become reasoning
 * parts, `text` chunks become answer text. Reading only the string form
 * dropped a Magistral round's thinking, and any answer sent as chunks.
 */
export const handleTextContent = (
  delta: DeltaMessage,
  responseMessage: ThreadMessageLike
): ThreadMessageLike => {
  const raw = delta?.content;
  if (typeof responseMessage.content === "string" || !raw) {
    return responseMessage;
  }
  if (typeof raw === "string") {
    return appendPart(responseMessage, "text", raw);
  }
  if (!Array.isArray(raw)) return responseMessage;

  let result = responseMessage;
  for (const chunk of raw) {
    if (!chunk || typeof chunk !== "object") continue;
    if (chunk.type === "text" && typeof chunk.text === "string") {
      result = appendPart(result, "text", chunk.text);
    } else if (chunk.type === "thinking" && Array.isArray(chunk.thinking)) {
      for (const inner of chunk.thinking) {
        const text = (inner as { text?: unknown }).text;
        if (typeof text === "string") {
          result = appendPart(result, "reasoning", text);
        }
      }
    }
  }
  return result;
};

/** Pull the first (and typically only) choice from a completion event. */
export const getChoiceFromEvent = (
  event: CompletionEvent
): CompletionEvent["data"]["choices"][number] | undefined =>
  event.data?.choices?.[0];

// ---------------------------------------------------------------------------
// Full stream processor
// ---------------------------------------------------------------------------

type MistralStream = AsyncIterable<CompletionEvent>;

/**
 * Walk a Mistral streaming response and yield snapshot-style
 * `SendMessageResult`s. Each event extends the accumulating response;
 * when a `finishReason` arrives the terminal `{ isEnd: true }` is yielded.
 *
 * @param stream - Async iterable from `client.chat.stream`.
 * @param signal - Optional signal for early-exit check between events.
 * @yields Intermediate snapshots and, last, the terminal `isEnd` result.
 */
export async function* processStream(
  stream: MistralStream,
  signal?: AbortSignal
): AsyncGenerator<SendMessageResult> {
  let responseMessage = createEmptyResponse();

  for await (const event of stream) {
    if (signal?.aborted) {
      yield { isEnd: true, responseMessage: createStopResponse() };
      return;
    }

    const choice = getChoiceFromEvent(event);
    if (!choice) continue;

    // The finishing chunk carries data too — the whole tool call, or the
    // last text fragment — so the delta is always folded in before the
    // `finishReason` check below. Text is applied first so a reply that
    // says something and then calls a tool keeps that order.
    const delta = choice.delta;
    const prev = responseMessage;
    responseMessage = handleTextContent(delta, responseMessage);
    responseMessage = handleToolCall(delta, responseMessage);

    if (choice.finishReason) {
      // Mistral puts the counts on the same chunk that carries the finish
      // reason, so nothing has to be held back.
      const usage = event.data.usage;
      yield {
        isEnd: true,
        responseMessage: withStepUsage(
          responseMessage,
          toStepUsage(usage?.promptTokens, usage?.completionTokens),
          statsFromMistral(usage, event.data.model)
        ),
      };
      return;
    }

    // The handlers return the same reference for a delta with no text or
    // tool-calls (role-only / keepalive) — skip the redundant snapshot.
    if (responseMessage !== prev) yield responseMessage;
  }
}
