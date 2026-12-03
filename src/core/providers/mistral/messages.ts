import type { ThreadMessageLike } from "@assistant-ui/react";
import type {
  AssistantMessage,
  ChatCompletionRequestMessage,
  ToolMessage,
  UserMessage,
} from "@mistralai/mistralai/models/components";
import { parseGuardedImageDataUrl } from "../../../shared/image-data-url";
import {
  IMAGE_ATTACHED_TEXT,
  splitToolResultImages,
} from "../../../shared/mcp-result";
import { withoutProviderRunParts } from "../../../shared/programmatic-tools";

/**
 * What the model reads where a tool returned an image: this converter has
 * no way to carry one, so `[image attached]` would be a false claim.
 */
const IMAGE_OMITTED_TEXT = "[image omitted: not sent to this model]";

/**
 * The text of the `assistant` entry that closes a tool round the model
 * never answered (see {@link convertMessages}).
 */
const UNANSWERED_ROUND_TEXT = "[no reply]";

/**
 * The body of a `tool` entry: the result as text, with each image it
 * carried replaced by {@link IMAGE_OMITTED_TEXT}.
 */
const toToolResultText = (result: unknown): string => {
  const raw = typeof result === "string" ? result : JSON.stringify(result);
  const { text, images } = splitToolResultImages(raw);
  if (images.length === 0) return text;
  // `text` is the re-serialised MCP envelope, where every image block is
  // now a text block holding exactly the JSON string below.
  return text
    .split(JSON.stringify(IMAGE_ATTACHED_TEXT))
    .join(JSON.stringify(IMAGE_OMITTED_TEXT));
};

/**
 * Whether a tool-call part carries an answer. `""` is how this provider's
 * stream opens a call that is still pending, not an answer.
 */
const hasToolResult = (result: unknown): boolean =>
  result !== undefined && result !== null && result !== "";

/**
 * Translate one user-role `ThreadMessageLike` into a single `user` entry,
 * attachments flattened into text.
 *
 * Images and files are folded into text — the Mistral SDK in use here
 * doesn't expose a binary content channel through this library yet.
 *
 * Tool calls are left out, as every other provider leaves them: tool
 * results live in the assistant message whose round asked for them, and
 * a `tool` entry after a `user` one is a request Mistral rejects
 * (`invalid_request_message_order`).
 */
const convertUserMessage = (
  msg: ThreadMessageLike
): ChatCompletionRequestMessage[] => {
  const content: UserMessage["content"] = [];

  if (msg.attachments && msg.attachments.length > 0) {
    for (const attachment of msg.attachments) {
      if (attachment.type === "file") {
        content.push({
          type: "text",
          text: `File: ${attachment.name}: ${attachment.content}`,
        });
      } else if (attachment.type === "image") {
        content.push({
          type: "text",
          text: `Image: ${attachment.name}: ${attachment.content}`,
        });
      }
    }
  }

  if (typeof msg.content === "string") {
    content.push({ type: "text", text: msg.content });
  } else {
    for (const part of msg.content) {
      if (part.type === "text") {
        content.push({ type: "text", text: part.text });
      } else if (part.type === "image") {
        // This SDK path folds images into text; only embed an inlined
        // base64 data URL. A leftover ref or http(s) URL must not be
        // pasted in verbatim — substitute a placeholder.
        content.push({
          type: "text",
          text: parseGuardedImageDataUrl(part.image)
            ? `Image: ${part.filename}: ${part.image}`
            : `Image: ${part.filename ?? ""}: [image unavailable]`,
        });
      } else if (part.type === "file") {
        content.push({
          type: "text",
          text: `File: ${part.filename}: ${part.data}`,
        });
      }
    }
  }

  return [{ role: "user", content }];
};

const MISTRAL_TOOL_CALL_ID = /^[a-zA-Z0-9]{9}$/;
const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Map a tool-call id onto the shape Mistral accepts: exactly nine
 * alphanumeric characters. Ids Mistral issued pass through untouched; an
 * id another provider wrote (`call_…`, `toolu_…`, a UUID) — a thread whose
 * earlier turns ran on a different model — is hashed into a stable
 * nine-character id, so the call and its `tool` answer still pair up and
 * the same history always produces the same request.
 */
const toMistralToolCallId = (id: string): string => {
  if (MISTRAL_TOOL_CALL_ID.test(id)) return id;
  // Two independent FNV-1a passes give enough bits for nine base62 chars.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < id.length; i++) {
    const c = id.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  let out = "";
  for (let i = 0; i < 9; i++) {
    const src = i < 5 ? h1 : h2;
    out += BASE62[src % 62];
    if (i < 5) h1 = Math.floor(h1 / 62);
    else h2 = Math.floor(h2 / 62);
  }
  return out;
};

/**
 * The `function.arguments` of a stored call: the text the model wrote,
 * kept as is so the history repeats it exactly, as long as it is JSON.
 * The stream keeps a cut-off or malformed payload as it arrived (the call
 * still runs, on the parsed fallback), and sending that text back would
 * make every later request of the thread invalid — such a call goes out
 * with its parsed arguments instead.
 */
