import type {
  ContentBlockParam,
  MessageParam,
  TextBlockParam,
  ToolUnion,
} from "@anthropic-ai/sdk/resources/index.mjs";

/**
 * Prompt-caching marker for the native Messages API. Claude reuses the
 * static prefix of a request (tools, system prompt, history) only when the
 * request marks where that prefix ends; without a marker every turn is
 * billed at the full input price. The OpenAI-compatible counterpart for
 * the gateways lives in `../cache-control.ts`.
 */
const EPHEMERAL = { type: "ephemeral" } as const;

/**
 * Block types the API lets carry `cache_control`. A `thinking` block
 * cannot, so the marker moves back past one.
 */
const CACHEABLE_BLOCKS = new Set([
  "text",
  "image",
  "document",
  "tool_use",
  "tool_result",
]);

/** Whether `block` can carry the marker — see {@link CACHEABLE_BLOCKS}. */
const isCacheable = (block: ContentBlockParam): boolean => {
  if (!CACHEABLE_BLOCKS.has(block.type)) return false;
  // The API rejects a marker on a text block with no visible text.
  if (block.type === "text") return block.text.trim() !== "";
  return true;
};

/**
 * The `system` field with the marker on it: a one-block array. An empty
 * prompt is passed through as the string it was — there is nothing to
 * cache, and a blank cached block is rejected upstream.
 *
 * @param systemPrompt - The system prompt as handed to the provider.
 * @returns The value for `messages.create({ system })`.
 */
export const withSystemCacheControl = (
  systemPrompt: string
): string | TextBlockParam[] =>
  systemPrompt
    ? [{ type: "text", text: systemPrompt, cache_control: EPHEMERAL }]
    : systemPrompt;

/**
 * Mark the last tool definition the model is shown up front. Tools come
 * first in the cached prefix, so this breakpoint survives a change of the
 * system prompt (a connected room's skill index comes and goes) as long
 * as the tool list itself is unchanged.
 *
 * A deferred tool is skipped: it is not part of the prefix, and the API
 * refuses `cache_control` next to `defer_loading`.
 *
 * @param tools - Tools as produced by `convertTools`.
 * @returns A new array with the marker on its last loaded entry; a list
 *   with none is returned as is.
 */
export const withToolsCacheControl = (tools: ToolUnion[]): ToolUnion[] => {
  let last = -1;
  for (let i = tools.length - 1; i >= 0; i--) {
    if ((tools[i] as { defer_loading?: boolean | null }).defer_loading) {
      continue;
    }
    last = i;
    break;
  }
  if (last === -1) return tools;
  return tools.map((tool, i) =>
    i === last ? ({ ...tool, cache_control: EPHEMERAL } as ToolUnion) : tool
  );
};

/**
 * Attach the marker to a message's last cacheable block, normalising a
 * plain-string `content` into a one-element block array on the way. A
 * message with no such block is returned as is.
 */
const markMessage = (message: MessageParam): MessageParam => {
  if (typeof message.content === "string") {
    if (!message.content) return message;
    return {
      ...message,
      content: [
        { type: "text", text: message.content, cache_control: EPHEMERAL },
      ],
    };
  }

  // Manual reverse scan: `findLastIndex` needs an ES2023 lib.
  let index = -1;
  for (let i = message.content.length - 1; i >= 0; i--) {
    if (isCacheable(message.content[i])) {
      index = i;
      break;
    }
  }
  if (index === -1) return message;

  const content = message.content.map((block, i) =>
    i === index
      ? ({ ...block, cache_control: EPHEMERAL } as ContentBlockParam)
      : block
  );
  // A `system` message may hold text blocks only; the converters never
  // emit one (a system turn is demoted to `user`), so it is left as is.
  return message.role === "system" ? message : { ...message, content };
};

/**
 * Mark the final message of the conversation, so the whole history up to
 * the current turn is cached and the next turn (or the next tool round)
 * reuses it. Together with {@link withSystemCacheControl} and
 * {@link withToolsCacheControl} that is three of the four breakpoints the
 * API allows.
 *
 * Chat rounds only. A one-shot request has no follow-up turn to read the
 * entry back, and the API bills a cache write at a premium — marking its
 * message would cost a quarter more for nothing.
 *
 * @param messages - Messages as produced by `convertMessages`.
 * @returns A new array with the marker on the last message; the input is
 *   untouched.
 */
export const withMessagesCacheControl = (
  messages: MessageParam[]
): MessageParam[] => {
  if (messages.length === 0) return messages;
  const last = messages.length - 1;
  return messages.map((message, i) =>
    i === last ? markMessage(message) : message
  );
};
