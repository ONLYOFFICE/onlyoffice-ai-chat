import type { ThreadMessageLike } from "@assistant-ui/react";
import type {
  CompletionEvent,
  DeltaMessage,
} from "@mistralai/mistralai/models/components";
import type { ReadonlyJSONObject } from "assistant-stream/utils";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { toChatError } from "../../services/ai/error";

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

/**
 * Accumulated tool-call slots, keyed by `delta.toolCalls[].index`.
 *
 * Mistral streams the arguments of one call as fragments across several
 * deltas, so the slot keeps the argument text until the call is complete.
 */
export type ToolCallSlots = Map<
  number,
  { id: string; name: string; args: string }
>;

/** Message content once it is known to be a part array. */
type MessageParts = Exclude<ThreadMessageLike["content"], string>;

/** Best-effort argument parse: a fragment is not valid JSON yet. */
const parseArgs = (text: string): ReadonlyJSONObject => {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object"
      ? (parsed as ReadonlyJSONObject)
      : {};
  } catch {
    return {};
  }
};

/**
 * Append tool-call parts from an incoming delta.
 *
 * Mistral streams tool-call arguments as fragments, not as one complete
 * payload: `{"text":` and `"hi"}` arrive in separate deltas. They are therefore
 * accumulated per `index` and parsed only once complete — parsing each delta on
 * its own threw `Unterminated string in JSON` and killed the turn.
 *
 * @param slots - Accumulator shared by all deltas of one response.
 */
export const handleToolCall = (
  delta: DeltaMessage,
  responseMessage: ThreadMessageLike,
  slots: ToolCallSlots = new Map()
): ThreadMessageLike => {
  if (!delta.toolCalls?.length) return responseMessage;
  if (typeof responseMessage.content === "string") return responseMessage;

  for (const toolCall of delta.toolCalls) {
    const index = toolCall.index ?? 0;
    const slot = slots.get(index) ?? { id: "", name: "", args: "" };
    if (toolCall.id) slot.id = toolCall.id;
    if (toolCall.function?.name) slot.name = toolCall.function.name;
    const fragment = toolCall.function?.arguments;
    if (typeof fragment === "string") slot.args += fragment;
    slots.set(index, slot);
  }

  // Rebuilt from the slots, so a snapshot carries one part per call with the
  // arguments as far as they have arrived — not one part per fragment.
  const otherParts = responseMessage.content.filter(
    (part) => part.type !== "tool-call"
  );
  const toolCallParts: MessageParts = [...slots.values()].map((slot) => ({
    type: "tool-call",
    toolCallId: slot.id,
    toolName: slot.name,
    args: parseArgs(slot.args),
    argsText: slot.args,
    result: "",
    parentId: slot.id,
  }));

  return {
    ...responseMessage,
    content: [...otherParts, ...toolCallParts],
  };
};

/**
 * Extend or start a `text` part with an incoming text delta. Mistral
 * emits plain incremental strings on `delta.content`.
 */
export const handleTextContent = (
  delta: DeltaMessage,
  responseMessage: ThreadMessageLike
): ThreadMessageLike => {
  if (
    typeof delta?.content !== "string" ||
    typeof responseMessage.content === "string"
  ) {
    return responseMessage;
  }

  const text = delta.content;
  const lastPart = responseMessage.content.at(-1);

  if (lastPart && lastPart.type === "text") {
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
    content: [...responseMessage.content, { type: "text", text }],
  };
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
  const toolCallSlots: ToolCallSlots = new Map();

  for await (const event of stream) {
    if (signal?.aborted) {
      yield { isEnd: true, responseMessage: createStopResponse() };
      return;
    }

    const choice = getChoiceFromEvent(event);
    if (!choice) continue;

    const delta = choice.delta;
    const prev = responseMessage;
    responseMessage = handleToolCall(delta, responseMessage, toolCallSlots);
    responseMessage = handleTextContent(delta, responseMessage);

    if (choice.finishReason) {
      yield { isEnd: true, responseMessage };
      return;
    }

    // The handlers return the same reference for a delta with no text or
    // tool-calls (role-only / keepalive) — skip the redundant snapshot.
    if (responseMessage !== prev) yield responseMessage;
  }
}