const toArgumentsText = (argsText: string | undefined, args: unknown) => {
  if (argsText) {
    try {
      JSON.parse(argsText);
      return argsText;
    } catch {
      // fall through to the parsed arguments
    }
  }
  return JSON.stringify(args ?? {});
};

/** One assistant round: the `assistant` entry and the `tool` entries answering it. */
interface AssistantRound {
  content: Exclude<AssistantMessage["content"], string | null | undefined>;
  toolCalls: NonNullable<AssistantMessage["toolCalls"]>;
  toolResults: ToolMessage[];
}

const createRound = (): AssistantRound => ({
  content: [],
  toolCalls: [],
  toolResults: [],
});

/**
 * Translate one assistant-role `ThreadMessageLike` into Mistral entries.
 *
 * The engine resumes a chat after a tool result *into the same* assistant
 * message, so one stored message holds every round of a tool loop:
 * `[text, tool-call+result, text, tool-call+result, text]`. Each tool call
 * ends its round, and the round goes out as an `assistant` entry carrying
 * `toolCalls`, followed by a `tool` entry per answered call. Dropping the
 * results instead leaves the `assistant` entry last in the request, which
 * Mistral rejects with `400 invalid_request_message_order` ("Expected last
 * role User or Tool … but got assistant").
 *
 * Tool-returned images are reduced to a placeholder saying they were left
 * out: Mistral rejects a `user` entry right after a `tool` one, so there
 * is no place in the request to carry them.
 *
 * @param msg      - The stored assistant message.
 * @param msgIndex - Its position in the thread, which seeds the ids of
 *   calls stored without one.
 */
const convertAssistantMessage = (
  msg: ThreadMessageLike,
  msgIndex: number
): ChatCompletionRequestMessage[] => {
  if (typeof msg.content === "string") {
    return [
      { role: "assistant", content: [{ type: "text", text: msg.content }] },
    ];
  }

  const rounds: AssistantRound[] = [];
  let round = createRound();

  msg.content.forEach((part, partIndex) => {
    if (round.toolCalls.length > 0) {
      rounds.push(round);
      round = createRound();
    }

    if (part.type === "text") {
      round.content.push({ type: "text", text: part.text });
    } else if (part.type === "reasoning") {
      round.content.push({
        type: "thinking",
        thinking: [{ type: "text", text: part.text }],
      });
    } else if (part.type === "tool-call") {
      // `||`, not `??`: this provider's stream stores a call that arrived
      // without an id as `""`. Such calls are seeded by their position, so
      // two of them — even of the same tool — never share an id.
      const id = toMistralToolCallId(
        part.toolCallId ||
          part.parentId ||
          `${msgIndex}:${partIndex}:${part.toolName}`
      );
      round.toolCalls.push({
        type: "function",
        id,
        function: {
          name: part.toolName,
          arguments: toArgumentsText(part.argsText, part.args),
        },
      });
      if (hasToolResult(part.result)) {
        round.toolResults.push({
          role: "tool",
          content: toToolResultText(part.result),
          name: part.toolName,
          toolCallId: id,
        });
      }
    }
  });
  rounds.push(round);

  const out: ChatCompletionRequestMessage[] = [];
  for (const r of rounds) {
    out.push({
      role: "assistant",
      // Mistral wants either content or tool calls; a pure tool-call
      // round carries an empty string, as its own responses do.
      content: r.content.length > 0 ? r.content : "",
      toolCalls: r.toolCalls.length > 0 ? r.toolCalls : undefined,
    });
    out.push(...r.toolResults);
  }
  return out;
};

/**
 * Convert the thread into Mistral's `ChatCompletionRequestMessage[]` wire format.
 *
 * A single `ThreadMessageLike` can produce more than one wire entry
 * (e.g. user message + trailing tool result).
 *
 * Mistral rejects a `user` entry right after a `tool` one, yet a stored
 * round can end on a tool result the model never answered: a skipped
 * `ask_user_question`, or Stop pressed between the result and the reply.
 * Such a round is closed with a short `assistant` entry before the next
 * user turn.
 *
 * @param messages - Thread history + latest turn.
 * @returns A flat array ready for `client.chat.stream` / `client.chat.complete`.
 */
export const convertMessages = (
  messages: ThreadMessageLike[]
): ChatCompletionRequestMessage[] => {
  const result: ChatCompletionRequestMessage[] = [];
  // Mistral has no program or tool search to send back.
  withoutProviderRunParts(messages).forEach((msg, msgIndex) => {
    let entries: ChatCompletionRequestMessage[];
    if (msg.role === "user") entries = convertUserMessage(msg);
    else if (msg.role === "assistant") {
      entries = convertAssistantMessage(msg, msgIndex);
    } else return;

    if (entries[0]?.role === "user" && result.at(-1)?.role === "tool") {
      result.push({
        role: "assistant",
        content: [{ type: "text", text: UNANSWERED_ROUND_TEXT }],
      });
    }
    result.push(...entries);
  });
  return result;
};
