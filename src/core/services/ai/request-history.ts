import type { ThreadMessageLike } from "@assistant-ui/react";
import {
  BARE_ROUND_KEY,
  isHostCallPart,
  readHostCall,
} from "../../../shared/host-call";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { toTitleMessage } from "../../actions/attachment-resolution";
import { compactionMetaOf, splitAtCompaction } from "../../actions/compaction";
import type { ActionArgs } from "../../actions/types";
import { hasSendableContent, stripUnresolvedToolCalls } from "./stream";

/** Longest result of a host call a request carries, in characters. */
export const MAX_HOST_CALL_RESULT_CHARS = 4000;

/** Longest arguments of a host call a request carries, in characters. */
export const MAX_HOST_CALL_ARGS_CHARS = 1000;

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}… [truncated]` : text;

const asText = (value: unknown): string => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(value);
  }
};

/**
 * Replace the `tool-call` part of a host call with a line of text. No tool
 * list offers the call, so a provider would get a call to a tool it was
 * never told about; as text the model still reads what ran and what came
 * of it. A message without a host call is returned as it is.
 */
function withHostCallsAsText(message: ThreadMessageLike): ThreadMessageLike {
  if (message.role !== "assistant" || !Array.isArray(message.content)) {
    return message;
  }
  // A part is the host's only in a message that records a host call: the
  // name alone may be a tool of the host's or of a server.
  const hostCall = readHostCall(message);
  if (!hostCall || !message.content.some(isHostCallPart)) return message;
  const title = hostCall.title;
  const content = message.content.map((part) => {
    if (!isHostCallPart(part)) return part;
    const call = part as { args?: unknown; result?: unknown };
    const args = clip(asText(call.args ?? {}), MAX_HOST_CALL_ARGS_CHARS);
    const result = clip(asText(call.result), MAX_HOST_CALL_RESULT_CHARS);
    return {
      type: "text" as const,
      text: `[Tool "${title}" ran. Arguments: ${args}. Result: ${result}]`,
    };
  });
  return { ...message, content } as ThreadMessageLike;
}

/**
 * The stored messages of a thread as a provider request carries them:
 * cut at the last compaction summary, without the tool calls that never
 * got a result, with host calls as text, and without the messages left
 * empty. The one place every round builds its history through.
 *
 * @param stored - The thread's messages, oldest first.
 */
export function toRequestHistory(
  stored: ThreadMessageLike[]
): ThreadMessageLike[] {
  return stripUnresolvedToolCalls(splitAtCompaction(stored))
    .map(withHostCallsAsText)
    .filter(hasSendableContent);
}

/**
 * The messages of a bare round: the round's user message alone, its
 * attachments by name (see `toTitleMessage`), so a short question about a
 * document does not carry the document.
 */
export function toBareMessages(
  userMessage: ThreadMessageLike | undefined
): ThreadMessageLike[] {
  return userMessage ? [toTitleMessage(userMessage)] : [];
}

/** The newest user message of a thread that is not a compaction summary. */
export function lastUserMessage(
  stored: ReadonlyArray<ThreadMessageLike>
): ThreadMessageLike | undefined {
  for (let i = stored.length - 1; i >= 0; i--) {
    const message = stored[i];
    if (message.role === "user" && !compactionMetaOf(message)) return message;
  }
  return undefined;
}

/**
 * What a bare round takes from the caller's `actionArgs`: the prompt
 * override without its `context`, the abort signal and the reasoning
 * switches. Tools, server notes, skills and rooms are left behind, and so
 * is the thread id the provider would pin a session to.
 */
export function bareActionArgs(
  actionArgs: Omit<ActionArgs, "profile" | "messages"> | undefined
): Pick<ActionArgs, "prompt" | "signal" | "isReasoning" | "reasoningLevel"> {
  const prompt = actionArgs?.prompt;
  return {
    ...(prompt ? { prompt: { mode: prompt.mode, text: prompt.text } } : {}),
    signal: actionArgs?.signal,
    isReasoning: actionArgs?.isReasoning,
    reasoningLevel: actionArgs?.reasoningLevel,
  };
}

/**
 * Mark every message a bare round's provider stream yields (see
 * `isBareReply`), so each write of the reply carries the mark and
 * compaction does not read the usage of this short request as the size of
 * the thread.
 */
export async function* stampBareRound(
  stream: AsyncGenerator<SendMessageResult>
): AsyncGenerator<SendMessageResult> {
  const stamp = (message: ThreadMessageLike): ThreadMessageLike => ({
    ...message,
    metadata: {
      ...message.metadata,
      custom: { ...message.metadata?.custom, [BARE_ROUND_KEY]: true },
    },
  });
  for await (const result of stream) {
    yield "isEnd" in result
      ? { ...result, responseMessage: stamp(result.responseMessage) }
      : stamp(result);
  }
}
