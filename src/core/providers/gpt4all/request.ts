import type OpenAI from "openai";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

/**
 * Reply cap sent with every request. GPT4All's server defaults
 * `max_tokens` to 16, OpenAI's legacy completions default, which cuts a
 * chat reply off after a few words.
 */
export const GPT4ALL_MAX_TOKENS = 4096;

/** The only message shape GPT4All's server accepts. */
export type GPT4AllMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/** Join the text parts of a message's content; images are dropped. */
const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && "text" in part
        ? String((part as { text: unknown }).text ?? "")
        : ""
    )
    .filter(Boolean)
    .join("\n");
};

/**
 * Reduce Chat Completions messages to what GPT4All's server parses.
 *
 * It answers 400 for a message with any key besides `role` and `content`
 * (`tool_calls`, `reasoning_content`, `name`, `tool_call_id`), for a role
 * other than `system` / `user` / `assistant`, and for `content` that is not
 * a string. A thread can hold all of these — tool rounds and pictures from
 * another model the user switched from — so every message is flattened to
 * its text: `developer` becomes `system`, a tool result becomes a `user`
 * turn, and an assistant round that only called a tool is left out.
 *
 * @param messages - Messages as {@link convertMessages} builds them.
 * @returns Messages GPT4All accepts.
 */
export const toGPT4AllMessages = (
  messages: OpenAI.Chat.ChatCompletionMessageParam[]
): GPT4AllMessage[] => {
  const result: GPT4AllMessage[] = [];
  for (const message of messages) {
    const content = textOf(message.content);
    switch (message.role) {
      case "system":
      case "developer":
        result.push({ role: "system", content });
        break;
      case "user":
        result.push({ role: "user", content });
        break;
      case "assistant":
        if (content) result.push({ role: "assistant", content });
        break;
      case "tool":
      case "function":
        if (content) {
          result.push({ role: "user", content: `Tool result:\n${content}` });
        }
        break;
    }
  }
  return result;
};

/**
 * Replay a finished completion as the one-chunk stream
 * {@link processStream} reads, so the non-streaming GPT4All reply goes
 * through the same text and inline-reasoning handling as a streamed one.
 *
 * @param completion - The non-streaming `chat.completions` response.
 * @yields One chunk carrying the whole reply, its finish reason and usage.
 */
export async function* completionAsStream(
  completion: OpenAI.Chat.ChatCompletion
): AsyncGenerator<ChatCompletionChunk> {
  const choice = completion.choices?.[0];
  yield {
    id: completion.id,
    object: "chat.completion.chunk",
    created: completion.created,
    model: completion.model,
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          content: choice?.message?.content ?? "",
        },
        finish_reason: choice?.finish_reason ?? "stop",
      },
    ],
    ...(completion.usage ? { usage: completion.usage } : {}),
  };
}
